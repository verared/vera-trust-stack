// Apache-2.0. Tests del adaptador temporal opt-in v0.2 (@verared/trust-layer/temporal).
import { describe, expect, it } from 'vitest';
import {
  BINDING_PROFILE,
  WITNESS_PROFILE,
  buildTemporalSidecar,
  sealLedgerSnapshot,
  snapshotArtifactBytes,
  verifyArtifactTemporal,
  verifyLedgerSnapshotTemporal,
} from '../index';
import { makeTemporalFixture, utf8, hex, sha256Hash, type TemporalFixture } from '../../../../../tests/helpers/temporal-issuer';
import type { UsageLogPeriod } from '../../ledger/log-schema';

const sampleLog = (): UsageLogPeriod => ({
  period: '2026-05',
  generatedAt: '2026-05-23T07:09:53.000Z',
  agents: [{ operatorKeyId: 'k1', requestsTotal: 3, requestsCharged: 1, requestsFreeTier: 2, revenueUsd: 0.01, policyViolationsDetected: 0, firstSeen: '2026-05-23T07:00:00.000Z', lastSeen: '2026-05-23T07:09:53.000Z' }],
});

async function verify(fx: TemporalFixture, over: Partial<Parameters<typeof verifyArtifactTemporal>[0]> = {}) {
  return verifyArtifactTemporal({
    sidecar: fx.sidecar,
    artifactBytes: fx.artifactBytes,
    gstReceipt: fx.receipt,
    anchorProof: fx.anchorProof,
    trustedRoots: fx.roots,
    tcjTable: fx.table,
    policy: fx.policy,
    evaluationTimeUtc: fx.evaluationTimeUtc,
    ...over,
  });
}

describe('temporal adapter v0.2 — perfiles fijados', () => {
  it('fija bindingProfile y witnessProfile exactos', () => {
    expect(BINDING_PROFILE).toBe('gst-v2-jcs-sha256/1');
    expect(WITNESS_PROFILE).toBe('gusroughtime-001');
  });

  it('buildTemporalSidecar liga artifactHash y anchorNonce al artefacto y al recibo', async () => {
    const artifact = utf8('artefacto-de-prueba');
    const fx = await makeTemporalFixture(artifact);
    const sc = await buildTemporalSidecar({
      subject: 'did:apw:temporal.test', artifactBytes: artifact, gstReceipt: fx.receipt, policyRequire: 'anchored', issuedAt: '2026-05-23T07:09:53Z',
    });
    expect(sc.typ).toBe('ltp-temporal-sidecar');
    expect(sc.version).toBe('0.2');
    expect(sc.bindingProfile).toBe(BINDING_PROFILE);
    expect(sc.witnessProfile).toBe(WITNESS_PROFILE);
    expect(sc.artifactHash).toBe(await sha256Hash(artifact));
    expect(sc.anchorNonce).toBe(Buffer.from(fx.nonce).toString('base64url'));
  });
});

describe('temporal adapter v0.2 — verificación fail-closed', () => {
  it('anchored válido: accepted, overall_trusted true, clock VERIFIED, source witness-window', async () => {
    const fx = await makeTemporalFixture(utf8('snapshot-o-jws'));
    const r = await verify(fx);
    expect(r.verdict).toBe('anchored');
    expect(r.accepted).toBe(true);
    expect(r.overall_trusted).toBe(true);
    expect(r.clock_state).toBe('VERIFIED');
    expect((r as { source?: string }).source).toBe('witness-window');
  });

  it('sealed bajo require:"sealed" sin ancla: accepted pero overall_trusted false y clock UNKNOWN', async () => {
    const fx = await makeTemporalFixture(utf8('solo-sealed'), { require: 'sealed', withAnchor: false });
    const r = await verify(fx, { anchorProof: null });
    expect(r.verdict).toBe('sealed');
    expect(r.accepted).toBe(true);
    expect(r.overall_trusted).toBe(false);
    expect(r.clock_state).toBe('UNKNOWN');
  });

  it('require:"anchored" sin ancla → ANCHOR_REQUIRED, accepted:false (sin degradación silenciosa)', async () => {
    const fx = await makeTemporalFixture(utf8('requiere-ancla'), { require: 'anchored', withAnchor: false });
    const r = await verify(fx, { anchorProof: null });
    expect(r.code).toBe('ANCHOR_REQUIRED');
    expect(r.accepted).toBe(false);
    expect(r.overall_trusted).toBe(false);
    expect(r.verdict).toBe('sealed');
  });

  it('artefacto alterado → EVENT_HASH_MISMATCH, accepted:false', async () => {
    const fx = await makeTemporalFixture(utf8('original'));
    const r = await verify(fx, { artifactBytes: utf8('alterado') });
    expect(r.code).toBe('EVENT_HASH_MISMATCH');
    expect(r.accepted).toBe(false);
    expect(r.overall_trusted).toBe(false);
  });

  it('sidecar con anchorNonce de otro recibo → NONCE_MISMATCH', async () => {
    const fx = await makeTemporalFixture(utf8('nonce-bien'));
    const otro = await makeTemporalFixture(utf8('otro-artefacto'));
    const sidecar = { ...fx.sidecar, anchorNonce: otro.sidecar.anchorNonce };
    const r = await verify(fx, { sidecar });
    expect(r.code).toBe('NONCE_MISMATCH');
    expect(r.accepted).toBe(false);
  });

  it('ancla inválida NUNCA si ignora, ni siquiera con require:"sealed"', async () => {
    const fx = await makeTemporalFixture(utf8('ancla-mala'), { require: 'sealed' });
    const mala = new Uint8Array(fx.anchorProof!);
    mala[mala.length - 1] ^= 0xff;
    const r = await verify(fx, { anchorProof: mala });
    expect(r.accepted).toBe(false);
    expect(r.overall_trusted).toBe(false);
    expect(['INVALID_ANCHOR', 'NONCE_MISMATCH', 'WITNESS_NOT_TRUSTED']).toContain(r.code);
  });

  it('bindingProfile incorrecto en el sidecar → BINDING_PROFILE_UNSUPPORTED fail-closed', async () => {
    const fx = await makeTemporalFixture(utf8('binding-malo'));
    const sidecar = { ...fx.sidecar, bindingProfile: 'gst-v2-jcs-sha256/2' };
    const r = await verify(fx, { sidecar });
    expect(r.code).toBe('BINDING_PROFILE_UNSUPPORTED');
    expect(r.verdict).toBe('unverified');
    expect(r.accepted).toBe(false);
  });
});

describe('temporal adapter v0.2 — snapshots finalizados del ledger', () => {
  it('sella y verifica un snapshot finalizado → anchored', async () => {
    const log = sampleLog();
    const artifact = snapshotArtifactBytes(log.period, log);
    const fx = await makeTemporalFixture(artifact);
    const sidecar = await sealLedgerSnapshot({
      siteDid: 'did:apw:temporal.test', log, gstReceipt: fx.receipt, policyRequire: 'anchored', issuedAt: '2026-05-23T07:09:53Z',
    });
    const r = await verifyLedgerSnapshotTemporal({
      sidecar, log, gstReceipt: fx.receipt, anchorProof: fx.anchorProof,
      trustedRoots: fx.roots, tcjTable: fx.table, policy: fx.policy, evaluationTimeUtc: fx.evaluationTimeUtc,
    });
    expect(r.verdict).toBe('anchored');
    expect(r.accepted).toBe(true);
    expect(r.overall_trusted).toBe(true);
    expect(sidecar.artifactHash).toBe(await sha256Hash(artifact));
  });

  it('snapshot alterado tras el sellado → EVENT_HASH_MISMATCH', async () => {
    const log = sampleLog();
    const fx = await makeTemporalFixture(snapshotArtifactBytes(log.period, log));
    const sidecar = await sealLedgerSnapshot({ siteDid: 'did:apw:temporal.test', log, gstReceipt: fx.receipt, policyRequire: 'anchored', issuedAt: '2026-05-23T07:09:53Z' });
    const alterado: UsageLogPeriod = { ...log, agents: [{ ...log.agents[0], requestsTotal: 999 }] };
    const r = await verifyLedgerSnapshotTemporal({
      sidecar, log: alterado, gstReceipt: fx.receipt, anchorProof: fx.anchorProof,
      trustedRoots: fx.roots, tcjTable: fx.table, policy: fx.policy, evaluationTimeUtc: fx.evaluationTimeUtc,
    });
    expect(r.code).toBe('EVENT_HASH_MISMATCH');
    expect(r.accepted).toBe(false);
  });

  it('snapshot sellado (sealed) no satisface require:"anchored"', async () => {
    const log = sampleLog();
    const fx = await makeTemporalFixture(snapshotArtifactBytes(log.period, log), { require: 'sealed', withAnchor: false });
    const sidecar = await sealLedgerSnapshot({ siteDid: 'did:apw:temporal.test', log, gstReceipt: fx.receipt, policyRequire: 'sealed', issuedAt: '2026-05-23T07:09:53Z' });
    const r = await verifyLedgerSnapshotTemporal({
      sidecar, log, gstReceipt: fx.receipt, anchorProof: null,
      trustedRoots: fx.roots, tcjTable: fx.table,
      policy: { ...fx.policy, require: 'anchored' }, evaluationTimeUtc: fx.evaluationTimeUtc,
    });
    expect(r.code).toBe('ANCHOR_REQUIRED');
    expect(r.accepted).toBe(false);
  });
});
