// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 verared contributors
import type { TcjTable, TcjWindow, TemporalPolicy, WitnessRoot } from "./anchor.js";
import { readJsonInput } from "./json-input.js";
import { bytes, checkKeyWindow, equalBytes, errorData, exactKeys, fail, plain, seconds } from "./p2-util.js";
import { unixToTcjValue } from "./tcj.js";

function base64(value: unknown, size?: number): Uint8Array {
  if (typeof value !== "string" || !value.length || value.length > 65536 || value.length % 4 !== 0 ||
      !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) return fail("INVALID_ANCHOR");
  const binary = atob(value);
  if (btoa(binary) !== value || (size !== undefined && binary.length !== size)) return fail("INVALID_ANCHOR");
  return Uint8Array.from(binary, (c) => c.charCodeAt(0));
}

/** Internal verifier: table, policy, roots and nonce are independently validated/snapshotted by temporal.ts. */
export async function verifyRoughtime(
  input: Uint8Array, expectedNonce: Uint8Array, roots: readonly WitnessRoot[],
  policy: TemporalPolicy, table: TcjTable,
): Promise<{ witnessId: string; window: TcjWindow }> {
  try { return await verifyProof(input, expectedNonce, roots, policy, table); }
  catch (error) { const { code, reason } = errorData(error, "INVALID_ANCHOR"); return fail(code, reason); }
}

async function verifyProof(
  input: Uint8Array, expectedNonce: Uint8Array, roots: readonly WitnessRoot[],
  policy: TemporalPolicy, table: TcjTable,
): Promise<{ witnessId: string; window: TcjWindow }> {
  const proof = plain(readJsonInput(input, 65536, 8), "INVALID_ANCHOR");
  exactKeys(proof, ["type", "midpoint_rfc3339", "radius_s", "pubkey_b64", "signed_b64", "sig_b64"], "INVALID_ANCHOR");
  if (proof.type !== "gusroughtime-001") return fail("WITNESS_PROFILE_UNSUPPORTED");
  const midpoint = proof.midpoint_rfc3339;
  const radius = proof.radius_s;
  if (typeof midpoint !== "string" || midpoint.length !== 20 || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(midpoint)) return fail("INVALID_ANCHOR");
  if (typeof radius !== "number" || !Number.isSafeInteger(radius) || radius < 0) return fail("INVALID_ANCHOR");
  if (radius > policy.maxRadiusSeconds) return fail("UNCERTAINTY_EXCEEDED");
  const date = new Date(midpoint);
  if (!Number.isFinite(date.getTime()) || date.toISOString() !== midpoint.slice(0, -1) + ".000Z") return fail("INVALID_ANCHOR");
  const publicKey = base64(proof.pubkey_b64, 32);
  const signed = base64(proof.signed_b64);
  const signature = base64(proof.sig_b64, 64);
  const candidates = roots.filter((root) => policy.allowedWitnessIds.includes(root.id) && equalBytes(root.ed25519PublicKey, publicKey));
  if (candidates.length !== 1) return fail("WITNESS_NOT_TRUSTED");
  const root = candidates[0]!;
  let valid = false;
  try {
    const key = await crypto.subtle.importKey("raw", root.ed25519PublicKey as BufferSource, { name: "Ed25519" }, false, ["verify"]);
    valid = await crypto.subtle.verify("Ed25519", key, signature as BufferSource, signed as BufferSource);
  } catch { return fail("INVALID_ANCHOR", "witness signature/backend failure"); }
  if (!valid) return fail("INVALID_ANCHOR", "invalid witness signature");
  const prefix = new TextEncoder().encode("GUS-ROUGH-TIME\n");
  const suffix = new TextEncoder().encode(`\n${midpoint}\n${radius}\n`);
  if (signed.length !== prefix.length + 32 + suffix.length) return fail("INVALID_ANCHOR");
  const actualNonce = signed.slice(prefix.length, prefix.length + 32);
  if (!equalBytes(signed.slice(0, prefix.length), prefix) || !equalBytes(signed.slice(prefix.length + 32), suffix)) return fail("INVALID_ANCHOR", "signed bytes differ from proof fields");
  if (!equalBytes(actualNonce, bytes(expectedNonce, 32))) return fail("NONCE_MISMATCH");
  const mid = unixToTcjValue({ unixSeconds: BigInt(date.getTime() / 1000), nanos: 0 }, table);
  const window: TcjWindow = {
    lower: { seconds: seconds(mid.seconds - BigInt(radius)), nanos: 0 },
    upper: { seconds: seconds(mid.seconds + BigInt(radius)), nanos: 0 },
  };
  const horizon = unixToTcjValue({ unixSeconds: table.validUntilUnixSeconds, nanos: 0 }, table);
  if (window.upper.seconds > horizon.seconds) return fail("TABLE_EXTRAPOLATED");
  checkKeyWindow(root, window.lower, window.upper);
  return { witnessId: root.id, window };
}
