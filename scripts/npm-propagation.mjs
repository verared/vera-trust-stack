import { execFile } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';
import { registry } from './npm-release-plan.mjs';

const exec = promisify(execFile);
const pollInterval = 10_000;
export const propagationTimeout = 300_000;

export function runNpm(args, options) {
  return exec('npm', args, { maxBuffer: 4 * 1024 * 1024, ...options });
}

function npmErrorCode(error) {
  return /^(?:npm (?:error|ERR!) )?code\s+([A-Z0-9_]+)\s*$/mi.exec(error.stderr ?? '')?.[1]?.toUpperCase();
}

function isMissingVersion(error) {
  return ['E404', 'ETARGET'].includes(npmErrorCode(error));
}

function bounded(operation, timeout, failure, signal) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (callback, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      callback(value);
    };
    const timer = setTimeout(() => finish(reject, failure()), timeout);
    const abort = () => finish(reject, signal.reason);
    signal?.addEventListener('abort', abort, { once: true });
    Promise.resolve(operation).then((value) => finish(resolve, value), (error) => finish(reject, error));
    if (signal?.aborted) abort();
  });
}

export async function waitUntilPublished(pkgName, version, {
  npm = runNpm, now = () => performance.now(), pause = sleep, signal,
} = {}) {
  const spec = `${pkgName}@${version}`;
  const deadline = now() + propagationTimeout;
  while (now() < deadline) {
    signal?.throwIfAborted();
    const started = now();
    const timeout = Math.min(pollInterval, Math.ceil(deadline - started));
    try {
      const { stdout } = await bounded(
        npm([
          'view', spec, 'version', '--registry', registry, '--prefer-online', '--fetch-retries=0',
        ], { timeout, killSignal: 'SIGKILL', signal }),
        timeout, () => Object.assign(new Error(`Registry request timed out: ${spec}`), { killed: true }), signal,
      );
      signal?.throwIfAborted();
      // A correct response received at/after the deadline is not a success.
      if (now() < deadline && stdout.trim() === version) return;
    } catch (error) {
      signal?.throwIfAborted();
      const transient = ['E408', 'E429', 'E500', 'E502', 'E503', 'E504', 'ECONNRESET', 'ETIMEDOUT', 'EAI_AGAIN'];
      if (!isMissingVersion(error) && !error.killed && !transient.includes(npmErrorCode(error))) {
        throw new Error(`Cannot verify ${spec} on ${registry}: ${error.message}`, { cause: error });
      }
    }
    const delay = Math.min(started + pollInterval, deadline) - now();
    if (delay > 0) {
      if (signal) await pause(delay, undefined, { signal });
      else await pause(delay);
    }
  }
  throw new Error(`${spec} still not visible on ${registry} after 300 seconds`);
}

export async function publishPackage(pkgName, version, args, {
  npm = runNpm,
} = {}) {
  try {
    const { stdout, stderr } = await npm(args, { timeout: propagationTimeout, killSignal: 'SIGKILL' });
    if (stdout) process.stdout.write(stdout);
    if (stderr) process.stderr.write(stderr);
  } catch (error) {
    throw new Error(`Failed to publish ${pkgName}@${version}: ${error.message}`, { cause: error });
  }
}

export async function publishAndWait(pkgName, version, args, options = {}) {
  try {
    await publishPackage(pkgName, version, args, options);
  } catch (error) {
    // Preserve the legacy staged-version recovery only for publishAndWait.
    const failure = error.cause ?? error;
    if (npmErrorCode(failure) !== 'E409' || !/Cannot publish over previously staged version/i.test(failure.stderr ?? '')) throw error;
    (options.log ?? console.log)(`[staged] ${pkgName}@${version}: waiting for npm to promote the staged version`);
  }
  await (options.wait ?? waitUntilPublished)(pkgName, version);
  (options.log ?? console.log)(`[visible] ${pkgName}@${version}`);
}

export async function waitForAllPublished(plan, {
  wait = waitUntilPublished, now = () => performance.now(),
} = {}) {
  const deadline = now() + propagationTimeout;
  const pending = new Set(plan.map(({ name, version }) => `${name}@${version}`));
  const workers = new AbortController();
  const timeoutError = () => new Error(`Propagation timeout after 300 seconds on ${registry}: ${[...pending].join(', ') || 'batch deadline exceeded'}`);
  try {
    await bounded(
      Promise.all(plan.map(async ({ name, version }) => {
        try {
          await wait(name, version, { signal: workers.signal });
          if (now() >= deadline) throw timeoutError();
          pending.delete(`${name}@${version}`);
        } catch (error) {
          throw new Error(`Propagation failed for ${name}@${version}: ${error.message}`, { cause: error });
        }
      })), Math.max(0, deadline - now()), timeoutError,
    );
  } finally {
    workers.abort();
  }
}

export async function installWithPropagationRetries(args, options, {
  npm = runNpm, pause = sleep, warn = console.warn,
} = {}) {
  const maxRetries = 3;
  for (let attempt = 0; ; attempt++) {
    try {
      return await npm(args, options);
    } catch (error) {
      if (attempt === maxRetries || !isMissingVersion(error)) throw error;
      warn(`[smoke-npm] ${npmErrorCode(error)} from registry; retrying install (${attempt + 1}/${maxRetries})`);
      await pause(pollInterval);
    }
  }
}
