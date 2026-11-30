// Standalone, host-neutral example (Node >= 24, no Portaless references):
// verifies one `sealed` and one `anchored` temporal sidecar bundle offline,
// consuming @verared/trust-layer/temporal (adapter) + @verared/gerarion-time
// (crypto core, root export "."). Fail-closed: exits non-zero on any surprise.
//
// Run: npm install && npm start   (fixtures are pre-generated, see README.md)
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';
import { verifyArtifactTemporal } from '@verared/trust-layer/temporal';

const here = dirname(fileURLToPath(import.meta.url));

const hexToBytes = (h) => Uint8Array.from(h.match(/../g).map((x) => parseInt(x, 16)));
const wi = (v) => (v === null ? null : { seconds: BigInt(v.seconds), nanos: v.nanos });

async function verifyBundle(file) {
  const b = JSON.parse(readFileSync(join(here, 'fixtures', file), 'utf8'));
  return verifyArtifactTemporal({
    sidecar: b.sidecar,
    artifactBytes: hexToBytes(b.artifactHex),
    gstReceipt: hexToBytes(b.gstReceiptHex),
    anchorProof: b.anchorProofHex ? hexToBytes(b.anchorProofHex) : null,
    trustedRoots: {
      issuers: b.trustedRoots.issuers.map((r) => ({ issuer: r.issuer, kid: r.kid, ed25519: r.ed25519, mldsa: r.mldsa, validFrom: wi(r.validFrom), validUntil: wi(r.validUntil), revokedAt: wi(r.revokedAt) })),
      witnesses: b.trustedRoots.witnesses.map((w) => ({ id: w.id, ed25519PublicKey: hexToBytes(w.ed25519PublicKeyHex), validFrom: wi(w.validFrom), validUntil: wi(w.validUntil), revokedAt: wi(w.revokedAt) })),
    },
    tcjTable: {
      id: b.tcjTable.id,
      digest: b.tcjTable.digest,
      validUntilUnixSeconds: BigInt(b.tcjTable.validUntilUnixSeconds),
      ...(b.tcjTable.smearPolicy ? { smearPolicy: b.tcjTable.smearPolicy } : {}),
      entries: b.tcjTable.entries.map((e) => ({ fromUnixSeconds: BigInt(e.fromUnixSeconds), taiMinusUtcSeconds: e.taiMinusUtcSeconds })),
    },
    policy: b.policy,
    evaluationTimeUtc: { unixSeconds: BigInt(b.evaluationTimeUtcSeconds), nanos: 0 },
  });
}

const sealed = await verifyBundle('sealed-bundle.json');
console.log(`sealed bundle  -> verdict=${sealed.verdict} accepted=${sealed.accepted} overall_trusted=${sealed.overall_trusted} clock=${sealed.clock_state}`);

const anchored = await verifyBundle('anchored-bundle.json');
console.log(`anchored bundle -> verdict=${anchored.verdict} accepted=${anchored.accepted} overall_trusted=${anchored.overall_trusted} clock=${anchored.clock_state} source=${anchored.source ?? 'n/a'}`);

let ok = true;
if (sealed.verdict !== 'sealed' || !sealed.accepted || sealed.overall_trusted) ok = false;
if (anchored.verdict !== 'anchored' || !anchored.accepted || !anchored.overall_trusted || anchored.clock_state !== 'VERIFIED') ok = false;
if (!ok) {
  console.error('FAIL: unexpected verdicts');
  process.exit(1);
}
console.log('OK: sealed sin ancla no eleva confianza; anchored verifica la cota superior del testigo.');
