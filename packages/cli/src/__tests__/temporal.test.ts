// Apache-2.0. Tests del subcomando `verared temporal <bundle.json>` (offline, fail-closed).
import { describe, expect, it } from 'vitest';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runCli, type CliIO } from '../index';
import { makeTemporalFixture, toCliBundle, utf8 } from '../../../../tests/helpers/temporal-issuer';

function io(): CliIO & { lines: string[]; errors: string[] } {
  const lines: string[] = [];
  const errors: string[] = [];
  return { lines, errors, out: (l) => lines.push(l), error: (l) => errors.push(l) };
}

async function writeBundle(obj: unknown): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), 'verared-temporal-cli-'));
  const file = join(dir, 'bundle.json');
  writeFileSync(file, JSON.stringify(obj));
  return file;
}

describe('verared temporal', () => {
  it('bundle anchored válido → exit 0', async () => {
    const fx = await makeTemporalFixture(utf8('cli-anchored'));
    const file = await writeBundle(toCliBundle(fx));
    try {
      const out = io();
      const code = await runCli(['temporal', file], out);
      expect(code).toBe(0);
      expect(out.lines.join(' ')).toContain('anchored');
    } finally { rmSync(join(file, '..'), { recursive: true, force: true }); }
  });

  it('require:"anchored" sin ancla (ANCHOR_REQUIRED) → exit 1', async () => {
    const fx = await makeTemporalFixture(utf8('cli-sin-ancla'), { withAnchor: false });
    const bundle = { ...toCliBundle(fx), anchorProofHex: null };
    const file = await writeBundle(bundle);
    try {
      const code = await runCli(['temporal', file], io());
      expect(code).toBe(1);
    } finally { rmSync(join(file, '..'), { recursive: true, force: true }); }
  });

  it('ancla inválida → exit 1 (nunca se ignora)', async () => {
    const fx = await makeTemporalFixture(utf8('cli-ancla-mala'));
    const mala = new Uint8Array(fx.anchorProof!);
    mala[mala.length - 1] ^= 0xff;
    const bundle = { ...toCliBundle(fx), anchorProofHex: Array.from(mala, (b) => b.toString(16).padStart(2, '0')).join('') };
    const file = await writeBundle(bundle);
    try {
      const code = await runCli(['temporal', file], io());
      expect(code).toBe(1);
    } finally { rmSync(join(file, '..'), { recursive: true, force: true }); }
  });

  it('bundle corrupto / uso inválido → exit 2', async () => {
    const file = await writeBundle({ nope: true });
    try {
      const code = await runCli(['temporal', file], io());
      expect(code).toBe(2);
    } finally { rmSync(join(file, '..'), { recursive: true, force: true }); }
    expect(await runCli(['temporal'], io())).toBe(2);
  });
});
