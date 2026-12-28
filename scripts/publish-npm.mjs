import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { npmReleasePlan } from './npm-release-plan.mjs';
import { publishBatch } from './npm-publish-batch.mjs';

const [mode, input, ...extra] = process.argv.slice(2);
const dryRun = mode === '--dry-run' && input === undefined;
if (!dryRun && !(mode === '--assets' && input && extra.length === 0)) {
  throw new Error('Usage: node scripts/publish-npm.mjs --dry-run | --assets <verified-tarball-directory>');
}
if (!dryRun && (process.env.GITHUB_ACTIONS !== 'true')) {
  throw new Error('Publication requires GitHub Actions with OIDC Trusted Publishing (id-token: write); no static NPM_TOKEN is used');
}

const plan = npmReleasePlan();
const root = fileURLToPath(new URL('../', import.meta.url));
const dir = dryRun ? mkdtempSync(join(tmpdir(), 'verared-npm-dry-run-')) : resolve(input);

try {
  if (dryRun) execFileSync(process.execPath, ['scripts/pack-release.mjs', dir], { cwd: root, stdio: 'inherit' });
  const manifest = readFileSync(join(dir, 'SHA256SUMS'), 'utf8').trim().split('\n');
  if (manifest.length !== plan.length) throw new Error('Unexpected number of release checksums');
  for (const { filename } of plan) {
    const digest = createHash('sha256').update(readFileSync(join(dir, filename))).digest('hex');
    if (!manifest.includes(`${digest}  ${filename}`)) throw new Error(`Invalid release checksum: ${filename}`);
  }

  if (dryRun) {
    for (const { name, version, filename } of plan) {
      const tag = version.includes('-') ? 'next' : 'latest';
      console.log(`[dry-run] ${name}@${version} ← ${filename} (public, provenance, dist-tag ${tag})`);
    }
  } else {
    await publishBatch(plan, dir);
  }
} finally {
  if (dryRun) rmSync(dir, { recursive: true, force: true });
}
