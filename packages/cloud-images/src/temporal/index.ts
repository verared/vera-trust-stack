// @verared/cloud-images/temporal — sidecar temporal opt-in sobre el JWS de
// imagen (subpath separado del core v0.1).
//
// El artefacto anclado son los bytes ASCII exactos del JWS producido por
// signCloudImage. El recibo GST v2 vive SIEMPRE en el sidecar temporal
// externo: NUNCA dentro del payload firmado del sidecar de imagen. La
// verificación de bytes de la imagen depende de contentHash.status: con
// "not_checked" jamás se afirma verificación de bytes.

import {
  buildTemporalSidecar,
  verifyArtifactTemporal,
  type AdapterTemporalPolicy,
  type TemporalResult,
  type TemporalSidecar,
  type TrustedRoots,
} from "@verared/trust-layer/temporal";
import type { TcjTable, UnixInstant } from "@verared/gerarion-time";
import { parseSidecar, type CloudImageSidecar } from "../payload";
import type { ContentHashStatus } from "../verify-remote";

export interface AttachImageTemporalInput {
  /** Sidecar de imagen { payload, jws } ya firmado. */
  imageSidecar: unknown;
  /** Recibo GST v2 (bytes) emitido por el emisor autorizado sobre sha256(jws). */
  gstReceipt: Uint8Array;
  policyRequire: "sealed" | "anchored";
  issuedAt: string;
  expiresAt?: string | null;
}

/**
 * Compone el sidecar temporal del JWS de la imagen. Lanza si el sidecar de
 * imagen no parsea o su payload.siteDid no es un did:apw (el subject del
 * sidecar temporal es ese did).
 */
export async function attachImageTemporalSidecar(input: AttachImageTemporalInput): Promise<TemporalSidecar> {
  const parsed = parseSidecar(input.imageSidecar);
  if (!parsed) throw new Error("image sidecar inválido");
  const siteDid = parsed.payload.siteDid;
  if (typeof siteDid !== "string" || !siteDid.startsWith("did:apw:")) throw new Error("payload.siteDid no es un did:apw");
  return buildTemporalSidecar({
    subject: siteDid,
    artifactBytes: new TextEncoder().encode(parsed.jws),
    gstReceipt: input.gstReceipt,
    policyRequire: input.policyRequire,
    issuedAt: input.issuedAt,
    expiresAt: input.expiresAt ?? null,
  });
}

export interface VerifyImageTemporalInput {
  /** JWS exacto cuyo hash está ligado al sidecar temporal. */
  jws: string;
  temporalSidecar: unknown;
  gstReceipt: Uint8Array;
  anchorProof: Uint8Array | null;
  trustedRoots: TrustedRoots;
  tcjTable: TcjTable;
  policy: AdapterTemporalPolicy;
  evaluationTimeUtc: UnixInstant;
  /** Estado del contentHash de verify-remote: "match" | "mismatch" | "not_checked". */
  contentHashStatus?: ContentHashStatus;
}

export interface ImageTemporalVerifyResult {
  temporal: TemporalResult;
  /** true solo si contentHash.status === "match"; con not_checked es false. */
  bytesVerified: boolean;
}

/**
 * Verifica el sidecar temporal del JWS. Fail-closed: cualquier divergencia
 * del artefacto, recibo o ancla produce accepted:false; una ancla inválida
 * nunca se ignora aunque la política sea require:"sealed" (eso lo impone el
 * verificador subyacente).
 */
export async function verifyImageTemporal(input: VerifyImageTemporalInput): Promise<ImageTemporalVerifyResult> {
  const temporal = await verifyArtifactTemporal({
    sidecar: input.temporalSidecar,
    artifactBytes: new TextEncoder().encode(input.jws),
    gstReceipt: input.gstReceipt,
    anchorProof: input.anchorProof,
    trustedRoots: input.trustedRoots,
    tcjTable: input.tcjTable,
    policy: input.policy,
    evaluationTimeUtc: input.evaluationTimeUtc,
  });
  return { temporal, bytesVerified: input.contentHashStatus === "match" };
}

export type { CloudImageSidecar };
