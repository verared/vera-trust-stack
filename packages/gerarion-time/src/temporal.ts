// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 verared contributors
import type { IssuerRoot, P2Code, TemporalPolicy, TemporalResult, VerifyTemporalArgs, WitnessRoot } from "./anchor.js";
import { verifyGstV2Offline } from "./gst-v2.js";
import { computeGstAnchorNonce, parseGstReceipt } from "./binding.js";
import { validateTcjTable, unixToTcjValue } from "./tcj.js";
import { verifyRoughtime } from "./roughtime.js";
import { bytes, checkAbort, checkKeyWindow, compare, equalBytes, errorData, exactKeys, fail, hex, own, plain, snapshot, text, validateKeyWindow } from "./p2-util.js";

function validatePolicy(policy: TemporalPolicy): void {
  plain(policy, "UNSUPPORTED_PROFILE");
  exactKeys(policy, ["id", "require", "bindingProfile", "witnessProfile", "allowedTableDigest", "allowedWitnessIds", "maxRadiusSeconds", "maxAnchorAgeSeconds"], "UNSUPPORTED_PROFILE");
  text(policy.id, "UNSUPPORTED_PROFILE");
  if (!["sealed", "anchored"].includes(policy.require)) fail("UNSUPPORTED_PROFILE");
  if (policy.bindingProfile !== "gst-v2-jcs-sha256/1") fail("BINDING_PROFILE_UNSUPPORTED");
  if (policy.witnessProfile !== "gusroughtime-001") fail("WITNESS_PROFILE_UNSUPPORTED");
  if (typeof policy.allowedTableDigest !== "string" || policy.allowedTableDigest.length !== 71 || !/^sha256:[0-9a-f]{64}$/.test(policy.allowedTableDigest) ||
      !Number.isSafeInteger(policy.maxRadiusSeconds) || policy.maxRadiusSeconds < 0 ||
      (policy.maxAnchorAgeSeconds !== null && (!Number.isSafeInteger(policy.maxAnchorAgeSeconds) || policy.maxAnchorAgeSeconds < 0)) ||
      !Array.isArray(policy.allowedWitnessIds) || policy.allowedWitnessIds.length > 128 ||
      new Set(policy.allowedWitnessIds).size !== policy.allowedWitnessIds.length) fail("UNSUPPORTED_PROFILE");
  for (const id of policy.allowedWitnessIds) text(id, "UNSUPPORTED_PROFILE");
}
function validateRoots(issuers: readonly IssuerRoot[], witnesses: readonly WitnessRoot[]): void {
  if (!Array.isArray(issuers) || issuers.length > 128) fail("ISSUER_NOT_TRUSTED");
  if (!Array.isArray(witnesses) || witnesses.length > 128) fail("WITNESS_NOT_TRUSTED");
  const identities = new Set<string>(); const witnessIds = new Set<string>(); const witnessKeys = new Set<string>();
  for (const root of issuers) {
    plain(root, "ISSUER_NOT_TRUSTED");
    exactKeys(root, ["issuer", "kid", "ed25519", "mldsa", "allowedMlDsaLevels", "validFrom", "validUntil", "revokedAt"], "ISSUER_NOT_TRUSTED");
    text(root.issuer, "ISSUER_NOT_TRUSTED"); text(root.kid, "ISSUER_NOT_TRUSTED");
    const key = JSON.stringify([root.issuer, root.kid]);
    if (identities.has(key)) fail("ISSUER_NOT_TRUSTED"); identities.add(key);
    if (typeof root.ed25519 !== "string" || root.ed25519.length !== 64 || /[^0-9a-f]/i.test(root.ed25519) ||
        typeof root.mldsa !== "string" || ![2624, 3904, 5184].includes(root.mldsa.length) || /[^0-9a-f]/i.test(root.mldsa) ||
        (root.allowedMlDsaLevels !== undefined && (!Array.isArray(root.allowedMlDsaLevels) ||
          root.allowedMlDsaLevels.some((l: unknown) => typeof l !== "string" || !["ML-DSA-44", "ML-DSA-65", "ML-DSA-87"].includes(l))))) fail("ISSUER_NOT_TRUSTED");
    try { validateKeyWindow(root); } catch { fail("KEY_WINDOW_UNPROVEN"); }
  }
  for (const root of witnesses) {
    plain(root, "WITNESS_NOT_TRUSTED");
    exactKeys(root, ["id", "ed25519PublicKey", "validFrom", "validUntil", "revokedAt"], "WITNESS_NOT_TRUSTED");
    text(root.id, "WITNESS_NOT_TRUSTED");
    if (!(root.ed25519PublicKey instanceof Uint8Array) || root.ed25519PublicKey.length !== 32) fail("WITNESS_NOT_TRUSTED");
    const key = hex(root.ed25519PublicKey);
    if (witnessIds.has(root.id) || witnessKeys.has(key)) fail("WITNESS_NOT_TRUSTED");
    witnessIds.add(root.id); witnessKeys.add(key);
    try { validateKeyWindow(root); } catch { fail("KEY_WINDOW_UNPROVEN"); }
  }
}
function unpromoted(policyId: string, code: P2Code, reason: string, sealed: boolean, accepted = false): TemporalResult {
  const base = { policyId, code, reason, replay: "not_checked" as const, anchored: false as const,
    overall_trusted: false as const, clock_state: "UNKNOWN" as const };
  if (sealed) return { ...base, verdict: "sealed", sealed: true, accepted };
  const failure = code === "ML_DSA_UNAVAILABLE" || code === "UNSUPPORTED_PROFILE" || code === "BINDING_PROFILE_UNSUPPORTED" || code === "WITNESS_PROFILE_UNSUPPORTED" ? "unsupported" :
    code === "UNAVAILABLE" || code === "ABORTED" ? "unavailable" : "invalid";
  return { ...base, verdict: "unverified", sealed: false, accepted: false, failure };
}

export async function verifyTemporalReceiptV2(args: VerifyTemporalArgs): Promise<TemporalResult> {
  let sealed = false;
  let policyId = "";
  try {
    const raw = plain(args, "UNSUPPORTED_PROFILE");
    exactKeys(raw, ["gstReceipt", "expectedEventHash", "anchorProof", "expectedNonce", "trustedRoots", "tcjTable", "policy", "evaluationTimeUtc", "signal"], "UNSUPPORTED_PROFILE");
    const signal = own(raw, "signal", "UNSUPPORTED_PROFILE") as AbortSignal | undefined;
    checkAbort(signal);
    // AbortSignal is the sole live object. Every other input is captured before the first await.
    const data: Record<string, unknown> = Object.create(null);
    for (const key of ["gstReceipt", "expectedEventHash", "anchorProof", "expectedNonce", "trustedRoots", "tcjTable", "policy", "evaluationTimeUtc"]) {
      data[key] = own(raw, key, "UNSUPPORTED_PROFILE");
    }
    if (!(data.gstReceipt instanceof Uint8Array) || data.gstReceipt.length > 65536) fail("INVALID_GST");
    const input = snapshot(data) as unknown as VerifyTemporalArgs;
    validatePolicy(input.policy); policyId = input.policy.id;
    plain(input.trustedRoots, "ISSUER_NOT_TRUSTED");
    exactKeys(input.trustedRoots, ["issuers", "witnesses"], "ISSUER_NOT_TRUSTED");
    validateRoots(input.trustedRoots.issuers, input.trustedRoots.witnesses);
    const env = parseGstReceipt(input.gstReceipt);
    const matches = input.trustedRoots.issuers.filter((r) => r.issuer === env.issuer && r.kid === env.kid);
    if (matches.length !== 1) fail("ISSUER_NOT_TRUSTED");
    const issuer = matches[0]!;
    const event = { seconds: BigInt(env.ins as number), nanos: env.nanos as number };
    checkKeyWindow(issuer, event);
    const authorized = Object.create(null);
    authorized[issuer.issuer] = { ed25519: issuer.ed25519, mldsa: issuer.mldsa,
      ...(issuer.allowedMlDsaLevels !== undefined ? { allowedMlDsaLevels: issuer.allowedMlDsaLevels } : {}) };
    const gst = await verifyGstV2Offline(env, input.expectedEventHash, { trustedIssuers: authorized });
    checkAbort(signal);
    if (!gst.sealed) {
      const code: P2Code = gst.code === "ML_DSA_UNAVAILABLE" ? "ML_DSA_UNAVAILABLE" :
        gst.code === "EVENT_HASH_MISMATCH" ? "EVENT_HASH_MISMATCH" : gst.code === "KEY_NOT_AUTHORIZED" ? "ISSUER_NOT_TRUSTED" : "INVALID_GST";
      return unpromoted(policyId, code, gst.reason, false);
    }
    sealed = true;
    const table = await validateTcjTable(input.tcjTable, input.policy.allowedTableDigest);
    checkAbort(signal);
    const evaluation = unixToTcjValue(input.evaluationTimeUtc, table);
    const nonce = await computeGstAnchorNonce(input.gstReceipt);
    checkAbort(signal);
    if (input.expectedNonce !== null && (!(input.expectedNonce instanceof Uint8Array) ||
        input.expectedNonce.length !== 32 || !equalBytes(input.expectedNonce, nonce))) fail("NONCE_MISMATCH");
    if (input.anchorProof === null) return unpromoted(policyId, input.policy.require === "sealed" ? "SEALED_ONLY" : "ANCHOR_REQUIRED",
      "no external anchor supplied", true, input.policy.require === "sealed");
    if (input.expectedNonce === null) fail("NONCE_MISMATCH", "an anchor requires an independently supplied expected nonce");
    const proof = bytes(input.anchorProof);
    const verified = await verifyRoughtime(proof, nonce, input.trustedRoots.witnesses, input.policy, table);
    checkAbort(signal);
    const witness = input.trustedRoots.witnesses.find((root) => root.id === verified.witnessId)!;
    if (witness.revokedAt && compare(evaluation, witness.revokedAt) >= 0) fail("KEY_REVOKED", "witness revoked at evaluation time");
    if (compare(event, verified.window.upper) > 0 || compare(verified.window.lower, evaluation) > 0) fail("ANCHOR_WINDOW_MISMATCH");
    // A post-expiry/post-revocation witness cannot justify a pre-cutoff historical claim by ts alone.
    checkKeyWindow(issuer, event, verified.window.upper);
    if (input.policy.maxAnchorAgeSeconds !== null) {
      const ageNs = (evaluation.seconds - verified.window.lower.seconds) * 1000000000n + BigInt(evaluation.nanos - verified.window.lower.nanos);
      if (ageNs > BigInt(input.policy.maxAnchorAgeSeconds) * 1000000000n) fail("ANCHOR_WINDOW_MISMATCH", "anchor exceeds maxAnchorAgeSeconds");
    }
    return { verdict: "anchored", sealed: true, anchored: true, overall_trusted: true, accepted: true,
      clock_state: "VERIFIED", source: "witness-window", policyId, code: "ANCHOR_VERIFIED", reason: "verified witness upper existence bound",
      replay: "not_checked", witnessId: verified.witnessId, window: verified.window,
      receiptDigest: `sha256:${hex(nonce)}`, tableDigest: table.digest };
  } catch (error) {
    const { code, reason } = errorData(error, "UNSUPPORTED_PROFILE");
    return unpromoted(policyId, code, reason, sealed);
  }
}
