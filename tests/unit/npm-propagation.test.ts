import { afterEach, expect, it, vi } from 'vitest';
import { installWithPropagationRetries, publishAndWait, publishPackage, waitForAllPublished, waitUntilPublished } from '../../scripts/npm-propagation.mjs';

afterEach(() => vi.useRealTimers());

const name = '@verared/net';
const version = '0.1.0-rc.1';
const npmFailure = (code: string, message = '') => Object.assign(new Error(message || code), {
  stderr: `npm error code ${code}\nnpm error ${message}\n`,
});

function clock() {
  let elapsed = 0;
  return { now: () => elapsed, advance: (ms: number) => { elapsed += ms; }, pause: vi.fn(async (ms: number) => { elapsed += ms; }) };
}

it('waits for the exact version, retrying missing or stale metadata every ten seconds', async () => {
  const timer = clock();
  const npm = vi.fn().mockRejectedValueOnce(npmFailure('E404'))
    .mockResolvedValueOnce({ stdout: '0.1.0-alpha.2\n' })
    .mockResolvedValueOnce({ stdout: `${version}\n` });
  await waitUntilPublished(name, version, { npm, ...timer });
  expect(npm).toHaveBeenCalledTimes(3);
  expect(npm.mock.calls[0][0].slice(0, 5)).toEqual(['view', `${name}@${version}`, 'version', '--registry', 'https://registry.npmjs.org']);
  expect(timer.pause.mock.calls).toEqual([[10_000], [10_000]]);
});

it('times out after 300 seconds if staging never becomes visible', async () => {
  const timer = clock();
  const npm = vi.fn().mockRejectedValue(npmFailure('E404'));
  await expect(waitUntilPublished(name, version, { npm, ...timer })).rejects.toThrow(`${name}@${version} still not visible on https://registry.npmjs.org after 300 seconds`);
  expect(timer.now()).toBe(300_000);
  expect(npm.mock.lastCall?.[1].timeout).toBe(10_000);
});

it('publishes without waiting for registry visibility', async () => {
  const npm = vi.fn().mockResolvedValue({ stdout: '', stderr: '' });
  const wait = vi.fn();
  await publishPackage(name, version, ['publish'], { npm, wait, log: vi.fn() });
  expect(npm).toHaveBeenCalledTimes(1);
  expect(npm).toHaveBeenCalledWith(['publish'], { timeout: 300_000, killSignal: 'SIGKILL' });
  expect(wait).not.toHaveBeenCalled();
});

it('polls after publish success and recovers only the staged-version E409', async () => {
  const npm = vi.fn().mockResolvedValueOnce({ stdout: '', stderr: '' })
    .mockRejectedValueOnce(npmFailure('E409', 'Cannot publish over previously staged version'))
    .mockRejectedValueOnce(npmFailure('E409', 'Another conflict'));
  const wait = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('visibility timeout'));
  const options = { npm, wait, log: vi.fn() };
  await publishAndWait(name, version, ['publish'], options);
  await expect(publishAndWait(name, version, ['publish'], options)).rejects.toThrow('visibility timeout');
  await expect(publishAndWait(name, version, ['publish'], options)).rejects.toThrow('Another conflict');
  expect(wait.mock.calls).toEqual([[name, version], [name, version]]);
});

it('retries E404 and ETARGET installs up to three times, without retrying other failures', async () => {
  const transient = npmFailure('ETARGET');
  const npm = vi.fn().mockRejectedValueOnce(npmFailure('E404')).mockRejectedValueOnce(transient).mockResolvedValueOnce({ stdout: 'ok' });
  const options = { npm, pause: vi.fn(), warn: vi.fn() };
  await expect(installWithPropagationRetries(['install'], {}, options)).resolves.toEqual({ stdout: 'ok' });
  expect(npm).toHaveBeenCalledTimes(3);
  expect(options.pause.mock.calls).toEqual([[10_000], [10_000]]);

  npm.mockReset().mockRejectedValue(transient);
  await expect(installWithPropagationRetries(['install'], {}, options)).rejects.toBe(transient);
  expect(npm).toHaveBeenCalledTimes(4);

  const unexpected = npmFailure('E401');
  npm.mockReset().mockRejectedValue(unexpected);
  await expect(installWithPropagationRetries(['install'], {}, options)).rejects.toBe(unexpected);
  expect(npm).toHaveBeenCalledTimes(1);
});

it.each(['E401', 'E403', 'E409', 'ELIFECYCLE'])('rejects a failed publish, including staged E409, without checking visibility (%s)', async (code) => {
  const failure = npmFailure(code, 'Cannot publish over previously staged version');
  const npm = vi.fn().mockRejectedValue(failure);
  await expect(publishPackage(name, version, ['publish'], { npm })).rejects.toMatchObject({
    message: expect.stringContaining(`${name}@${version}`), cause: failure,
  });
});

it.each([300_000, 300_001])('rejects an exact version returned too late (%i ms)', async (elapsed) => {
  const timer = clock();
  const npm = vi.fn(async () => {
    timer.advance(elapsed);
    return { stdout: `${version}\n` };
  });
  await expect(waitUntilPublished(name, version, { npm, ...timer })).rejects.toThrow('after 300 seconds');
  expect(npm).toHaveBeenCalledTimes(1);
});

it('never treats a divergent version as visible', async () => {
  const timer = clock();
  const npm = vi.fn().mockResolvedValue({ stdout: '0.1.0-alpha.2\n' });
  await expect(waitUntilPublished(name, version, { npm, ...timer })).rejects.toThrow(`${name}@${version} still not visible`);
  expect(timer.now()).toBe(300_000);
  expect(npm).toHaveBeenCalledTimes(30);
});

it('caps the last subprocess timeout to the remaining propagation window', async () => {
  const timer = clock();
  const npm = vi.fn(async () => {
    timer.advance(npm.mock.calls.length === 1 ? 295_000 : 5_000);
    throw npmFailure('E404');
  });
  await expect(waitUntilPublished(name, version, { npm, ...timer })).rejects.toThrow('after 300 seconds');
  expect(npm.mock.calls.map((call) => call[1].timeout)).toEqual([10_000, 5_000]);
  expect(timer.pause).not.toHaveBeenCalled();
});

it('fails with the exact package on a permanent registry error', async () => {
  const failure = npmFailure('E401');
  const npm = vi.fn().mockRejectedValue(failure);
  await expect(waitUntilPublished(name, version, { npm, ...clock() })).rejects.toMatchObject({
    message: expect.stringContaining(`${name}@${version}`), cause: failure,
  });
  expect(npm).toHaveBeenCalledTimes(1);
});

it('bounds a hung registry subprocess rather than trusting its timeout option alone', async () => {
  vi.useFakeTimers();
  const npm = vi.fn(() => new Promise(() => {}));
  const pending = waitUntilPublished(name, version, { npm, now: () => Date.now() });
  const rejected = expect(pending).rejects.toThrow('after 300 seconds');
  await vi.advanceTimersByTimeAsync(300_000);
  await rejected;
  expect(npm).toHaveBeenCalledTimes(30);
  expect(vi.getTimerCount()).toBe(0);
});

it('applies one 300-second deadline to all final waits and cancels them on timeout', async () => {
  vi.useFakeTimers();
  const plan = [{ name, version }, { name: '@verared/apw', version }];
  const wait = vi.fn(() => new Promise(() => {}));
  const pending = waitForAllPublished(plan, { wait, now: () => Date.now() });
  const rejected = expect(pending).rejects.toThrow(`Propagation timeout after 300 seconds on https://registry.npmjs.org: ${name}@${version}, @verared/apw@${version}`);
  await vi.advanceTimersByTimeAsync(299_999);
  expect(wait).toHaveBeenCalledTimes(2);
  expect(wait.mock.calls[0][2].signal.aborted).toBe(false);
  await vi.advanceTimersByTimeAsync(1);
  await rejected;
  expect(wait.mock.calls.every((call) => call[2].signal.aborted)).toBe(true);
  expect(vi.getTimerCount()).toBe(0);
});

it('cancels sibling registry operations immediately on a partial batch failure', async () => {
  const plan = [{ name, version }, { name: '@verared/apw', version }];
  const wait = vi.fn((pkg, ver, { signal }) => pkg === name
    ? Promise.reject(new Error('registry denied'))
    : new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true })));
  await expect(waitForAllPublished(plan, { wait })).rejects.toThrow(`${name}@${version}: registry denied`);
  expect(wait.mock.calls.every((call) => call[2].signal.aborted)).toBe(true);
});
