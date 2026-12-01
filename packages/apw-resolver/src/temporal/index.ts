// Apache-2.0. Opt-in, Web-API-only temporal diagnostics. No APW resolver,
// history store, DNS anchor, cache or key-window state is read or changed.
import canonicalize from "canonicalize";
import {
  computeGstAnchorNonce, verifyTemporalReceiptV2,
  type Hash, type IssuerRoot, type WitnessRoot, type TemporalPolicy,
  type TemporalResult, type P2Code, type TcjTable, type UnixInstant,
} from "@verared/gerarion-time";

export type { Hash, IssuerRoot, WitnessRoot, TemporalResult, TcjTable, UnixInstant } from "@verared/gerarion-time";
export const BINDING_PROFILE = "gst-v2-jcs-sha256/1";
export const WITNESS_PROFILE = "gusroughtime-001";
export interface TemporalSidecar {
  typ: "ltp-temporal-sidecar";
  version: "0.2";
  bindingProfile: typeof BINDING_PROFILE;
  witnessProfile: typeof WITNESS_PROFILE;
  subject: string;
  artifactHash: Hash;
  gstReceiptDigest: string;
  anchorNonce: string;
  policyRequire: "sealed" | "anchored";
  issuedAt: string;
  expiresAt?: string | null;
}
export interface TrustedRoots {
  issuers: readonly IssuerRoot[];
  witnesses: readonly WitnessRoot[];
}
export type AdapterTemporalPolicy = Omit<TemporalPolicy, "bindingProfile" | "witnessProfile">;
export interface AttachApwTemporalInput {
  subject: string;
  /** Exact external artifact bytes: UTF-8 compact JWS or canonical ProofPackage. */
  artifactBytes: Uint8Array;
  gstReceipt: Uint8Array;
  policyRequire: "sealed" | "anchored";
  issuedAt: string;
  /** Sidecar metadata only; never extends package, DNS or key validity. */
  expiresAt?: string | null;
}
export interface VerifyApwTemporalInput {
  /** Expected subject supplied independently of the untrusted sidecar. */
  subject: string;
  artifactBytes: Uint8Array;
  temporalSidecar: unknown;
  gstReceipt: Uint8Array;
  anchorProof: Uint8Array | null;
  trustedRoots: TrustedRoots;
  tcjTable: TcjTable;
  policy: AdapterTemporalPolicy;
  evaluationTimeUtc: UnixInstant;
}

/** Canonical external bytes; does not add fields or rewrite any embedded JWS. */
export function apwProofArtifactBytes(proofPackage: unknown): Uint8Array {
  const json = canonicalize(proofPackage);
  if (typeof json !== "string") throw new Error("ProofPackage is not JSON");
  return new TextEncoder().encode(json);
}
function base64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
async function digest(bytes: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as BufferSource));
}
async function artifactHash(bytes: Uint8Array): Promise<Hash> {
  return `sha256:${Array.from(await digest(bytes), b => b.toString(16).padStart(2, "0")).join("")}`;
}
function fail(code: P2Code, reason: string): TemporalResult {
  return { verdict: "unverified", sealed: false, anchored: false, accepted: false,
    overall_trusted: false, clock_state: "UNKNOWN", failure: "invalid",
    policyId: "", code, reason, replay: "not_checked" };
}
function validSubject(subject: unknown): subject is string {
  return typeof subject === "string" && /^did:apw:[a-z0-9.-]+$/.test(subject);
}
function timestamp(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/.test(value) && Number.isFinite(Date.parse(value));
}

/** Build external metadata only. Receipt issuance and APW authentication are separate. */
export async function attachApwTemporalSidecar(input: AttachApwTemporalInput): Promise<TemporalSidecar> {
  if (!validSubject(input.subject) || !timestamp(input.issuedAt)
    || (input.expiresAt != null && !timestamp(input.expiresAt))
    || !["sealed", "anchored"].includes(input.policyRequire)) throw new Error("Invalid sidecar metadata");
  return {
    typ: "ltp-temporal-sidecar", version: "0.2", bindingProfile: BINDING_PROFILE,
    witnessProfile: WITNESS_PROFILE, subject: input.subject,
    artifactHash: await artifactHash(input.artifactBytes),
    gstReceiptDigest: base64Url(await digest(input.gstReceipt)),
    anchorNonce: base64Url(await computeGstAnchorNonce(input.gstReceipt)),
    policyRequire: input.policyRequire, issuedAt: input.issuedAt, expiresAt: input.expiresAt ?? null,
  };
}

/** Offline diagnostic only; does not verify APW identity, JWS signatures or DNS history.
 * Artifact substitution is NONCE_MISMATCH: the supplied evidence cannot bind these bytes.
 * The caller's policy is authoritative; policyRequire metadata cannot downgrade it.
 */
export async function verifyApwTemporal(input: VerifyApwTemporalInput): Promise<TemporalResult> {
  try {
    const sc = input.temporalSidecar;
    if (!sc || typeof sc !== "object" || Array.isArray(sc)) return fail("INVALID_GST", "Invalid sidecar");
    const sidecar = sc as Record<string, unknown>;
    const allowed = ["typ", "version", "bindingProfile", "witnessProfile", "subject", "artifactHash", "gstReceiptDigest", "anchorNonce", "policyRequire", "issuedAt", "expiresAt"];
    if (Object.keys(sidecar).some(key => !allowed.includes(key)) || sidecar.typ !== "ltp-temporal-sidecar" || sidecar.version !== "0.2") return fail("UNSUPPORTED_PROFILE", "Unsupported sidecar");
    if (sidecar.bindingProfile !== BINDING_PROFILE) return fail("BINDING_PROFILE_UNSUPPORTED", "Unsupported binding profile");
    if (sidecar.witnessProfile !== WITNESS_PROFILE) return fail("WITNESS_PROFILE_UNSUPPORTED", "Unsupported witness profile");
    if (!validSubject(input.subject) || sidecar.subject !== input.subject) return fail("EVENT_HASH_MISMATCH", "Subject mismatch");
    if ((sidecar.policyRequire !== "sealed" && sidecar.policyRequire !== "anchored")
      || !timestamp(sidecar.issuedAt) || (sidecar.expiresAt != null && !timestamp(sidecar.expiresAt))
      || typeof sidecar.artifactHash !== "string" || !/^sha256:[0-9a-f]{64}$/.test(sidecar.artifactHash)
      || typeof sidecar.gstReceiptDigest !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(sidecar.gstReceiptDigest)
      || typeof sidecar.anchorNonce !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(sidecar.anchorNonce)) return fail("INVALID_GST", "Malformed sidecar metadata");
    if (await artifactHash(input.artifactBytes) !== sidecar.artifactHash) return fail("NONCE_MISMATCH", "Sidecar does not bind the exact artifact bytes");
    if (base64Url(await digest(input.gstReceipt)) !== sidecar.gstReceiptDigest) return fail("INVALID_GST", "Receipt digest mismatch");
    const nonce = await computeGstAnchorNonce(input.gstReceipt);
    if (base64Url(nonce) !== sidecar.anchorNonce) return fail("NONCE_MISMATCH", "Receipt nonce mismatch");
    return await verifyTemporalReceiptV2({
      gstReceipt: input.gstReceipt, expectedEventHash: sidecar.artifactHash as Hash,
      anchorProof: input.anchorProof, expectedNonce: nonce, trustedRoots: input.trustedRoots,
      tcjTable: input.tcjTable, evaluationTimeUtc: input.evaluationTimeUtc,
      policy: { ...input.policy, bindingProfile: BINDING_PROFILE, witnessProfile: WITNESS_PROFILE },
    });
  } catch {
    return fail("INVALID_GST", "Malformed temporal evidence");
  }
}
