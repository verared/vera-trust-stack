// Apache-2.0. Real CLI/subprocess exit checks; npm and fetch stay isolated from the network.
import { afterEach, beforeEach, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { npmReleasePlan } from '../../scripts/npm-release-plan.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const plan = npmReleasePlan();
let dir: string;

beforeEach(() => {
  mkdirSync(join(root, '.git'), { recursive: true });
  dir = mkdtempSync(join(root, '.git/npm-publish-cli-'));
  mkdirSync(join(dir, 'bin'));
  const checksums = plan.map(({ filename }) => {
    const bytes = Buffer.from(filename);
    writeFileSync(join(dir, filename), bytes);
    return `${createHash('sha256').update(bytes).digest('hex')}  ${filename}`;
  });
  writeFileSync(join(dir, 'SHA256SUMS'), checksums.join('\n') + '\n');
  writeFileSync(join(dir, 'bootstrap.mjs'), `
    globalThis.fetch = async () => new Response('{}', { status: 404 });
    if (process.env.TEST_LATE_CLOCK) {
      let elapsed = 0;
      Object.defineProperty(globalThis, 'performance', { value: { now: () => elapsed += 300001 } });
    }
  `);
  const npm = join(dir, 'bin/npm');
  writeFileSync(npm, `#!${process.execPath}
    import { appendFileSync } from 'node:fs';
    const args = process.argv.slice(2);
    appendFileSync(process.env.TEST_NPM_LOG, JSON.stringify(args) + '\\n');
    if (args[0] === 'publish') {
      if (process.env.TEST_PUBLISH_FAIL && args[1].includes(process.env.TEST_PUBLISH_FAIL)) {
        process.stderr.write('npm error code E403\\nnpm error publication denied\\n');
        process.exit(9);
      }
    } else if (args[0] === 'view') {
      process.stdout.write('${plan[0].version}\\n');
    } else process.exit(77);
  `);
  chmodSync(npm, 0o755);
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

function run(extra: Record<string, string> = {}) {
  return spawnSync(process.execPath, ['--import', join(dir, 'bootstrap.mjs'), 'scripts/publish-npm.mjs', '--assets', dir], {
    cwd: root, encoding: 'utf8', timeout: 10_000, killSignal: 'SIGKILL',
    env: { ...process.env, PATH: join(dir, 'bin') + delimiter + process.env.PATH,
      GITHUB_ACTIONS: 'true', NODE_AUTH_TOKEN: 'test-only-no-registry-access', TEST_NPM_LOG: join(dir, 'events'), ...extra },
  });
}
function events() {
  return readFileSync(join(dir, 'events'), 'utf8').trim().split('\n').map((line) => JSON.parse(line));
}

it('uses the workflow CLI to publish eight sequential subprocesses before registry visibility checks', () => {
  const result = run();
  expect(result.error).toBeUndefined();
  expect(result.status, result.stderr).toBe(0);
  const calls = events();
  expect(calls.map(([command]) => command)).toEqual([...plan.map(() => 'publish'), ...plan.map(() => 'view')]);
  expect(calls.slice(0, plan.length).map((args) => args[1])).toEqual(plan.map(({ filename }) => join(dir, filename)));
  expect(calls.slice(0, plan.length).every((args) => args.includes('--provenance') && args.at(-1) === 'latest')).toBe(true);
  expect(result.stdout.match(/\[visible\]/g)).toHaveLength(plan.length);
});

it('exits nonzero on a real failed publish subprocess and never publishes its dependents', () => {
  const result = run({ TEST_PUBLISH_FAIL: 'verared-local-trust-' });
  expect(result.error).toBeUndefined();
  expect(result.status).not.toBe(0);
  expect(result.stderr).toContain(`@verared/local-trust@${plan[2].version}`);
  expect(result.stderr).toContain('publication denied');
  expect(events()).toHaveLength(3);
  expect(events().every(([command]) => command === 'publish')).toBe(true);
  expect(result.stdout).not.toContain('[visible]');
});

it('exits nonzero rather than accepting visibility after the propagation deadline', () => {
  const result = run({ TEST_LATE_CLOCK: 'true' });
  expect(result.error).toBeUndefined();
  expect(result.status).not.toBe(0);
  expect(result.stderr).toContain(`@verared/net@${plan[0].version}`);
  expect(result.stderr).toContain('after 300 seconds');
  expect(result.stdout).not.toContain('[visible]');
});

it('preserves the GitHub Actions OIDC requirement (no static NPM_TOKEN)', () => {
  const result = run({ GITHUB_ACTIONS: '' });
  expect(result.status).not.toBe(0);
  expect(result.stderr).toContain('Publication requires GitHub Actions with OIDC Trusted Publishing');
});

it('rejects modified assets before any publication or visibility checks', () => {
  writeFileSync(join(dir, plan[0].filename), 'tampered');
  const result = run();
  expect(result.status).not.toBe(0);
  expect(result.stderr).toContain(`Invalid release checksum: ${plan[0].filename}`);
});
