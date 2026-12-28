// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 verared contributors
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { checkPure } from "../scripts/check-no-node-imports.mjs";

const checker = fileURLToPath(new URL("../scripts/check-no-node-imports.mjs", import.meta.url));
test("the complete requested builtin family is rejected without a node prefix", async () => {
  const names = "assert buffer child_process cluster console constants crypto dgram diagnostics_channel dns domain events fs http http2 https inspector module net os path perf_hooks process punycode querystring readline repl stream string_decoder sys timers tls trace_events tty url util v8 vm wasi worker_threads zlib".split(" ");
  const root = mkdtempSync(path.join(tmpdir(), "gtime-builtins-"));
  try {
    mkdirSync(path.join(root, "src"));
    for (const name of names) {
      writeFileSync(path.join(root, "src/index.ts"), `import ${JSON.stringify(name)};`);
      await assert.rejects(checkPure(root), /forbidden Node builtin/);
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});
function fixture(files, run) {
  const root = mkdtempSync(path.join(tmpdir(), "gtime-pure-"));
  try {
    for (const [rel, text] of Object.entries(files)) {
      const full = path.join(root, rel); mkdirSync(path.dirname(full), { recursive: true }); writeFileSync(full, text);
    }
    run(spawnSync(process.execPath, [checker, "--package-root", root], { encoding: "utf8" }));
  } finally { rmSync(root, { recursive: true, force: true }); }
}

test("purity rejects prefixed/unprefixed builtins, subpaths, reexports, require and computed imports", () => {
  for (const source of [
    'import "node:fs";', 'export * from "assert/strict";', 'import("crypto");',
    'const fs = require("fs/promises");', 'import("node:" + "fs");',
    'import x from "timers/promises";',
    'const load = require; load("fs");', 'module.require("fs");', 'globalThis["require"]("fs");',
    'const load = module.require; load("fs");', 'const load = globalThis["require"]; load("fs");',
  ]) fixture({ "src/index.ts": source }, (r) => {
    assert.notEqual(r.status, 0, source); assert.match(r.stderr, /forbidden Node builtin|cannot be audited/);
  });
});

test("purity traverses dependencies and rejects Node-only export conditions even if the browser graph is clean", () => {
  fixture({
    "src/index.ts": 'export * from "dep";',
    "node_modules/dep/package.json": JSON.stringify({ name: "dep", type: "module", exports: { browser: "./browser.js", node: "./node.js" } }),
    "node_modules/dep/browser.js": 'export const ok = true;',
    "node_modules/dep/node.js": 'export { readFileSync } from "fs";',
  }, (r) => { assert.notEqual(r.status, 0); assert.match(r.stderr, /forbidden Node builtin.*fs/); });
});

test("purity inspects transitive dynamic imports and excludes tooling only", () => {
  fixture({
    "src/index.ts": 'export const load = () => import("dep");',
    "node_modules/dep/package.json": '{"name":"dep","type":"module","exports":"./index.js"}',
    "node_modules/dep/index.js": 'export { homedir } from "os";',
  }, (r) => { assert.notEqual(r.status, 0); assert.match(r.stderr, /forbidden Node builtin.*os/); });
  fixture({ "dist/index.js": 'export const ok = () => crypto.subtle;', "scripts/build.mjs": 'import "node:fs";' },
    (r) => { assert.equal(r.status, 0, r.stderr); });
  fixture({ "src/index.ts": 'interface Policy { require: "anchored" }; export const p: Policy = { require: "anchored" }; p.require;' },
    (r) => { assert.equal(r.status, 0, r.stderr); });
});
