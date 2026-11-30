// Apache-2.0. Test helper: emisor mínimo de recibos GST v2 (Ed25519 + ML-DSA-65
// vía @noble/post-quantum 0.7.x) y ancla Roughtime gusroughtime-001, para probar
// el adaptador temporal opt-in sin red ni Python. Solo para tests.
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import {
  GST_V2_DOMAIN,
  canonicalOf,
  computeGstAnchorNonce,
  fromGerarion,
  instantFromParts,
  parse,
  type Hash,
  type TcjTable,
} from '@verared/gerarion-time';
import { buildTemporalSidecar, type TemporalSidecar, type TrustedRoots, type AdapterTemporalPolicy } from '../../packages/trust-layer/src/temporal/index';

export function jcs(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((v) => jcs(v)).join(',')}]`;
  const keys = Object.keys(value as Record<string, unknown>).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${jcs((value as Record<string, unknown>)[k])}`).join(',')}}`;
}

export function hex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}
export function unhex(value: string): Uint8Array {
  return Uint8Array.from(value.match(/../g)!.map((h) => parseInt(h, 16)));
}
export function b64(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}
export const utf8 = (s: string) => new TextEncoder().encode(s);

export async function sha256Hash(bytes: Uint8Array): Promise<Hash> {
  const d = await crypto.subtle.digest('SHA-256', bytes as BufferSource);
  return `sha256:${hex(new Uint8Array(d))}`;
}

const pad = (n: number) => String(n).padStart(2, '0');
export function isoOf(unixSeconds: bigint): string {
  const d = new Date(Number(unixSeconds) * 1000);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}Z`;
}
function gusStampOf(unixSeconds: bigint): string {
  const d = new Date(Number(unixSeconds) * 1000);
  const raw = `${d.getUTCFullYear()}DY-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}-T-${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}-SC-TCJ+0`;
  return canonicalOf(parse(raw));
}

export interface TestIssuer {
  issuer: string;
  kid: string;
  edPrivate: CryptoKey;
  edPubHex: string;
  mlSecret: Uint8Array;
  mlPubHex: string;
}

export async function makeIssuer(issuer = 'temporal-test-issuer', kid = 'k1'): Promise<TestIssuer> {
  const ed = (await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify'])) as CryptoKeyPair;
  const edPub = new Uint8Array(await crypto.subtle.exportKey('raw', ed.publicKey));
  const seed = new Uint8Array(32).fill(7);
  const kp = ml_dsa65.keygen(seed);
  return { issuer, kid, edPrivate: ed.privateKey, edPubHex: hex(edPub), mlSecret: kp.secretKey, mlPubHex: hex(kp.publicKey) };
}

const ML_DSA_CTX = utf8('GUS2-TS');

export async function issueGstReceipt(keys: TestIssuer, eventHash: string, unixSeconds: bigint): Promise<Uint8Array> {
  const ts = gusStampOf(unixSeconds);
  const parsed = parse(ts);
  const date = fromGerarion(parsed.year, parsed.month, parsed.day);
  const ins = instantFromParts(date.dayIndex, parsed.hour, parsed.minute, parsed.second, parsed.offsetSeconds ?? 0);
  const payload = {
    gst_version: '2.0', ts, ins: Number(ins), nanos: 0, scale: 'TCJ',
    event_hash: eventHash, kid: keys.kid, issuer: keys.issuer,
    nonce: hex(new Uint8Array(16).fill(3)), seq: 0, policy_version: 'gus-sec-v1',
    alg: 'HYBRID-ED25519-ML-DSA-65', alg_classical: 'ED25519', alg_pqc: 'ML-DSA-65',
    kid_classical: 'ed25519-test', kid_pqc: 'mldsa65-test',
    pub_classical: keys.edPubHex, pub_pqc: keys.mlPubHex,
  };
  const body = utf8(jcs(payload));
  const message = new Uint8Array(GST_V2_DOMAIN.length + body.length);
  message.set(GST_V2_DOMAIN, 0);
  message.set(body, GST_V2_DOMAIN.length);
  const edSig = new Uint8Array(await crypto.subtle.sign('Ed25519', keys.edPrivate, message));
  const mlSig = ml_dsa65.sign(message, keys.mlSecret, { context: ML_DSA_CTX });
  const envelope = { ...payload, sigs: { alg: payload.alg, sigs: { ed25519: hex(edSig), mldsa: hex(mlSig) } } };
  return utf8(JSON.stringify(envelope));
}

export interface TestWitness {
  id: string;
  privateKey: CryptoKey;
  publicKey: Uint8Array;
}

export async function makeWitness(id = 'test-witness'): Promise<TestWitness> {
  const kp = (await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify'])) as CryptoKeyPair;
  return { id, privateKey: kp.privateKey, publicKey: new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey)) };
}

/** Recibo de testigo gusroughtime-001 sobre el nonce (bytes crudos 32). */
export async function makeAnchorProof(witness: TestWitness, nonce: Uint8Array, midpointIso: string, radiusS: number): Promise<Uint8Array> {
  const signed = new Uint8Array(utf8('GUS-ROUGH-TIME\n').length + nonce.length + utf8(`\n${midpointIso}\n${radiusS}\n`).length);
  signed.set(utf8('GUS-ROUGH-TIME\n'), 0);
  signed.set(nonce, utf8('GUS-ROUGH-TIME\n').length);
  signed.set(utf8(`\n${midpointIso}\n${radiusS}\n`), utf8('GUS-ROUGH-TIME\n').length + nonce.length);
  const sig = new Uint8Array(await crypto.subtle.sign('Ed25519', witness.privateKey, signed));
  const proof = {
    type: 'gusroughtime-001',
    midpoint_rfc3339: midpointIso,
    radius_s: radiusS,
    pubkey_b64: b64(witness.publicKey),
    signed_b64: b64(signed),
    sig_b64: b64(sig),
  };
  return utf8(JSON.stringify(proof));
}

// Tabla TCJ de referencia (igual a la del paquete gerarion-time; digest fijado).
export const REFERENCE_TABLE_DIGEST = 'sha256:a6187258a85863e259a45f363d98ac5071f007ba4c0b61a1f331bb0b0f562f5b';
export const referenceTable: TcjTable = {
  id: 'IERS-C-2026.1', digest: REFERENCE_TABLE_DIGEST as TcjTable['digest'], smearPolicy: 'reject', validUntilUnixSeconds: 1809129600n,
  entries: [
    [-378691200, 10], [63072000, 10], [78796800, 11], [94694400, 12], [126230400, 13],
    [157766400, 14], [189302400, 15], [220924800, 16], [252460800, 17], [283996800, 18],
    [315532800, 19], [362793600, 20], [394329600, 21], [425865600, 22], [489024000, 23],
    [567993600, 24], [631152000, 25], [662688000, 26], [709948800, 27], [741484800, 28],
    [773020800, 29], [820454400, 30], [867715200, 31], [915148800, 32], [1136073600, 33],
    [1230768000, 34], [1341100800, 35], [1435708800, 36], [1483228800, 37],
  ].map(([unix, offset]) => ({ fromUnixSeconds: BigInt(unix), taiMinusUtcSeconds: offset })),
};

export const TEST_EVAL_UNIX = 1779520193n;
export const TEST_SITE_DID = 'did:apw:temporal.test';

export interface TemporalFixture {
  issuer: TestIssuer;
  witness: TestWitness;
  artifactBytes: Uint8Array;
  receipt: Uint8Array;
  nonce: Uint8Array;
  anchorProof: Uint8Array | null;
  sidecar: TemporalSidecar;
  roots: TrustedRoots;
  table: TcjTable;
  policy: AdapterTemporalPolicy & { bindingProfile: string; witnessProfile: string };
  evaluationTimeUtc: { unixSeconds: bigint; nanos: number };
}

/**
 * Construye un bundle temporal completo y determinista para un artefacto:
 * recibo GST v2 firmado (Ed25519+ML-DSA-65) sobre sha256(artifactBytes) y,
 * salvo que se pida lo contrario, ancla de testigo válida.
 */
export async function makeTemporalFixture(
  artifactBytes: Uint8Array,
  opts: { require?: 'sealed' | 'anchored'; withAnchor?: boolean; evalUnix?: bigint } = {},
): Promise<TemporalFixture> {
  const evalUnix = opts.evalUnix ?? TEST_EVAL_UNIX;
  const eventHash = await sha256Hash(artifactBytes);
  const issuer = await makeIssuer();
  const receipt = await issueGstReceipt(issuer, eventHash, evalUnix);
  const nonce = await computeGstAnchorNonce(receipt);
  const witness = await makeWitness();
  const withAnchor = opts.withAnchor ?? true;
  const anchorProof = withAnchor ? await makeAnchorProof(witness, nonce, isoOf(evalUnix), 2) : null;
  const sidecar = await buildTemporalSidecar({
    subject: TEST_SITE_DID,
    artifactBytes,
    gstReceipt: receipt,
    policyRequire: opts.require ?? 'anchored',
    issuedAt: isoOf(evalUnix),
  });
  return {
    issuer,
    witness,
    artifactBytes,
    receipt,
    nonce,
    anchorProof,
    sidecar,
    roots: {
      issuers: [{ issuer: issuer.issuer, kid: issuer.kid, ed25519: issuer.edPubHex, mldsa: issuer.mlPubHex, validFrom: null, validUntil: null, revokedAt: null }],
      witnesses: [{ id: witness.id, ed25519PublicKey: witness.publicKey, validFrom: null, validUntil: null, revokedAt: null }],
    },
    table: referenceTable,
    policy: {
      id: 'offline-test/1', require: opts.require ?? 'anchored',
      bindingProfile: 'gst-v2-jcs-sha256/1', witnessProfile: 'gusroughtime-001',
      allowedTableDigest: REFERENCE_TABLE_DIGEST as TcjTable['digest'],
      allowedWitnessIds: [witness.id], maxRadiusSeconds: 2, maxAnchorAgeSeconds: 3600,
    },
    evaluationTimeUtc: { unixSeconds: evalUnix, nanos: 0 },
  };
}

/** Serializa el fixture al formato wire del bundle JSON del CLI. */
export function toCliBundle(fx: TemporalFixture): Record<string, unknown> {
  const wi = (v: { seconds: bigint; nanos: number } | null) => (v === null ? null : { seconds: v.seconds.toString(), nanos: v.nanos });
  return {
    sidecar: fx.sidecar,
    artifactHex: hex(fx.artifactBytes),
    gstReceiptHex: hex(fx.receipt),
    anchorProofHex: fx.anchorProof ? hex(fx.anchorProof) : null,
    trustedRoots: {
      issuers: fx.roots.issuers.map((r) => ({ issuer: r.issuer, kid: r.kid, ed25519: r.ed25519, mldsa: r.mldsa, validFrom: wi(r.validFrom), validUntil: wi(r.validUntil), revokedAt: wi(r.revokedAt) })),
      witnesses: fx.roots.witnesses.map((w) => ({ id: w.id, ed25519PublicKeyHex: hex(w.ed25519PublicKey), validFrom: wi(w.validFrom), validUntil: wi(w.validUntil), revokedAt: wi(w.revokedAt) })),
    },
    tcjTable: {
      id: fx.table.id, digest: fx.table.digest, validUntilUnixSeconds: fx.table.validUntilUnixSeconds.toString(),
      ...(fx.table.smearPolicy ? { smearPolicy: fx.table.smearPolicy } : {}),
      entries: fx.table.entries.map((e) => ({ fromUnixSeconds: e.fromUnixSeconds.toString(), taiMinusUtcSeconds: e.taiMinusUtcSeconds })),
    },
    policy: fx.policy,
    evaluationTimeUtcSeconds: fx.evaluationTimeUtc.unixSeconds.toString(),
  };
}
