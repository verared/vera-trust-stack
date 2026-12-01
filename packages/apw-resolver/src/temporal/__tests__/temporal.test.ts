// Apache-2.0.
import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import net from 'node:net';
import dns from 'node:dns/promises';
import https from 'node:https';
import { apwProofArtifactBytes, attachApwTemporalSidecar, verifyApwTemporal } from '../index';
import { makeTemporalFixture, TEST_SITE_DID, utf8, type TemporalFixture } from '../../../../../tests/helpers/temporal-issuer';
import { loadCase } from '../../../../../tests/fixtures/ltp-v03';
import { sha256B64Url, verifyChain } from '../../did-apw/history-log';

function input(fx: TemporalFixture) {
  return { subject: TEST_SITE_DID, artifactBytes: fx.artifactBytes, temporalSidecar: fx.sidecar,
    gstReceipt: fx.receipt, anchorProof: fx.anchorProof, trustedRoots: fx.roots,
    tcjTable: fx.table, policy: fx.policy, evaluationTimeUtc: fx.evaluationTimeUtc };
}
afterEach(() => vi.restoreAllMocks());
describe('APW external temporal diagnostics', () => {
  it('anchors canonical ProofPackage bytes without mutating JWS, DNS anchoredSeq, expiry, TTL or key windows; zero offline I/O', async () => {
    const handoff = loadCase('AB-STATIC-01').handoff();
    const pkg = JSON.parse(new TextDecoder().decode(handoff.packageBytes));
    const before = structuredClone(pkg);
    const entries = pkg.histories[0].entries;
    const keys = pkg.histories[0].keys.map((key: { fingerprint: string; keyId: string; publicKeyJwk: JsonWebKey; validFrom: string; validTo: string | null }) => ({ ...key, kid: key.fingerprint }));
    const options = { anchorHead: await sha256B64Url(entries[0].jws), expectedDid: pkg.subject };
    const dnsChain = Object.freeze(await verifyChain(entries, keys, options));
    expect(dnsChain).toMatchObject({ valid: true, anchoredSeq: 1 });
    const root = structuredClone(handoff.root);
    const bytes = apwProofArtifactBytes(pkg);
    expect(bytes).toEqual(handoff.packageBytes);
    const fx = await makeTemporalFixture(bytes);
    const sidecar = await attachApwTemporalSidecar({ subject: pkg.subject, artifactBytes: bytes,
      gstReceipt: fx.receipt, policyRequire: 'anchored', issuedAt: fx.sidecar.issuedAt,
      expiresAt: '2099-01-01T00:00:00Z' });
    const noIo = () => { throw new Error('offline I/O forbidden'); };
    const calls = [vi.spyOn(globalThis, 'fetch').mockImplementation(noIo),
      vi.spyOn(fs, 'readFileSync').mockImplementation(noIo),
      vi.spyOn(net, 'connect').mockImplementation(noIo),
      vi.spyOn(dns, 'lookup').mockImplementation(noIo),
      vi.spyOn(https, 'request').mockImplementation(noIo)];
    const result = await verifyApwTemporal({ ...input(fx), subject: pkg.subject, temporalSidecar: sidecar });
    expect(result).toMatchObject({ verdict: 'anchored', accepted: true, overall_trusted: true, clock_state: 'VERIFIED' });
    for (const call of calls) expect(call).not.toHaveBeenCalled();
    expect(pkg).toEqual(before);
    expect(apwProofArtifactBytes(pkg)).toEqual(bytes);
    expect(handoff.root).toEqual(root);
    expect(await verifyChain(entries, keys, options)).toEqual(dnsChain);
    expect(pkg.histories[0].entries).toEqual(before.histories[0].entries);
    expect(pkg.expiresAt).toBe(before.expiresAt);
    expect(pkg.histories[0].keys).toEqual(before.histories[0].keys);
  });
  it('sealed cannot satisfy require anchored and sidecar metadata cannot downgrade policy', async () => {
    const fx = await makeTemporalFixture(utf8('a.b.c'), { require: 'sealed', withAnchor: false });
    expect(await verifyApwTemporal(input(fx))).toMatchObject({ verdict: 'sealed', accepted: true, overall_trusted: false, clock_state: 'UNKNOWN' });
    expect(await verifyApwTemporal({ ...input(fx), policy: { ...fx.policy, require: 'anchored' } }))
      .toMatchObject({ verdict: 'sealed', accepted: false, code: 'ANCHOR_REQUIRED', overall_trusted: false });
  });
  it('never ignores an invalid supplied anchor under sealed policy', async () => {
    const fx = await makeTemporalFixture(utf8('a.b.c'), { require: 'sealed' });
    expect(await verifyApwTemporal({ ...input(fx), anchorProof: utf8('{}') }))
      .toMatchObject({ accepted: false, overall_trusted: false });
  });
  it('altered JWS or canonical package bytes fail NONCE_MISMATCH', async () => {
    const fx = await makeTemporalFixture(utf8('header.payload.signature'));
    expect(await verifyApwTemporal({ ...input(fx), artifactBytes: utf8('header.payload.changed') }))
      .toMatchObject({ code: 'NONCE_MISMATCH', accepted: false, verdict: 'unverified' });
  });
  it('rejects subject substitution, unknown members/profiles and malformed receipts without throwing', async () => {
    const fx = await makeTemporalFixture(utf8('external-jws'));
    for (const temporalSidecar of [null, { ...fx.sidecar, subject: 'did:apw:other.test' },
      { ...fx.sidecar, anchoredSeq: 100 }, { ...fx.sidecar, bindingProfile: 'unknown' },
      { ...fx.sidecar, witnessProfile: 'unknown' }, { ...fx.sidecar, issuedAt: 'invalid' },
      { ...fx.sidecar, anchorNonce: 'A'.repeat(43) }]) {
      expect(await verifyApwTemporal({ ...input(fx), temporalSidecar })).toMatchObject({ verdict: 'unverified', accepted: false, overall_trusted: false });
    }
    expect(await verifyApwTemporal({ ...input(fx), gstReceipt: utf8('invalid') })).toMatchObject({ accepted: false });
  });
});
