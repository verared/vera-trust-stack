#!/usr/bin/env node
// Apache-2.0. Enforces package DAG, host neutrality, Web-API purity, exact spec pin,
// exact internal versions, canonical Apache-2.0 LICENSE + NOTICE, copyleft-free runtime
// deps and the Time/Trust frontier: @verared/gerarion-time belongs exclusively to
// verared/gerarion and is consumed here only as an exact-pinned external dependency.
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { isBuiltin } from 'node:module';
import { relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import ts from 'typescript';

const root = fileURLToPath(new URL('../', import.meta.url));
const failures = [];
const fail = (msg) => failures.push(msg);

// The 8 blind-trust packages of Vera Trust Stack. The deterministic-time axis
// (@verared/gerarion-time) lives exclusively in verared/gerarion and must NEVER
// reappear as a workspace package here (M-07b frontier).
const EXPECTED_PACKAGES = new Map([
  ['net', { name: '@verared/net', layer: 0 }],
  ['apw-resolver', { name: '@verared/apw', layer: 1 }],
  ['ltp-engine', { name: '@verared/local-trust', layer: 1 }],
  ['ltp-reputation', { name: '@verared/reputation', layer: 1 }],
  ['trust-layer', { name: '@verared/trust-layer', layer: 2 }],
  ['cloud-images', { name: '@verared/cloud-images', layer: 2 }],
  ['identity-atproto', { name: '@verared/identity-atproto', layer: 2 }],
  ['cli', { name: '@verared/cli', layer: 2 }],
]);

const NAME_TO_DIR = new Map([...EXPECTED_PACKAGES.entries()].map(([dir, m]) => [m.name, dir]));

// Time/Trust frontier (M-07b): packages/ must contain exactly the 8 trust packages.
// Fail closed if anyone reintroduces packages/gerarion-time (or any other dir).
for (const entry of readdirSync(resolve(root, 'packages'), { withFileTypes: true })) {
  if (!entry.isDirectory()) continue;
  if (!EXPECTED_PACKAGES.has(entry.name)) {
    fail(`Unexpected packages/${entry.name}: the stack ships exactly the 8 trust packages; ` +
      `@verared/gerarion-time belongs to verared/gerarion and is consumed as an exact-pinned external dependency`);
  }
}

function walk(dir, out = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (['node_modules', 'dist', '.git', '__tests__'].includes(e.name)) continue;
    const full = resolve(dir, e.name);
    if (e.isDirectory()) walk(full, out);
    else if (/\.(?:[cm]?[jt]sx?|json|map)$/.test(e.name) && !/\.test\.[cm]?[jt]sx?$/.test(e.name)) out.push(full);
  }
  return out;
}

// Full-package walk (every file type, including tests and docs) for host-coupling scans.
function walkAll(dir, out = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (['node_modules', 'dist', '.git'].includes(e.name)) continue;
    const full = resolve(dir, e.name);
    if (e.isDirectory()) walkAll(full, out);
    else out.push(full);
  }
  return out;
}

// 1. Root & package Apache-2.0 licenses + LICENSE/NOTICE files
const rootPkg = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'));
if (rootPkg.license !== 'Apache-2.0') fail(`Root package.json license must be Apache-2.0, got ${rootPkg.license}`);
const rootLicensePath = resolve(root, 'LICENSE');
if (!existsSync(rootLicensePath)) fail('Missing root LICENSE file');
else {
  // Gate (c): the root LICENSE must be the byte-exact canonical Apache License 2.0
  // text (https://www.apache.org/licenses/LICENSE-2.0.txt), so GitHub classifies it
  // as Apache-2.0 and not "Other".
  const CANONICAL_APACHE_2_0_SHA256 = 'cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30';
  const actual = createHash('sha256').update(readFileSync(rootLicensePath)).digest('hex');
  if (actual !== CANONICAL_APACHE_2_0_SHA256) {
    fail(`Root LICENSE is not the canonical Apache License 2.0 text (sha256 ${actual})`);
  }
}
const rootNoticePath = resolve(root, 'NOTICE');
if (!existsSync(rootNoticePath) || readFileSync(rootNoticePath, 'utf8').trim().length === 0) {
  fail('Missing or empty root NOTICE file');
}

// Read the spec pin up front: package manifests must trace back to it (Gate b transitive).
const pinPath = resolve(root, 'SPEC-PIN.json');
const pin = existsSync(pinPath) ? JSON.parse(readFileSync(pinPath, 'utf8')) : null;
if (!pin) fail('Missing SPEC-PIN.json');

const adj = new Map([...EXPECTED_PACKAGES.keys()].map((d) => [d, new Set()]));
const forbiddenHost = /portaless|sqlite-driver|better-sqlite3/i;
const isNodeImport = (specifier) => specifier.startsWith('node:') || isBuiltin(specifier);

function importsIn(file, text) {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const imports = [];
  function visit(node) {
    let specifier;
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) specifier = node.moduleSpecifier;
    if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) specifier = node.argument.literal;
    if (ts.isExternalModuleReference(node)) specifier = node.expression;
    if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword
      || (ts.isIdentifier(node.expression) && ['require', '__require'].includes(node.expression.text)))) {
      specifier = node.arguments[0];
    }
    if (specifier && ts.isStringLiteralLike(specifier)) imports.push(specifier.text);
    ts.forEachChild(node, visit);
  }
  visit(source);
  return imports;
}

for (const [dir, meta] of EXPECTED_PACKAGES) {
  const pkgDir = resolve(root, 'packages', dir);
  const pkgJsonPath = resolve(pkgDir, 'package.json');
  const licPath = resolve(pkgDir, 'LICENSE');
  if (!existsSync(pkgJsonPath)) {
    fail(`Missing packages/${dir}/package.json`);
    continue;
  }
  if (!existsSync(licPath)) fail(`Missing packages/${dir}/LICENSE`);
  else if (existsSync(resolve(root, 'LICENSE')) && !readFileSync(licPath).equals(readFileSync(resolve(root, 'LICENSE')))) {
    fail(`packages/${dir}/LICENSE must match the root license`);
  }
  const pkg = JSON.parse(readFileSync(pkgJsonPath, 'utf8'));
  if (pkg.name !== meta.name) fail(`packages/${dir}/package.json name must be ${meta.name}, got ${pkg.name}`);
  if (pkg.license !== 'Apache-2.0') fail(`packages/${dir}/package.json license must be Apache-2.0, got ${pkg.license}`);
  // Gate (b): every package version must match the root version exactly.
  if (pkg.version !== rootPkg.version) {
    fail(`packages/${dir}/package.json version ${pkg.version} != root version ${rootPkg.version}`);
  }
  // Gate (b) transitive traceability: veraredSpecCommit must equal the SPEC-PIN commit.
  if (pin && pkg.veraredSpecCommit !== pin.commit) {
    fail(`packages/${dir}/package.json veraredSpecCommit ${pkg.veraredSpecCommit} != SPEC-PIN.json commit ${pin.commit}`);
  }
  // Gate (b): workspace @verared/* dependencies must be pinned to the exact root
  // version; external @verared/* dependencies (e.g. @verared/gerarion-time from
  // verared/gerarion) must be exact pins too — no ^, ~ or ranges anywhere.
  for (const field of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) {
    for (const [dep, constraint] of Object.entries(pkg[field] ?? {})) {
      if (!dep.startsWith('@verared/')) continue;
      if (NAME_TO_DIR.has(dep)) {
        if (constraint !== rootPkg.version) {
          fail(`packages/${dir}/package.json ${field} ${dep}@${constraint} must be exactly ${rootPkg.version}`);
        }
      } else if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[\da-zA-Z-]+(?:\.[\da-zA-Z-]+)*)?$/.test(constraint)) {
        fail(`packages/${dir}/package.json ${field} external ${dep}@${constraint} must be an exact pin (no ^, ~ or ranges)`);
      }
    }
  }
  // Gate (c): no copyleft (GPL/AGPL/LGPL) runtime dependency, checked against installed manifests.
  for (const field of ['dependencies', 'optionalDependencies', 'peerDependencies']) {
    for (const dep of Object.keys(pkg[field] ?? {})) {
      if (NAME_TO_DIR.has(dep)) continue; // workspace packages are license-checked above
      let dir2 = pkgDir;
      let manifest = null;
      while (true) {
        const candidate = resolve(dir2, 'node_modules', dep, 'package.json');
        if (existsSync(candidate)) { manifest = JSON.parse(readFileSync(candidate, 'utf8')); break; }
        const parent = resolve(dir2, '..');
        if (parent === dir2) break;
        dir2 = parent;
      }
      if (!manifest) fail(`packages/${dir}: runtime dependency ${dep} is not installed; cannot audit its license`);
      else {
        const lic = Array.isArray(manifest.licenses) ? manifest.licenses.map((l) => l.type ?? l).join(' ') :
          (typeof manifest.license === 'object' ? manifest.license.type : manifest.license) ?? '';
        if (/GPL/i.test(String(lic))) {
          fail(`packages/${dir}: copyleft runtime dependency ${dep} (license: ${lic})`);
        }
      }
    }
  }
  // Gate (c): every package ships a non-empty NOTICE.
  const noticePath = resolve(pkgDir, 'NOTICE');
  if (!existsSync(noticePath) || readFileSync(noticePath, 'utf8').trim().length === 0) {
    fail(`Missing or empty packages/${dir}/NOTICE`);
  }

  if (forbiddenHost.test(readFileSync(pkgJsonPath, 'utf8'))) {
    fail(`Forbidden host reference in packages/${dir}/package.json`);
  }
  // Gate (b): no portaless coupling anywhere in the package (sources, tests, scripts, docs).
  for (const f of walkAll(pkgDir)) {
    if (forbiddenHost.test(readFileSync(f, 'utf8'))) {
      fail(`Forbidden host reference in ${relative(root, f).replaceAll('\\\\', '/')}`);
    }
  }

  const files = walk(resolve(pkgDir, 'src'));
  for (const f of files) {
    const rel = relative(root, f).replaceAll('\\', '/');
    const text = readFileSync(f, 'utf8');
    if (forbiddenHost.test(text)) fail(`Forbidden host reference in ${rel}`);
    for (const spec of importsIn(f, text)) {
      if (spec.includes('/packages/') || /(?:\.\.\/)+[^/]+\/src\//.test(spec)) {
        fail(`Deep packages/*/src/ import in ${rel}: ${spec}`);
      }
      if ((dir === 'net' || dir === 'apw-resolver' || (dir === 'ltp-engine' && rel.includes('/temporal/'))) && isNodeImport(spec)) {
        fail(`Forbidden node:* import in Web-API pure ${meta.name} surface (${rel}): ${spec}`);
      }
      const pkgBase = spec.startsWith('@verared/') ? spec.split('/').slice(0, 2).join('/') : null;
      if (pkgBase && NAME_TO_DIR.has(pkgBase)) {
        const targetDir = NAME_TO_DIR.get(pkgBase);
        const targetLayer = EXPECTED_PACKAGES.get(targetDir).layer;
        if (targetLayer > meta.layer) {
          fail(`Upward layer violation in ${rel}: ${meta.name} (L${meta.layer}) -> ${pkgBase} (L${targetLayer})`);
        }
        if (targetDir !== dir) adj.get(dir).add(targetDir);
      }
    }
  }
  const distDir = resolve(pkgDir, 'dist');
  if (!existsSync(distDir)) fail(`Missing packages/${dir}/dist; run npm run build first`);
  else {
    for (const file of walk(distDir)) {
      if (forbiddenHost.test(readFileSync(file, 'utf8'))) {
        fail(`Forbidden host reference in ${relative(root, file)}`);
      }
    }
  }
}

// Check each deployable graph, resolving workspace references to sources for the source checks.
for (const rel of ['packages/net/src/index.ts', 'packages/apw-resolver/src/standalone.ts',
  'packages/net/dist/index.js', 'packages/apw-resolver/dist/standalone.js',
  'packages/apw-resolver/src/temporal/index.ts', 'packages/apw-resolver/dist/temporal/index.js',
  'packages/ltp-engine/src/temporal/index.ts', 'packages/ltp-engine/dist/temporal/index.js']) {
  try {
    const graph = await build({
      absWorkingDir: root, entryPoints: [rel], format: 'esm', bundle: true,
      platform: 'neutral', mainFields: ['module', 'main'], write: false,
      logLevel: 'silent', metafile: true,
      alias: rel.includes('/src/') ? { '@verared/net': './packages/net/src/index.ts' } : {},
      plugins: [{ name: 'check-node-imports', setup(builder) {
        builder.onResolve({ filter: /.*/ }, ({ path }) => isNodeImport(path) ? { path, external: true } : undefined);
      } }],
    });
    for (const file of Object.keys(graph.metafile.inputs)) {
      const path = resolve(root, file);
      for (const spec of importsIn(path, readFileSync(path, 'utf8'))) {
        if (isNodeImport(spec)) fail(`Forbidden Node import ${spec} in ${file} (reachable from ${rel})`);
      }
    }
  } catch (error) {
    fail(`Cannot check Web-API graph ${rel}: ${error.message}`);
  }
}

// 3. Cycle detection (DFS)
const state = new Map();
function dfs(node, stack) {
  state.set(node, 1);
  for (const next of adj.get(node) || []) {
    if (state.get(next) === 1) {
      fail(`Dependency cycle detected: ${[...stack, next].join(' -> ')}`);
    } else if (!state.get(next)) {
      dfs(next, [...stack, next]);
    }
  }
  state.set(node, 2);
}
for (const node of adj.keys()) {
  if (!state.get(node)) dfs(node, [node]);
}

// 4. Verify SPEC-PIN.json (format + exact pin + normative digests)
if (pin) {
  const expectedDigests = {
    schemaBundleDigest: '2-OWDPkYHe3A_DYyUbSsE5t1jFRyNxNM6DnVml-Tp7w',
    originalCorpusDigest: 'fbc9_xl0gKJlfH7JCslUsoOgHoQNrFuVRGdyPKEme0U',
    previousCorpusDigest: 'wpevxHbAUDyL5OVybTC2ANQ8ISby1hkCefwUgfSNeVg',
    corpusDigest: 'wNQ9gG2BPs8JO1wPsiPgoz265juDT-TCjuGMbTzSYXA',
    numericExtensionDigest: 'RLmrcBc3SjFN1Mephzw6y7h3N5_mzKN9oLxLRkTZH1g',
  };
  if (typeof pin.commit !== 'string' || !/^[0-9a-f]{40}$/.test(pin.commit)) fail('SPEC-PIN.json commit must be 40 hex chars');
  if (typeof pin.tag !== 'string' || pin.tag.length === 0) fail('SPEC-PIN.json tag must be a non-empty string');
  if (typeof pin.tarball?.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(pin.tarball.sha256)) {
    fail('SPEC-PIN.json tarball.sha256 must be 64 hex chars');
  }
  if (pin.commit !== 'd6089f58924f53b1244734cdfbf234409f789726') fail('SPEC-PIN.json commit mismatch');
  if (pin.tag !== 'v0.2.1') fail('SPEC-PIN.json tag mismatch');
  if (pin.tarball?.sha256 !== '5f890a056a6d7c88a427e922374d92d391f86560ce03df19685dcdc88f2a1f15') {
    fail('SPEC-PIN.json tarball SHA-256 mismatch');
  }
  if (Object.keys(pin.digests ?? {}).length !== Object.keys(expectedDigests).length) fail('SPEC-PIN.json digest set mismatch');
  for (const [key, expected] of Object.entries(expectedDigests)) {
    if (pin.digests?.[key] !== expected) fail(`SPEC-PIN.json ${key} mismatch`);
  }
}

if (failures.length > 0) {
  console.error(`[check-stack-boundaries] FAILED (${failures.length} issue(s)):`);
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}

console.log(`[check-stack-boundaries] OK — ${EXPECTED_PACKAGES.size} Apache-2.0 trust packages, Time/Trust frontier (gerarion-time external, exact-pinned), exact versions + spec traceability, DAG, host neutrality, Web-API graphs, canonical LICENSE + NOTICE, copyleft-free runtime deps, exact SPEC-PIN.`);
