// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 verared contributors
/**
 * Contrato `AnchorProvider` para v0.2 (honestidad temporal).
 *
 * Estados explícitamente separados — un recibo SIN ANCLA nunca es `anchored`:
 * - `sealed`:    política EXPLÍCITA de emisores autorizados (`trustedIssuers`)
 *                con llaves Ed25519 + ML-DSA que coinciden exactamente con
 *                las del sobre, coherencia temporal interna ts/ins/nanos,
 *                `event_hash` exacto y doble firma híbrida válida sobre los
 *                bytes canónicos JCS. El tiempo NO está corroborado
 *                externamente. (Ver `verifyGstV2Offline` en `gst-v2.ts`: mismo
 *                contrato, fail-closed si falta la política de emisores.)
 * - `anchored`:  `sealed` + cota superior de existencia verificada bajo
 *                raíz de testigo y tabla TCJ fijadas (requiere ancla
 *                externa verificada por la API P2-B separada).
 * - `invalid`:   firma, digest, JCS, llave, escala o versión inválidos.
 * - `unsupported`: algoritmo/versión/perfil no soportado por este backend.
 * - `unavailable`: fallo operativo/transporte al emitir o consultar una
 *                fuente externa (no confundir con `invalid`).
 */

export type AnchorVerdict =
  | "sealed"
  | "anchored"
  | "invalid"
  | "unsupported"
  | "unavailable";

export interface Receipt {
  /** Recibo GST v2 (sobre firmado, sin el ancla). */
  gst: Uint8Array;
  /** Ancla temporal externa opcional (testigo firmado, p. ej. GTS). */
  anchor?: Uint8Array;
}

export interface AnchorIssueArgs {
  /** Digest del artefacto a anclar (forma `sha256:<hex>`). */
  eventHash: string;
  /** Cooperación con cancelación cooperativa del emisor externo. */
  signal?: AbortSignal;
}

export interface AnchorVerifyArgs {
  eventHash: string;
  /** Instante de evaluación (segundos Unix) para vigencia del ancla. */
  evaluationTimeUnixSeconds: number;
  /** Política de anclaje bajo la que se juzga el testigo. */
  trustPolicyId: string;
}

/**
 * Proveedor de anclas temporales (v0.2). La admisión anti-replay es una
 * operación ATÓMICA responsabilidad del host: este contrato es puro y sin
 * estado mutable oculto, de modo que la verificación es repetible.
 */
export interface AnchorProvider {
  issue(args: AnchorIssueArgs): Promise<Uint8Array>;
  verify(receipt: Receipt, args: AnchorVerifyArgs): Promise<AnchorVerdict>;
}

import type { TrustedIssuerKeys } from "./gst-v2.js";

export type Hash = `sha256:${string}` | `sha512:${string}`;
export type TcjInstant = Readonly<{ seconds: bigint; nanos: number }>;
export type UnixInstant = Readonly<{ unixSeconds: bigint; nanos: number }>;
export type TcjWindow = Readonly<{ lower: TcjInstant; upper: TcjInstant }>;
export type P2Code =
  | "SEALED_ONLY" | "ANCHOR_VERIFIED" | "INVALID_TIME" | "INVALID_GST"
  | "EVENT_HASH_MISMATCH" | "ISSUER_NOT_TRUSTED" | "KEY_REVOKED"
  | "KEY_WINDOW_UNPROVEN" | "INVALID_ANCHOR" | "WITNESS_NOT_TRUSTED"
  | "NONCE_MISMATCH" | "ANCHOR_WINDOW_MISMATCH" | "UNCERTAINTY_EXCEEDED"
  | "TABLE_UNTRUSTED" | "TABLE_EXTRAPOLATED" | "UTC_GAP"
  | "ANCHOR_REQUIRED" | "UNSUPPORTED_PROFILE" | "BINDING_PROFILE_UNSUPPORTED" | "WITNESS_PROFILE_UNSUPPORTED" | "ML_DSA_UNAVAILABLE"
  | "UNAVAILABLE" | "ABORTED";

export interface IssuerRoot extends TrustedIssuerKeys {
  issuer: string;
  kid: string;
  validFrom: TcjInstant | null;
  validUntil: TcjInstant | null;
  revokedAt: TcjInstant | null;
}
export interface WitnessRoot {
  id: string;
  ed25519PublicKey: Uint8Array;
  validFrom: TcjInstant | null;
  validUntil: TcjInstant | null;
  revokedAt: TcjInstant | null;
}
export interface TcjTable {
  id: string;
  digest: `sha256:${string}`;
  validUntilUnixSeconds: bigint;
  entries: readonly Readonly<{ fromUnixSeconds: bigint; taiMinusUtcSeconds: number }>[];
  /** Omitted means reject; no smear time scale is supported. */
  smearPolicy?: "reject";
}
export type Conversion<T> =
  | { ok: true; value: T; convention: "table" | "proleptic-pre1958" | "conventional-1958-1971" }
  | { ok: false; code: "INVALID_TIME" | "TABLE_UNTRUSTED" | "TABLE_EXTRAPOLATED" | "UTC_GAP" };
export interface TemporalPolicy {
  id: string;
  require: "sealed" | "anchored";
  bindingProfile: "gst-v2-jcs-sha256/1";
  witnessProfile: "gusroughtime-001";
  allowedTableDigest: `sha256:${string}`;
  allowedWitnessIds: readonly string[];
  maxRadiusSeconds: number;
  maxAnchorAgeSeconds: number | null;
}
export interface VerifyTemporalArgs {
  gstReceipt: Uint8Array;
  expectedEventHash: Hash;
  anchorProof: Uint8Array | null;
  expectedNonce: Uint8Array | null;
  trustedRoots: Readonly<{ issuers: readonly IssuerRoot[]; witnesses: readonly WitnessRoot[] }>;
  tcjTable: TcjTable;
  policy: TemporalPolicy;
  /** Trusted caller context, never Date.now() or a timestamp copied from the proof. */
  evaluationTimeUtc: UnixInstant;
  signal?: AbortSignal;
}
type TemporalBase = Readonly<{ policyId: string; code: P2Code; reason: string; replay: "not_checked" }>;
export type TemporalResult = TemporalBase & (
  | { verdict: "unverified"; sealed: false; anchored: false; overall_trusted: false;
      accepted: false; clock_state: "UNKNOWN"; failure: "invalid" | "unsupported" | "unavailable" }
  | { verdict: "sealed"; sealed: true; anchored: false; overall_trusted: false;
      accepted: boolean; clock_state: "UNKNOWN" }
  | { verdict: "anchored"; sealed: true; anchored: true; overall_trusted: true;
      accepted: true; clock_state: "VERIFIED"; source: "witness-window";
      witnessId: string; window: TcjWindow; receiptDigest: Hash; tableDigest: Hash }
);
/** Transport is injected by consumers; no implementation or I/O in this package. */
export interface WitnessTransport {
  obtain(args: { nonce: Uint8Array; signal?: AbortSignal }): Promise<Uint8Array>;
}
