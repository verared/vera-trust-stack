import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { npmReleasePlan, registry } from './npm-release-plan.mjs';
import { installWithPropagationRetries, waitForAllPublished } from './npm-propagation.mjs';

const plan = npmReleasePlan();
const dir = mkdtempSync(join(tmpdir(), 'verared-npm-smoke-'));
try {
  writeFileSync(join(dir, 'package.json'), JSON.stringify({
    private: true, type: 'module', dependencies: Object.fromEntries(plan.map(({ name, version }) => [name, version])),
  }));
  await waitForAllPublished(plan);
  const { stdout, stderr } = await installWithPropagationRetries(
    ['install', '--registry', registry, '--prefer-online', '--no-audit', '--no-fund'], { cwd: dir },
  );
  if (stdout) process.stdout.write(stdout);
  if (stderr) process.stderr.write(stderr);
  const { packages } = JSON.parse(readFileSync(join(dir, 'package-lock.json'), 'utf8'));
  const expected = new Map(plan.map((pkg) => [pkg.name, pkg.version]));
  for (const [key, info] of Object.entries(packages)) {
    const name = key.match(/(?:^|\/)node_modules\/(@verared\/[^/]+)$/)?.[1];
    if (!name) continue;
    // Every @verared/* package in the consumer must come from the registry (never a
    // link or another origin). Release-plan packages must match the plan version
    // exactly; external @verared/* dependencies (e.g. @verared/gerarion-time, owned
    // by verared/gerarion — Time/Trust frontier) are allowed at their own pinned
    // version as long as they resolve from the registry.
    if (info.link || new URL(info.resolved).origin !== registry) {
      throw new Error(`Invalid registry resolution: ${key}`);
    }
    const expectedVersion = expected.get(name);
    if (expectedVersion !== undefined && info.version !== expectedVersion) {
      throw new Error(`Invalid registry resolution: ${key}`);
    }
  }
  for (const { name } of plan) if (!packages[`node_modules/${name}`]) throw new Error(`Missing registry installation of ${name}`);
  const entries = plan.flatMap(({ name, exports }) => exports.map((key) => key === '.' ? name : `${name}/${key.slice(2)}`));
  const source = `for (const name of ${JSON.stringify(entries)}) if (!Object.keys(await import(name)).length) throw new Error('Empty exports: ' + name);`;
  execFileSync(process.execPath, ['--input-type=module', '-e', source], { cwd: dir, stdio: 'inherit' });
  execFileSync(process.execPath, [join(dir, 'node_modules/.bin/verared'), '--help'], { cwd: dir, stdio: 'inherit' });
  console.log(`[smoke-npm] ${plan.length} registry packages and ${entries.length} entrypoints verified`);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
