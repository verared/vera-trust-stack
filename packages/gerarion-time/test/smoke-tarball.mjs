// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 verared contributors
// Tooling only: install the real tarball, then run the pure smoke through its public root.
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const runtime = process.argv[2];
if (process.argv.length !== 3 || !["node", "deno", "workers"].includes(runtime)) throw new Error("usage: smoke-tarball.mjs node|deno|workers");
const here = path.dirname(fileURLToPath(import.meta.url));
const pkg = path.resolve(here, "..");
const temp = mkdtempSync(path.join(tmpdir(), "gtime-runtime-tarball-"));
try {
  const consumer = path.join(temp, "consumer"); mkdirSync(consumer);
  writeFileSync(path.join(consumer, "package.json"), JSON.stringify({ private: true, type: "module" }));
  const packed = JSON.parse(execFileSync("npm", ["pack", "--json", "--pack-destination", temp], { cwd: pkg, encoding: "utf8" }));
  if (packed.length !== 1) throw new Error("expected exactly one package");
  execFileSync("npm", ["install", "--no-audit", "--no-fund", path.join(temp, packed[0].filename)], { cwd: consumer, stdio: "inherit" });
  const installed = path.join(consumer, "node_modules/@verared/gerarion-time");
  execFileSync(process.execPath, [path.join(pkg, "scripts/check-no-node-imports.mjs"), "--package-root", installed], { stdio: "inherit" });
  if (runtime === "workers") {
    execFileSync(process.execPath, [path.join(here, "smoke-workers-driver.mjs"), "--package-root", installed], { stdio: "inherit" });
  } else {
    const entry = path.join(consumer, "verify.mjs");
    writeFileSync(entry, [
      'import * as api from "@verared/gerarion-time";',
      `import { runSmoke } from ${JSON.stringify(pathToFileURL(path.join(here, "smoke-runtime.mjs")).href)};`,
      'const result = await runSmoke(api);',
      'if (!result.anchoredVerified) throw new Error("missing anchored verification");',
      `console.log("${runtime} installed tarball: sealed + anchored OK");`,
    ].join("\n"));
    execFileSync(runtime === "node" ? process.execPath : "deno",
      runtime === "node" ? [entry] : ["run", "--allow-read", "--node-modules-dir=manual", entry], { cwd: consumer, stdio: "inherit" });
  }
} finally { rmSync(temp, { recursive: true, force: true }); }
