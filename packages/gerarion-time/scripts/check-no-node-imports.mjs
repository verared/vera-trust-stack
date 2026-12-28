// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 verared contributors
/** AST scan + neutral bundling of both Node/import and browser/import runtime graphs. */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { isBuiltin } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { build } from "esbuild";

const here = path.dirname(fileURLToPath(import.meta.url));
function walk(dir) {
  if (!statSync(dir, { throwIfNoEntry: false })) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? walk(p) : /\.(?:[cm]?[jt]s|[cm]?[jt]sx)$/.test(e.name) ? [p] : [];
  });
}

function scan(file, text) {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const failures = [];
  const check = (node) => {
    if (!node || !ts.isStringLiteralLike(node)) {
      failures.push(`${file}: non-literal runtime import/require cannot be audited`);
    } else if (node.text.startsWith("node:") || isBuiltin(node.text)) {
      failures.push(`${file}: forbidden Node builtin ${node.text}`);
    }
  };
  const visit = (node) => {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier) check(node.moduleSpecifier);
    if (ts.isExternalModuleReference(node)) check(node.expression);
    if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(node.expression) && node.expression.text === "require"))) check(node.arguments[0]);
    const propertyName = node.parent && (ts.isPropertySignature(node.parent) || ts.isPropertyAssignment(node.parent) ||
      ts.isPropertyAccessExpression(node.parent) || ts.isPropertyDeclaration(node.parent) || ts.isMethodSignature(node.parent)) && node.parent.name === node;
    if (ts.isIdentifier(node) && node.text === "require" && !propertyName &&
        !(ts.isCallExpression(node.parent) && node.parent.expression === node)) {
      failures.push(`${file}: indirect require cannot be audited`);
    }
    if (ts.isCallExpression(node) && ts.isElementAccessExpression(node.expression) &&
        ts.isStringLiteralLike(node.expression.argumentExpression) && node.expression.argumentExpression.text === "require") {
      failures.push(`${file}: indirect require cannot be audited`);
    }
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === "require") {
      failures.push(`${file}: indirect require cannot be audited`);
    }
    if ((ts.isPropertyAccessExpression(node) && node.name.text === "require" ||
         ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression) && node.argumentExpression.text === "require") &&
        ts.isIdentifier(node.expression) && ["module", "globalThis"].includes(node.expression.text)) {
      failures.push(`${file}: indirect require cannot be audited`);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  if (failures.length) throw new Error(failures.join("\n"));
}

export async function checkPure(packageRoot = path.resolve(here, "..")) {
  const sources = ["src", "dist"].flatMap((s) => walk(path.join(packageRoot, s)));
  if (!sources.length) throw new Error("no src/dist files to check");
  for (const file of sources) scan(file, readFileSync(file, "utf8"));
  const entries = ["src/index.ts", "dist/index.js"].filter((s) => statSync(path.join(packageRoot, s), { throwIfNoEntry: false }));
  if (!entries.length) throw new Error("runtime root entrypoint missing");
  const visited = new Set();
  for (const entry of entries) {
    for (const runtime of ["browser", "node"]) {
      await build({
        absWorkingDir: packageRoot, entryPoints: [entry], bundle: true, write: false,
        format: "esm", platform: "neutral", mainFields: ["module", "main"],
        conditions: [runtime, "import"], treeShaking: false, logLevel: "silent",
        plugins: [{ name: "pure-runtime-graph", setup(builder) {
          builder.onResolve({ filter: /.*/ }, ({ path: spec }) => {
            if (spec.startsWith("node:") || isBuiltin(spec)) return { errors: [{ text: `forbidden Node builtin: ${spec}` }] };
          });
          builder.onLoad({ filter: /\.[cm]?[jt]sx?$/ }, ({ path: file }) => {
            const text = readFileSync(file, "utf8");
            scan(file, text); visited.add(file);
            return { contents: text, loader: /\.[cm]?tsx?$/.test(file) ? "ts" : "js" };
          });
        } }],
      });
    }
  }
  return visited.size;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = process.argv.slice(2);
    if (args.length && (args.length !== 2 || args[0] !== "--package-root")) throw new Error("usage: check-no-node-imports.mjs [--package-root DIR]");
    const count = await checkPure(args[1] ? path.resolve(args[1]) : undefined);
    console.log(`[check:pure] OK: source/dist + transitive browser/Node graphs (${count} modules), no Node builtins`);
  } catch (error) {
    console.error(`[check:pure] FAIL: ${error.message}`);
    process.exitCode = 1;
  }
}
