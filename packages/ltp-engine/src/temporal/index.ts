// Apache-2.0. Portable opt-in diagnostic composition: no runtime core imports.
import { verifyApwTemporal, type VerifyApwTemporalInput, type TemporalResult } from "@verared/apw/temporal";
import type { LtpHandoff } from "../types";
import type { VerificationOutcome } from "../verification";

export type LocalTrustTemporalEvidence = Omit<VerifyApwTemporalInput, "subject" | "artifactBytes">;
export interface LocalTrustTemporalInput {
  /** Existing v0.1 outcome. Never promoted, replaced or modified by this adapter. */
  local: VerificationOutcome;
  /** Use the same handoff that produced local; exact bytes, not reserialized JSON. */
  handoff: Pick<LtpHandoff, "subject" | "packageBytes">;
  temporal?: LocalTrustTemporalEvidence;
}
export interface LocalTrustTemporalResult {
  local: VerificationOutcome;
  /** Complementary evidence only, never an access or reputation decision. */
  temporal: TemporalResult | null;
}
export async function diagnoseLocalTrustTemporal(input: LocalTrustTemporalInput): Promise<LocalTrustTemporalResult> {
  const temporal = input.temporal === undefined ? null : await verifyApwTemporal({
    ...input.temporal, subject: input.handoff.subject, artifactBytes: input.handoff.packageBytes,
  });
  return { local: input.local, temporal };
}
