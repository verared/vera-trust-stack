// Apache-2.0. Tests del sidecar temporal opt-in de @verared/cloud-images/temporal.
import { describe, expect, it } from 'vitest';
import { signCloudImage, type CloudImagePayload } from '../../index';
import { attachImageTemporalSidecar, verifyImageTemporal } from '../index';
import { makeTemporalFixture, utf8, sha256Hash, type TemporalFixture } from '../../../../../tests/helpers/temporal-issuer';

async function siteKey() {
  const kp = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']);
  const jwk = await crypto.subtle.exportKey('jwk', kp.privateKey);
  return { keyId: 'did:apw:temporal.test#key-1', privateKeyJwk: jwk };
}

function imagePayload(): CloudImagePayload {
  return {
    v: 1, imageId: 'img-001', contentHash: 'sha256:' + 'ab'.repeat(32), contentType: 'image/png',
    byteLength: 128, declaredOrigin: 'human', siteId: 'default', siteDid: 'did:apw:temporal.test',
    signedAt: '2026-05-23T07:09:53.000Z', keyAlgorithm: 'ed25519', trust: null,
  };
}

async function imageFixture(): Promise<{ jws: string; imageSidecar: unknown; fx: TemporalFixture }> {
  const key = await siteKey();
  const jws = await signCloudImage(imagePayload() as unknown as Record<string, unknown>, key, 'apw-image+jws' as never) as unknown as string;
  const imageSidecar = { payload: imagePayload(), jws };
  const fx = await makeTemporalFixture(utf8(jws));
  return { jws, imageSidecar, fx };
}

describe('cloud-images temporal — sidecar sobre el JWS', () => {
  it('attach liga el sidecar temporal a los bytes ASCII exactos del JWS (subject = siteDid)', async () => {
    const { jws, imageSidecar, fx } = await imageFixture();
    const sc = await attachImageTemporalSidecar({
      imageSidecar, gstReceipt: fx.receipt, policyRequire: 'anchored', issuedAt: '2026-05-23T07:09:53Z',
    });
    expect(sc.subject).toBe('did:apw:temporal.test');
    expect(sc.artifactHash).toBe(await sha256Hash(utf8(jws)));
    expect(sc.bindingProfile).toBe('gst-v2-jcs-sha256/1');
    expect(sc.witnessProfile).toBe('gusroughtime-001');
  });

  it('JWS válido + ancla válida + contentHash match → anchored y bytesVerified=true', async () => {
    const { jws, imageSidecar, fx } = await imageFixture();
    const sc = await attachImageTemporalSidecar({ imageSidecar, gstReceipt: fx.receipt, policyRequire: 'anchored', issuedAt: '2026-05-23T07:09:53Z' });
    const r = await verifyImageTemporal({
      jws, temporalSidecar: sc, gstReceipt: fx.receipt, anchorProof: fx.anchorProof,
      trustedRoots: fx.roots, tcjTable: fx.table, policy: fx.policy, evaluationTimeUtc: fx.evaluationTimeUtc,
      contentHashStatus: 'match',
    });
    expect(r.temporal.verdict).toBe('anchored');
    expect(r.temporal.accepted).toBe(true);
    expect(r.bytesVerified).toBe(true);
  });

  it('contentHash.status="not_checked" NUNCA afirma verificación de bytes', async () => {
    const { jws, imageSidecar, fx } = await imageFixture();
    const sc = await attachImageTemporalSidecar({ imageSidecar, gstReceipt: fx.receipt, policyRequire: 'sealed', issuedAt: '2026-05-23T07:09:53Z' });
    const r = await verifyImageTemporal({
      jws, temporalSidecar: sc, gstReceipt: fx.receipt, anchorProof: null,
      trustedRoots: fx.roots, tcjTable: fx.table, policy: { ...fx.policy, require: 'sealed' }, evaluationTimeUtc: fx.evaluationTimeUtc,
      contentHashStatus: 'not_checked',
    });
    expect(r.temporal.verdict).toBe('sealed');
    expect(r.bytesVerified).toBe(false);
  });

  it('ancla de otro JWS (artefacto distinto) → EVENT_HASH_MISMATCH fail-closed', async () => {
    const { imageSidecar, fx } = await imageFixture();
    const sc = await attachImageTemporalSidecar({ imageSidecar, gstReceipt: fx.receipt, policyRequire: 'anchored', issuedAt: '2026-05-23T07:09:53Z' });
    const otroJws = await signCloudImage({ ...imagePayload(), imageId: 'img-002' } as unknown as Record<string, unknown>, await siteKey(), 'apw-image+jws' as never) as unknown as string;
    const r = await verifyImageTemporal({
      jws: otroJws, temporalSidecar: sc, gstReceipt: fx.receipt, anchorProof: fx.anchorProof,
      trustedRoots: fx.roots, tcjTable: fx.table, policy: fx.policy, evaluationTimeUtc: fx.evaluationTimeUtc,
    });
    expect(r.temporal.code).toBe('EVENT_HASH_MISMATCH');
    expect(r.temporal.accepted).toBe(false);
  });

  it('require:"anchored" sin ancla → ANCHOR_REQUIRED, accepted:false', async () => {
    const { jws, imageSidecar, fx } = await imageFixture();
    const sc = await attachImageTemporalSidecar({ imageSidecar, gstReceipt: fx.receipt, policyRequire: 'anchored', issuedAt: '2026-05-23T07:09:53Z' });
    const r = await verifyImageTemporal({
      jws, temporalSidecar: sc, gstReceipt: fx.receipt, anchorProof: null,
      trustedRoots: fx.roots, tcjTable: fx.table, policy: fx.policy, evaluationTimeUtc: fx.evaluationTimeUtc,
    });
    expect(r.temporal.code).toBe('ANCHOR_REQUIRED');
    expect(r.temporal.accepted).toBe(false);
  });
});
