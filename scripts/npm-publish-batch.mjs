// Apache-2.0. Sequential publication followed by one bounded propagation window.
import { join } from 'node:path';
import { registry } from './npm-release-plan.mjs';
import { publishPackage, waitForAllPublished, waitUntilPublished } from './npm-propagation.mjs';

export async function publishBatch(plan, dir, {
  fetch = globalThis.fetch, publish = publishPackage, wait = waitUntilPublished,
  log = console.log,
} = {}) {
  for (const { name, version, filename } of plan) {
    const spec = `${name}@${version}`;
    let response;
    try {
      response = await fetch(`${registry}/${encodeURIComponent(name)}/${encodeURIComponent(version)}`, {
        redirect: 'error', signal: AbortSignal.timeout(20_000), headers: { 'Cache-Control': 'no-cache' },
      });
      if (response.ok) {
        const existing = await response.json();
        if (existing.name !== name || existing.version !== version) throw new Error('Unexpected registry metadata');
        log(`[skip] ${spec} already exists`);
        continue;
      }
      if (response.status !== 404) throw new Error(`registry returned ${response.status}`);
    } catch (error) {
      throw new Error(`Cannot check ${spec}: ${error.message}`, { cause: error });
    }
    try {
      await publish(name, version, [
        'publish', join(dir, filename), '--registry', registry, '--access', 'public',
        '--provenance', '--tag', version.includes('-') ? 'next' : 'latest',
      ]);
    } catch (error) {
      throw new Error(`Batch publication failed for ${spec}: ${error.message}`, { cause: error });
    }
  }
  await waitForAllPublished(plan, { wait });
  for (const { name, version } of plan) log(`[visible] ${name}@${version}`);
}
