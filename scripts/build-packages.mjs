#!/usr/bin/env node
// Apache-2.0. Compiles the @verared/* packages to ESM and declarations in topological order.
import { execFileSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizeDeclarations } from './normalize-declarations.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const tscBin = resolve(root, 'node_modules/typescript/bin/tsc');
const esbuildBin = resolve(root, 'node_modules/esbuild/bin/esbuild');

const PACKAGES = [
  {
    dir: 'gerarion-time',
    name: '@verared/gerarion-time',
    // L0 temporal layer, absorbed from verared/gerarion (Apache-2.0). Built with a
    // full NodeNext tsc emit (per-module dist layout, like the upstream package its
    // consumers already use) instead of esbuild bundling: src/core.mjs is the vendored
    // verbatim deterministic core and must ship as dist/core.mjs next to dist/core.d.mts.
    tscFullEmit: true,
    entries: [],
    forbidNodeBuiltins: [],
  },
  {
    dir: 'net',
    name: '@verared/net',
    platform: 'neutral',
    entries: [['src/index.ts', 'dist/index.js']],
    forbidNodeBuiltins: ['dist/index.js'],
  },
  {
    dir: 'apw-resolver',
    name: '@verared/apw',
    platform: 'neutral',
    entries: [
      ['src/standalone.ts', 'dist/standalone.js'],
      ['src/index.ts', 'dist/index.js'],
      ['src/did-apw/index.ts', 'dist/did-apw/index.js'],
      ['src/scoring/index.ts', 'dist/scoring/index.js'],
      ['src/federation/index.ts', 'dist/federation/index.js'],
      ['src/temporal/index.ts', 'dist/temporal/index.js'],
    ],
    forbidNodeBuiltins: ['dist/standalone.js', 'dist/temporal/index.js'],
  },
  {
    dir: 'ltp-engine',
    name: '@verared/local-trust',
    platform: 'node',
    entries: [['src/index.ts', 'dist/index.js'], ['src/temporal/index.ts', 'dist/temporal/index.js']],
    forbidNodeBuiltins: ['dist/temporal/index.js'],
  },
  {
    dir: 'ltp-reputation',
    name: '@verared/reputation',
    platform: 'neutral',
    entries: [['src/index.ts', 'dist/index.js']],
    forbidNodeBuiltins: [],
  },
  {
    dir: 'trust-layer',
    name: '@verared/trust-layer',
    platform: 'neutral',
    entries: [
      ['src/index.ts', 'dist/index.js'],
      ['src/site-trust/index.ts', 'dist/site-trust/index.js'],
      ['src/policy/index.ts', 'dist/policy/index.js'],
      ['src/billing/index.ts', 'dist/billing/index.js'],
      ['src/ledger/index.ts', 'dist/ledger/index.js'],
      ['src/net/index.ts', 'dist/net/index.js'],
      ['src/temporal/index.ts', 'dist/temporal/index.js'],
    ],
    forbidNodeBuiltins: [],
  },
  {
    dir: 'cloud-images',
    name: '@verared/cloud-images',
    platform: 'neutral',
    entries: [['src/index.ts', 'dist/index.js'], ['src/temporal/index.ts', 'dist/temporal/index.js']],
    forbidNodeBuiltins: [],
  },
  {
    dir: 'identity-atproto',
    name: '@verared/identity-atproto',
    platform: 'neutral',
    entries: [['src/index.ts', 'dist/index.js']],
    forbidNodeBuiltins: [],
  },
  {
    dir: 'cli',
    name: '@verared/cli',
    platform: 'node',
    entries: [['src/index.ts', 'dist/index.js'], ['src/cli.ts', 'dist/cli.js']],
    forbidNodeBuiltins: [],
  },
];

for (const pkg of PACKAGES) {
  const pkgDir = resolve(root, 'packages', pkg.dir);
  const distDir = resolve(pkgDir, 'dist');
  rmSync(distDir, { recursive: true, force: true });
  mkdirSync(distDir, { recursive: true });

  if (pkg.tscFullEmit) {
    // 1. Full NodeNext emit (JS + declarations, per-module layout).
    execFileSync(process.execPath, [tscBin, '-p', 'tsconfig.build.json'], {
      cwd: pkgDir,
      stdio: 'inherit',
    });
    // 2. Ship the vendored verbatim core next to its hand-written declarations.
    copyFileSync(resolve(pkgDir, 'src/core.mjs'), resolve(distDir, 'core.mjs'));
    copyFileSync(resolve(pkgDir, 'src/core.d.mts'), resolve(distDir, 'core.d.mts'));
    // 3. Enforce 0 node:* imports across src/, dist/ and the transitive runtime graphs.
    execFileSync(process.execPath, [resolve(pkgDir, 'scripts/check-no-node-imports.mjs')], {
      cwd: pkgDir,
      stdio: 'inherit',
    });
    for (const file of readdirSync(distDir)) {
      if (!/\.[cm]?js$/.test(file)) continue;
      const content = readFileSync(resolve(distDir, file), 'utf8');
      if (/(?:from|import)\s*['"]node:/.test(content) || /require\(['"]node:/.test(content)) {
        throw new Error(`Forbidden node:* import detected in Web-API pure artifact ${pkg.dir}/dist/${file}`);
      }
    }
    console.log(`[build-packages] OK ${pkg.name} (tsc full emit + vendored core)`);
    continue;
  }

  // 1. Emit .d.ts declarations via tsc
  execFileSync(process.execPath, [tscBin, '-p', 'tsconfig.build.json', '--emitDeclarationOnly'], {
    cwd: pkgDir,
    stdio: 'inherit',
  });
  normalizeDeclarations(distDir);

  // 2. Bundle each public entry point to ESM .js with external packages
  for (const [srcRel, outRel] of pkg.entries) {
    const outFull = resolve(pkgDir, outRel);
    mkdirSync(dirname(outFull), { recursive: true });
    execFileSync(
      esbuildBin,
      [
        resolve(pkgDir, srcRel),
        '--bundle',
        '--format=esm',
        `--platform=${pkg.platform}`,
        '--packages=external',
        `--outfile=${outFull}`,
      ],
      { cwd: pkgDir, stdio: 'inherit' },
    );
    if (pkg.dir === 'cli' && srcRel === 'src/cli.ts') chmodSync(outFull, 0o755);

    const dtsPath = outFull.replace(/\.js$/, '.d.ts');
    if (!existsSync(dtsPath)) {
      throw new Error(`Missing declaration file ${dtsPath} for ${pkg.name}`);
    }
  }

  // 3. Enforce 0 node:* imports in Web-API pure entry points
  for (const checkRel of pkg.forbidNodeBuiltins) {
    const content = readFileSync(resolve(pkgDir, checkRel), 'utf8');
    if (/(?:from|import)\s*['"]node:/.test(content) || /require\(['"]node:/.test(content)) {
      throw new Error(`Forbidden node:* import detected in Web-API pure artifact ${pkg.dir}/${checkRel}`);
    }
  }

  console.log(`[build-packages] OK ${pkg.name} (${pkg.entries.length} entrypoint(s))`);
}

console.log(`[build-packages] All ${PACKAGES.length} @verared/* packages compiled to dist/ cleanly.`);
