import { type Hash, type IssuerRoot, type TcjTable, type TemporalPolicy, type TemporalResult, type UnixInstant, type WitnessRoot } from "@verared/gerarion-time";
import type { UsageLogPeriod } from "../ledger/log-schema";
export type { Hash, IssuerRoot, P2Code, TcjTable, TemporalPolicy, TemporalResult, UnixInstant, WitnessRoot } from "@verared/gerarion-time";
export declare const TEMPORAL_SIDECAR_TYP = "ltp-temporal-sidecar";
export declare const TEMPORAL_SIDECAR_VERSION = "0.2";
export declare const BINDING_PROFILE = "gst-v2-jcs-sha256/1";
export declare const WITNESS_PROFILE = "gusroughtime-001";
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
export declare function sha256Artifact(bytes: Uint8Array): Promise<Hash>;
/** RFC 8785 (JCS) mínimo para valores JSON planos (snapshots del ledger). */
export declare function jcsSerialize(value: unknown): string;
/**
 * Compone el sidecar temporal externo para un artefacto (bytes exactos) y un
 * recibo GST v2 emitido por el emisor autorizado. El recibo NUNCA se inserta
 * dentro del artefacto firmado.
 */
export declare function buildTemporalSidecar(input: BuildSidecarInput): Promise<TemporalSidecar>;
/**
 * Verifica fail-closed un sidecar temporal contra el artefacto, el recibo y
 * (opcionalmente) la ancla. `overall_trusted: true` solo puede venir de
 * `anchored` con `clock_state: "VERIFIED"` (eso lo garantiza el verificador
 * subyacente); aquí además se liga el sidecar a los bytes del artefacto y al
 * nonce del recibo antes de delegar.
 */
export declare function verifyArtifactTemporal(input: VerifyArtifactTemporalInput): Promise<TemporalResult>;
/** Bytes canónicos e inmutables de un snapshot finalizado del ledger. */
export declare function snapshotArtifactBytes(period: string, log: UsageLogPeriod): Uint8Array;
export interface SealSnapshotInput {
    siteDid: string;
    log: UsageLogPeriod;
    gstReceipt: Uint8Array;
    policyRequire: "sealed" | "anchored";
    issuedAt: string;
}
/** Sella (compone el sidecar de) un snapshot finalizado del ledger. */
export declare function sealLedgerSnapshot(input: SealSnapshotInput): Promise<TemporalSidecar>;
export interface VerifySnapshotTemporalInput extends Omit<VerifyArtifactTemporalInput, "artifactBytes"> {
    log: UsageLogPeriod;
}
/** Verifica un snapshot finalizado: liga bytes canónicos + recibo + ancla. */
export declare function verifyLedgerSnapshotTemporal(input: VerifySnapshotTemporalInput): Promise<TemporalResult>;
