// @verared/trust-layer/temporal — adaptador temporal opt-in v0.2 (subpath
// separado del core v0.1; el core no importa ni ejecuta esto salvo que el
// consumidor lo solicite).
//
// Envuelve @verared/gerarion-time (export raíz ".") según el perfil temporal
// v0.2 del spec (vera-trust-spec, LTP-TEMPORAL-PROFILE-v0.2-DRAFT):
//   bindingProfile: "gst-v2-jcs-sha256/1"  (nonce = SHA-256(JCS(GST completo)))
//   witnessProfile: "gusroughtime-001"     (recibo de testigo Ed25519)
// Separación estricta unverified / sealed / anchored y fail-closed.
//
// Web-API puro: cero imports node:*. La emisión (firma) de recibos GST v2 la
// hace el emisor autorizado (gerarion); este módulo compone y verifica
// sidecars externos, nunca inserta el recibo dentro del artefacto firmado.

import {
  computeGstAnchorNonce,
  verifyTemporalReceiptV2,
  type Hash,
  type IssuerRoot,
  type P2Code,
  type TcjTable,
  type TemporalPolicy,
  type TemporalResult,
  type UnixInstant,
  type WitnessRoot,
} from "@verared/gerarion-time";
import type { UsageLogPeriod } from "../ledger/log-schema";

export type { Hash, IssuerRoot, P2Code, TcjTable, TemporalPolicy, TemporalResult, UnixInstant, WitnessRoot } from "@verared/gerarion-time";

export const TEMPORAL_SIDECAR_TYP = "ltp-temporal-sidecar";
export const TEMPORAL_SIDECAR_VERSION = "0.2";
export const BINDING_PROFILE = "gst-v2-jcs-sha256/1";
export const WITNESS_PROFILE = "gusroughtime-001";

/** Sidecar temporal externo (schema temporal-sidecar v0.2 del spec). */
export interface TemporalSidecar {
  typ: typeof TEMPORAL_SIDECAR_TYP;
  version: typeof TEMPORAL_SIDECAR_VERSION;
  bindingProfile: typeof BINDING_PROFILE;
  witnessProfile: typeof WITNESS_PROFILE;
  /** did:apw del sujeto (sitio) al que se liga el artefacto. */
  subject: string;
  /** "sha256:<hex>" de los bytes exactos del artefacto. */
  artifactHash: Hash;
  /** base64url(SHA-256(bytes del recibo GST)) — solo referencia, nunca embebe. */
  gstReceiptDigest: string;
  /** base64url del nonce de anclaje = SHA-256(JCS(GST completo incl. sigs)). */
  anchorNonce: string;
  policyRequire: "sealed" | "anchored";
  issuedAt: string;
  expiresAt?: string | null;
}

export interface TrustedRoots {
  issuers: readonly IssuerRoot[];
  witnesses: readonly WitnessRoot[];
}

/** Política temporal menos los perfiles, que este adaptador fija. */
export type AdapterTemporalPolicy = Omit<TemporalPolicy, "bindingProfile" | "witnessProfile">;

export interface BuildSidecarInput {
  subject: string;
  artifactBytes: Uint8Array;
  gstReceipt: Uint8Array;
  policyRequire: "sealed" | "anchored";
  issuedAt: string;
  expiresAt?: string | null;
}

export interface VerifyArtifactTemporalInput {
  sidecar: unknown;
  artifactBytes: Uint8Array;
  gstReceipt: Uint8Array;
  anchorProof: Uint8Array | null;
  trustedRoots: TrustedRoots;
  tcjTable: TcjTable;
  policy: AdapterTemporalPolicy;
  evaluationTimeUtc: UnixInstant;
}

function hex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function base64Url(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export async function sha256Artifact(bytes: Uint8Array): Promise<Hash> {
  const digest = await crypto.subtle.digest("SHA-256", bytes as BufferSource);
  return `sha256:${hex(new Uint8Array(digest))}`;
}

/** RFC 8785 (JCS) mínimo para valores JSON planos (snapshots del ledger). */
export function jcsSerialize(value: unknown): string {
  if (value === null || typeof value === "boolean" || typeof value === "number" || typeof value === "string") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map((v) => jcsSerialize(v)).join(",")}]`;
  if (typeof value === "object" && value !== null) {
    const keys = Object.keys(value as Record<string, unknown>).sort();
    return `{${keys
      .map((k) => `${JSON.stringify(k)}:${jcsSerialize((value as Record<string, unknown>)[k])}`)
      .join(",")}}`;
  }
  throw new Error("jcsSerialize: valor no-JSON");
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function failResult(code: P2Code, reason: string, failure: "invalid" | "unsupported" | "unavailable" = "invalid"): TemporalResult {
  return {
    verdict: "unverified", sealed: false, anchored: false, overall_trusted: false,
    accepted: false, clock_state: "UNKNOWN", failure, policyId: "", code, reason, replay: "not_checked",
  };
}

/**
 * Compone el sidecar temporal externo para un artefacto (bytes exactos) y un
 * recibo GST v2 emitido por el emisor autorizado. El recibo NUNCA se inserta
 * dentro del artefacto firmado.
 */
export async function buildTemporalSidecar(input: BuildSidecarInput): Promise<TemporalSidecar> {
  const artifactHash = await sha256Artifact(input.artifactBytes);
  const nonce = await computeGstAnchorNonce(input.gstReceipt);
  const receiptDigest = base64Url(new Uint8Array(await crypto.subtle.digest("SHA-256", input.gstReceipt as BufferSource)));
  return {
    typ: TEMPORAL_SIDECAR_TYP,
    version: TEMPORAL_SIDECAR_VERSION,
    bindingProfile: BINDING_PROFILE,
    witnessProfile: WITNESS_PROFILE,
    subject: input.subject,
    artifactHash,
    gstReceiptDigest: receiptDigest,
    anchorNonce: base64Url(nonce),
    policyRequire: input.policyRequire,
    issuedAt: input.issuedAt,
    expiresAt: input.expiresAt ?? null,
  };
}

/**
 * Verifica fail-closed un sidecar temporal contra el artefacto, el recibo y
 * (opcionalmente) la ancla. `overall_trusted: true` solo puede venir de
 * `anchored` con `clock_state: "VERIFIED"` (eso lo garantiza el verificador
 * subyacente); aquí además se liga el sidecar a los bytes del artefacto y al
 * nonce del recibo antes de delegar.
 */
export async function verifyArtifactTemporal(input: VerifyArtifactTemporalInput): Promise<TemporalResult> {
  const sc = input.sidecar;
  if (!isPlainObject(sc)) return failResult("INVALID_GST", "sidecar no es un objeto");
  const allowed = ["typ", "version", "bindingProfile", "witnessProfile", "subject", "artifactHash", "gstReceiptDigest", "anchorNonce", "policyRequire", "issuedAt", "expiresAt"];
  if (Object.keys(sc).some((k) => !allowed.includes(k))) return failResult("UNSUPPORTED_PROFILE", "sidecar con miembros desconocidos", "unsupported");
  if (sc.typ !== TEMPORAL_SIDECAR_TYP || sc.version !== TEMPORAL_SIDECAR_VERSION) return failResult("UNSUPPORTED_PROFILE", "typ/version de sidecar no soportados", "unsupported");
  if (sc.bindingProfile !== BINDING_PROFILE) return failResult("BINDING_PROFILE_UNSUPPORTED", `bindingProfile ${String(sc.bindingProfile)} no está fijado a ${BINDING_PROFILE}`, "unsupported");
  if (sc.witnessProfile !== WITNESS_PROFILE) return failResult("WITNESS_PROFILE_UNSUPPORTED", `witnessProfile ${String(sc.witnessProfile)} no está fijado a ${WITNESS_PROFILE}`, "unsupported");
  if (typeof sc.subject !== "string" || !/^did:apw:[a-z0-9.-]+$/.test(sc.subject)) return failResult("INVALID_GST", "subject del sidecar no es un did:apw");
  if (typeof sc.artifactHash !== "string" || !/^sha256:[0-9a-f]{64}$/.test(sc.artifactHash)) return failResult("INVALID_GST", "artifactHash del sidecar mal formado");
  if (sc.policyRequire !== "sealed" && sc.policyRequire !== "anchored") return failResult("UNSUPPORTED_PROFILE", "policyRequire inválido", "unsupported");

  const artifactHash = await sha256Artifact(input.artifactBytes);
  if (artifactHash !== sc.artifactHash) return failResult("EVENT_HASH_MISMATCH", "el sidecar no liga los bytes exactos del artefacto");

  const receiptDigest = base64Url(new Uint8Array(await crypto.subtle.digest("SHA-256", input.gstReceipt as BufferSource)));
  if (receiptDigest !== sc.gstReceiptDigest) return failResult("INVALID_GST", "gstReceiptDigest no corresponde al recibo supplied");
  const nonce = await computeGstAnchorNonce(input.gstReceipt);
  if (base64Url(nonce) !== sc.anchorNonce) return failResult("NONCE_MISMATCH", "anchorNonce del sidecar no corresponde al recibo");

  return verifyTemporalReceiptV2({
    gstReceipt: input.gstReceipt,
    expectedEventHash: sc.artifactHash as Hash,
    anchorProof: input.anchorProof,
    expectedNonce: nonce,
    trustedRoots: input.trustedRoots,
    tcjTable: input.tcjTable,
    policy: { ...input.policy, bindingProfile: BINDING_PROFILE, witnessProfile: WITNESS_PROFILE },
    evaluationTimeUtc: input.evaluationTimeUtc,
  });
}

// --- Bloque 2: snapshots finalizados del ledger (UsageLogPeriod) -----------

/** Bytes canónicos e inmutables de un snapshot finalizado del ledger. */
export function snapshotArtifactBytes(period: string, log: UsageLogPeriod): Uint8Array {
  return new TextEncoder().encode(jcsSerialize({ v: 1, kind: "usage-log-snapshot", finalized: true, period, log }));
}

export interface SealSnapshotInput {
  siteDid: string;
  log: UsageLogPeriod;
  gstReceipt: Uint8Array;
  policyRequire: "sealed" | "anchored";
  issuedAt: string;
}

/** Sella (compone el sidecar de) un snapshot finalizado del ledger. */
export async function sealLedgerSnapshot(input: SealSnapshotInput): Promise<TemporalSidecar> {
  return buildTemporalSidecar({
    subject: input.siteDid,
    artifactBytes: snapshotArtifactBytes(input.log.period, input.log),
    gstReceipt: input.gstReceipt,
    policyRequire: input.policyRequire,
    issuedAt: input.issuedAt,
  });
}

export interface VerifySnapshotTemporalInput extends Omit<VerifyArtifactTemporalInput, "artifactBytes"> {
  log: UsageLogPeriod;
}

/** Verifica un snapshot finalizado: liga bytes canónicos + recibo + ancla. */
export async function verifyLedgerSnapshotTemporal(input: VerifySnapshotTemporalInput): Promise<TemporalResult> {
  return verifyArtifactTemporal({ ...input, artifactBytes: snapshotArtifactBytes(input.log.period, input.log) });
}
