// Apache-2.0. Exercise the same orchestrator invoked by the release CLI.
import { afterEach, expect, it, vi } from 'vitest';
import { join } from 'node:path';
import { npmReleasePlan, registry } from '../../scripts/npm-release-plan.mjs';
import { publishBatch } from '../../scripts/npm-publish-batch.mjs';
import { publishPackage, waitUntilPublished } from '../../scripts/npm-propagation.mjs';

afterEach(() => vi.useRealTimers());

const plan = npmReleasePlan();
const order = ['net', 'gerarion-time', 'apw', 'local-trust', 'reputation', 'trust-layer', 'cloud-images', 'identity-atproto', 'cli'];
const absent = () => new Response('{}', { status: 404 });
function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
}

it('publishes all nine in dependency order, then starts every final wait concurrently', async () => {
  expect(plan.map(({ name }) => name)).toEqual(order.map((name) => `@verared/${name}`));
  const firstPublish = deferred();
  const visibility = plan.map(deferred);
  const events: string[] = [];
  const publish = vi.fn(async (name) => {
    events.push(`publish:${name}`);
    if (name === plan[0].name) await firstPublish.promise;
  });
  const wait = vi.fn((name) => {
    events.push(`wait:${name}`);
    return visibility[plan.findIndex((pkg) => pkg.name === name)].promise;
  });
  const fetch = vi.fn(async () => absent());
  const log = vi.fn();
  const batch = publishBatch(plan, '/assets', { fetch, publish, wait, log });
  await vi.waitFor(() => expect(publish).toHaveBeenCalledTimes(1));
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(wait).not.toHaveBeenCalled();
  firstPublish.resolve();
  await vi.waitFor(() => expect(wait).toHaveBeenCalledTimes(9));
  expect(events).toEqual([
    ...plan.map(({ name }) => `publish:${name}`), ...plan.map(({ name }) => `wait:${name}`),
  ]);
  for (const [i, pkg] of plan.entries()) {
    expect(publish.mock.calls[i]).toEqual([pkg.name, pkg.version, [
      'publish', join('/assets', pkg.filename), '--registry', registry, '--access', 'public',
      '--provenance', '--tag', 'latest',
    ]]);
    expect(fetch.mock.calls[i][0]).toBe(`${registry}/${encodeURIComponent(pkg.name)}/${pkg.version}`);
    expect(fetch.mock.calls[i][1]).toMatchObject({ redirect: 'error', headers: { 'Cache-Control': 'no-cache' } });
  }
  for (const visible of visibility.slice(0, -1)) visible.resolve();
  await Promise.resolve();
  expect(log).not.toHaveBeenCalled();
  visibility.at(-1)!.resolve();
  await batch;
  expect(log.mock.calls).toEqual(plan.map(({ name, version }) => [`[visible] ${name}@${version}`]));
});

it('skips exact existing versions but still verifies their final visibility', async () => {
  const fetch = vi.fn(async (url) => {
    const pkg = plan.find(({ name }) => url.includes(encodeURIComponent(name)))!;
    return Response.json({ name: pkg.name, version: pkg.version });
  });
  const publish = vi.fn();
  const wait = vi.fn().mockResolvedValue(undefined);
  await publishBatch(plan, '/assets', { fetch, publish, wait, log: vi.fn() });
  expect(publish).not.toHaveBeenCalled();
  expect(wait.mock.calls.map(([name, version]) => [name, version])).toEqual(plan.map(({ name, version }) => [name, version]));
});

it.each([
  [401, {}], [403, {}], [500, {}], [200, { name: '@verared/wrong', version: '0.1.0' }],
  [200, { name: '@verared/net', version: '0.1.0-rc.1' }], [200, {}],
])('rejects registry status/metadata %i %j before publishing', async (status, body) => {
  const publish = vi.fn();
  const wait = vi.fn();
  const fetch = vi.fn(async () => Response.json(body, { status }));
  await expect(publishBatch(plan, '/assets', { fetch, publish, wait })).rejects.toThrow(`Cannot check ${plan[0].name}@${plan[0].version}`);
  expect(publish).not.toHaveBeenCalled();
  expect(wait).not.toHaveBeenCalled();
});

it('aborts at a failed publication without publishing dependents or reporting visibility', async () => {
  const npm = vi.fn().mockResolvedValue({ stdout: '', stderr: '' });
  npm.mockResolvedValueOnce({ stdout: '', stderr: '' }).mockResolvedValueOnce({ stdout: '', stderr: '' })
    .mockRejectedValueOnce(new Error('exit code 9'));
  const wait = vi.fn();
  const log = vi.fn();
  await expect(publishBatch(plan, '/assets', {
    fetch: async () => absent(), publish: (name, version, args) => publishPackage(name, version, args, { npm }), wait, log,
  })).rejects.toThrow(`Batch publication failed for @verared/apw@${plan[2].version}`);
  expect(npm).toHaveBeenCalledTimes(3);
  expect(wait).not.toHaveBeenCalled();
  expect(log).not.toHaveBeenCalled();
});

it('fails the complete batch when one exact version never propagates within 300 seconds', async () => {
  vi.useFakeTimers();
  const npm = vi.fn(async (args) => {
    if (args[1].startsWith('@verared/local-trust@')) throw Object.assign(new Error('missing'), { stderr: 'npm error code E404' });
    return { stdout: `${plan[0].version}\n` };
  });
  const log = vi.fn();
  const batch = publishBatch(plan, '/assets', {
    fetch: async () => absent(), publish: vi.fn().mockResolvedValue(undefined), log,
    wait: (name, version, options) => waitUntilPublished(name, version, {
      ...options, npm, now: () => Date.now(), pause: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    }),
  });
  const rejected = expect(batch).rejects.toThrow(`@verared/local-trust@${plan[3].version}`);
  await vi.advanceTimersByTimeAsync(300_000);
  await rejected;
  expect(log).not.toHaveBeenCalled();
  expect(npm.mock.calls.filter(([args]) => args[1].startsWith('@verared/local-trust@'))).toHaveLength(30);
  expect(vi.getTimerCount()).toBe(0);
});

it('retains next for prereleases', async () => {
  const publish = vi.fn().mockResolvedValue(undefined);
  const prerelease = plan.map((pkg) => ({ ...pkg, version: '0.1.1-rc.1' }));
  await publishBatch(prerelease, '/assets', {
    fetch: async () => absent(), publish, wait: vi.fn().mockResolvedValue(undefined), log: vi.fn(),
  });
  expect(publish.mock.calls.every(([, , args]) => args.at(-1) === 'next')).toBe(true);
});
