// Apache-2.0.
import { describe, expect, it } from 'vitest';
import { diagnoseLocalTrustTemporal, type LocalTrustTemporalEvidence } from '../index';
import { attachApwTemporalSidecar } from '@verared/apw/temporal';
import { verifyHandoff } from '../../verification';
import { ResourceBudget } from '../../budget';
import { loadCase, scriptedClock } from '../../../../../tests/fixtures/ltp-v03';
import { makeTemporalFixture, utf8 } from '../../../../../tests/helpers/temporal-issuer';

function evaluation(expired = false) {
  const bank = loadCase('AB-STATIC-01');
  const handoff = bank.handoff();
  if (expired) handoff.root.validUntil = 0;
  const local = verifyHandoff({ handoff, policy: bank.policy(),
    budget: new ResourceBudget(bank.limits(), () => 0),
    states: { initial: bank.initialState(), slices: bank.slices() },
    now: scriptedClock([300, 800, 1300, 1800, 2000]), wallAt: bank.verificationWall });
  return { local, handoff };
}
async function evidence(handoff: ReturnType<typeof evaluation>['handoff'], require: 'sealed' | 'anchored', withAnchor: boolean): Promise<LocalTrustTemporalEvidence> {
  const fx = await makeTemporalFixture(handoff.packageBytes, { require, withAnchor });
  const temporalSidecar = await attachApwTemporalSidecar({ subject: handoff.subject,
    artifactBytes: handoff.packageBytes, gstReceipt: fx.receipt, policyRequire: require, issuedAt: fx.sidecar.issuedAt });
  return { temporalSidecar, gstReceipt: fx.receipt, anchorProof: fx.anchorProof,
    trustedRoots: fx.roots, tcjTable: fx.table, policy: fx.policy, evaluationTimeUtc: fx.evaluationTimeUtc };
}
describe('local-trust portable temporal composition', () => {
  it('without sidecar preserves the literal v0.1 verified result and reference', async () => {
    const input = evaluation();
    expect(input.local.ok).toBe(true);
    const before = structuredClone(input);
    const result = await diagnoseLocalTrustTemporal(input);
    expect(result).toEqual({ local: before.local, temporal: null });
    expect(result.local).toBe(input.local);
    expect(input).toEqual(before);
  });
  it.each([['anchored', true], ['sealed', false]] as const)('%s is a separate diagnostic and never grants access', async (require, withAnchor) => {
    const input = evaluation();
    const before = structuredClone(input);
    const temporal = await evidence(input.handoff, require, withAnchor);
    const result = await diagnoseLocalTrustTemporal({ ...input, temporal });
    expect(result.temporal).toMatchObject({ verdict: require, accepted: true, overall_trusted: withAnchor, clock_state: withAnchor ? 'VERIFIED' : 'UNKNOWN' });
    expect(result.local).toBe(input.local);
    expect(result.local.result).toMatchObject({ resourceGrant: false, reputationAdmitted: false, implementationAuthorized: false });
    expect(input).toEqual(before);
  });
  it('invalid anchor under sealed rejects only the diagnostic, leaving v0.1 untouched', async () => {
    const input = evaluation();
    const temporal = await evidence(input.handoff, 'sealed', true);
    temporal.anchorProof = utf8('{}');
    const result = await diagnoseLocalTrustTemporal({ ...input, temporal });
    expect(result.temporal).toMatchObject({ accepted: false, overall_trusted: false });
    expect(result.local).toBe(input.local);
    expect(result.local.ok).toBe(true);
  });
  it('valid temporal anchor cannot repair expired DNS/ProofPackage freshness or failed v0.1 identity', async () => {
    const input = evaluation(true);
    expect(input.local.ok).toBe(false);
    const before = structuredClone(input);
    const temporal = await evidence(input.handoff, 'anchored', true);
    const result = await diagnoseLocalTrustTemporal({ ...input, temporal });
    expect(result.temporal?.verdict).toBe('anchored');
    expect(result.local).toEqual(before.local);
    expect(result.local.result).toMatchObject({ proofAccepted: false, resourceGrant: false, reputationAdmitted: false, implementationAuthorized: false });
    expect(input).toEqual(before);
  });
  it('requires exact handoff bytes and does not silently downgrade missing anchors', async () => {
    const input = evaluation();
    const temporal = await evidence(input.handoff, 'anchored', false);
    expect((await diagnoseLocalTrustTemporal({ ...input, temporal })).temporal)
      .toMatchObject({ accepted: false, code: 'ANCHOR_REQUIRED' });
    const handoff = { ...input.handoff, packageBytes: utf8('{}') };
    expect((await diagnoseLocalTrustTemporal({ ...input, handoff, temporal })).temporal)
      .toMatchObject({ accepted: false, code: 'NONCE_MISMATCH' });
  });
});
