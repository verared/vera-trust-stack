#!/usr/bin/env node
// Apache-2.0. Packs all 9 @verared/* tarballs and verifies external consumer installation & ESM imports
// without querying registry.npmjs.org for any @verared/* package.
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const npmBin = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const checkTypes = process.argv.includes('--types');

const PACKAGE_DIRS = [
  'gerarion-time',
  'net',
  'apw-resolver',
  'ltp-engine',
  'ltp-reputation',
  'trust-layer',
  'cloud-images',
  'identity-atproto',
  'cli',
];

// @verared/* externos publicados desde OTROS repos: sí deben venir del registry.
// (Ninguno actualmente: @verared/gerarion-time se absorbió como workspace en M-07.)
const EXTERNAL_VERARED = new Set([]);

// Ensure dist/ is built
execFileSync(process.execPath, [resolve(root, 'scripts/build-packages.mjs')], { cwd: root, stdio: 'inherit' });

const workDir = mkdtempSync(join(tmpdir(), 'verared-tarball-smoke-'));
const tarballsDir = join(workDir, 'tarballs');
const consumerDir = join(workDir, 'consumer');
mkdirSync(tarballsDir, { recursive: true });
mkdirSync(consumerDir, { recursive: true });

try {
  const tarballs = {};
  for (const dir of PACKAGE_DIRS) {
    const pkgDir = resolve(root, 'packages', dir);
    const pkg = JSON.parse(readFileSync(resolve(pkgDir, 'package.json'), 'utf8'));
    const out = execFileSync(npmBin, ['pack', '--pack-destination', tarballsDir, '--silent'], {
      cwd: pkgDir,
      encoding: 'utf8',
    });
    const filename = out
      .trim()
      .split(/\r?\n/)
      .map((l) => l.trim())
      .findLast((l) => l.endsWith('.tgz'));
    if (!filename) throw new Error(`Failed to determine packed tarball filename for ${pkg.name}: ${out}`);
    tarballs[pkg.name] = `file:${join(tarballsDir, filename)}`;
  }

  // Pin every workspace dependency to the exact tarball in the consumer.
  const consumerPkg = {
    name: 'verared-tarball-consumer-smoke',
    private: true,
    type: 'module',
    dependencies: { ...tarballs },
    overrides: { ...tarballs },
  };
  writeFileSync(join(consumerDir, 'package.json'), JSON.stringify(consumerPkg, null, 2) + '\n', 'utf8');

  // Install consumer using local tarballs for all @verared/* packages
  execFileSync(npmBin, ['install', '--no-audit', '--no-fund', '--prefer-offline'], {
    cwd: consumerDir,
    stdio: 'inherit',
  });

  // Verify package-lock.json resolved every @verared/* package from local tarball (never registry.npmjs.org)
  const lock = JSON.parse(readFileSync(join(consumerDir, 'package-lock.json'), 'utf8'));
  for (const [pkgKey, meta] of Object.entries(lock.packages || {})) {
    if (pkgKey.includes('@verared/') && !EXTERNAL_VERARED.has(pkgKey.replace(/^node_modules\//, ''))) {
      const resolved = String(meta.resolved || '');
      if (resolved.includes('registry.npmjs.org')) {
        throw new Error(`@verared package ${pkgKey} resolved from npm registry instead of tarball: ${resolved}`);
      }
      if (!resolved.startsWith('file:')) {
        throw new Error(`@verared package ${pkgKey} did not resolve from tarball: ${resolved}`);
      }
    }
  }

  // Smoke-import every public entrypoint in pure Node ESM (no TypeScript stripping)
  const smokeScript = `
    import * as gerarionTime from '@verared/gerarion-time';
    import * as net from '@verared/net';
    import * as apw from '@verared/apw';
    import * as apwTemporal from '@verared/apw/temporal';
    import * as apwFull from '@verared/apw/full';
    import * as apwResolver from '@verared/apw/resolver';
    import * as apwDid from '@verared/apw/did-apw';
    import * as apwScoring from '@verared/apw/scoring';
    import * as apwFed from '@verared/apw/federation';
    import * as localTrust from '@verared/local-trust';
    import * as ltTemporal from '@verared/local-trust/temporal';
    import * as reputation from '@verared/reputation';
    import * as trustLayer from '@verared/trust-layer';
    import * as tlSiteTrust from '@verared/trust-layer/site-trust';
    import * as tlPolicy from '@verared/trust-layer/policy';
    import * as tlBilling from '@verared/trust-layer/billing';
    import * as tlLedger from '@verared/trust-layer/ledger';
    import * as tlNet from '@verared/trust-layer/net';
    import * as tlTemporal from '@verared/trust-layer/temporal';
    import * as cloudImages from '@verared/cloud-images';
    import * as ciTemporal from '@verared/cloud-images/temporal';
    import * as identityAtproto from '@verared/identity-atproto';
    import * as cli from '@verared/cli';

    const mods = {
      gerarionTime, net, apw, apwTemporal, ltTemporal, apwFull, apwResolver, apwDid, apwScoring, apwFed,
      localTrust, reputation, trustLayer, tlSiteTrust, tlPolicy,
      tlBilling, tlLedger, tlNet, tlTemporal, cloudImages, ciTemporal, identityAtproto, cli,
    };
    for (const [k, m] of Object.entries(mods)) {
      if (!m || Object.keys(m).length === 0) {
        throw new Error('Empty module exports for ' + k);
      }
    }
    if (typeof gerarionTime.verifyGstV2Offline !== 'function') throw new Error('Missing gerarionTime.verifyGstV2Offline');
    if (typeof gerarionTime.quickVerify !== 'function') throw new Error('Missing gerarionTime.quickVerify');
    if (typeof net.OperationBudget !== 'function') throw new Error('Missing net.OperationBudget');
    if (typeof apw.APW_TXT_PREFIX !== 'string') throw new Error('Missing apw.APW_TXT_PREFIX');
    if (typeof reputation.classifyLevel !== 'function') throw new Error('Missing reputation.classifyLevel');
    if (typeof tlSiteTrust.InMemorySiteTrustScoreStore !== 'function') throw new Error('Missing tlSiteTrust.InMemorySiteTrustScoreStore');
    if (typeof tlTemporal.verifyArtifactTemporal !== 'function') throw new Error('Missing tlTemporal.verifyArtifactTemporal');
    if (typeof ciTemporal.verifyImageTemporal !== 'function') throw new Error('Missing ciTemporal.verifyImageTemporal');
    if (typeof apwTemporal.verifyApwTemporal !== 'function') throw new Error('Missing apwTemporal.verifyApwTemporal');
    if (typeof ltTemporal.diagnoseLocalTrustTemporal !== 'function') throw new Error('Missing ltTemporal.diagnoseLocalTrustTemporal');
    console.log('[smoke-tarballs] Imported and verified all ' + Object.keys(mods).length + ' public ESM entrypoints from tarballs OK.');
  `;
  writeFileSync(join(consumerDir, 'smoke.mjs'), smokeScript, 'utf8');
  execFileSync(process.execPath, [join(consumerDir, 'smoke.mjs')], { cwd: consumerDir, stdio: 'inherit' });

  if (!checkTypes) {
    const bin = join(consumerDir, 'node_modules/.bin/verared');
    const vectors = resolve(process.env.VERARED_SPEC_DIR ?? resolve(root, '../vera-trust-spec/spec'), 'vectors/v1.3');
    const run = (args) => execFileSync(process.execPath, [bin, ...args], { cwd: consumerDir, encoding: 'utf8' });
    if (!run(['--help']).includes('verared verify <domain>')) throw new Error('CLI help is missing');
    const report = run(['conformance', vectors]);
    if (!report.includes('110 passed, 0 failed, 0 unsupported')) throw new Error(`Unexpected APW conformance: ${report}`);
    console.log(`[smoke-tarballs] Installed CLI help and APW conformance OK: ${report.trim()}`);
  }

  if (checkTypes) {
    const typeAssertions = [];
    const names = new Set();
    for (const dir of PACKAGE_DIRS) {
      const manifest = JSON.parse(readFileSync(join(root, 'packages', dir, 'package.json'), 'utf8'));
      const installedDir = join(consumerDir, 'node_modules', manifest.name);
      const pkg = JSON.parse(readFileSync(join(installedDir, 'package.json'), 'utf8'));
      if (pkg.publishConfig?.access !== 'public' || pkg.license !== 'Apache-2.0'
        || pkg.engines?.node !== '>=24' || pkg.repository?.directory !== `packages/${dir}`
        || !pkg.files?.includes('dist') || !existsSync(join(installedDir, 'LICENSE'))
        || pkg.types !== pkg.exports?.['.']?.types) throw new Error(`Invalid publication metadata for ${manifest.name}`);
      for (const [subpath, target] of Object.entries(pkg.exports)) {
        const name = subpath === '.' ? pkg.name : `${pkg.name}/${subpath.slice(2)}`;
        names.add(name);
        if (!existsSync(join(installedDir, target.types))) throw new Error(`Missing types for ${name}`);
        const mod = await import(pathToFileURL(join(installedDir, target.import)).href);
        // Check that every actual runtime export exists in the public declaration surface.
        typeAssertions.push(`type Missing_${names.size} = AssertNever<Exclude<${Object.keys(mod).map(JSON.stringify).join(' | ') || 'never'}, keyof typeof import(${JSON.stringify(name)})>>;`);
      }
    }
    const smokeNames = new Set([...smokeScript.matchAll(/from '([^']+)'/g)].map((match) => match[1]));
    if (smokeNames.size !== names.size || [...names].some((name) => !smokeNames.has(name))) {
      throw new Error(`Smoke imports must match all ${names.size} declared entrypoints`);
    }
    writeFileSync(join(consumerDir, 'smoke.mts'), `${smokeScript}\ntype AssertNever<T extends never> = T;\n${typeAssertions.join('\n')}\n`, 'utf8');
    copyFileSync(join(root, 'scripts/fixtures/gatekeeper.mts'), join(consumerDir, 'gatekeeper.mts'));
    execFileSync(process.execPath, [join(root, 'node_modules/typescript/bin/tsc'),
      '--noEmit', '--strict', '--module', 'NodeNext', '--moduleResolution', 'NodeNext', '--target', 'ES2022', 'smoke.mts', 'gatekeeper.mts'], {
      cwd: consumerDir, stdio: 'inherit',
    });
    console.log(`[smoke-types] Verified all ${names.size} public entrypoints and the Gatekeeper consumer with strict NodeNext resolution.`);
  }
} finally {
  if (existsSync(workDir)) rmSync(workDir, { recursive: true, force: true });
}
