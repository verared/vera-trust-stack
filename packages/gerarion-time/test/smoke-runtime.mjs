// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 verared contributors
// Smoke multi-runtime del paquete: verifica un recibo GST v2 real con el
// núcleo embebido + verificador híbrido. 100% Web-API puro (sin node:*),
// así que corre igual en Node, Deno y Cloudflare Workers (workerd).
import { envelope, eventHash, trustedIssuers } from "./fixtures/gst-v2-receipt.mjs";
import { createTemporalArgs, nonceHex, proof } from "./fixtures/temporal-receipt.mjs";

export async function runSmoke(api) {
  const { verifyGstV2Offline, quickVerify, computeGstAnchorNonce, verifyTemporalReceiptV2, unixToTcjChecked, tcjToUnixChecked } = api;
  if (!quickVerify("2031DY-03-08-T-09:30:00-SC-TCJ+0")) {
    throw new Error("núcleo embebido: quickVerify falló");
  }
  const result = await verifyGstV2Offline(envelope, eventHash, { trustedIssuers });
  if (result.verdict !== "sealed" || !result.sealed) {
    throw new Error(`verificación GST v2 inesperada: ${result.code} ${result.reason}`);
  }
  if (result.anchored !== false || result.overall_trusted !== false || result.clock_state !== "UNKNOWN") {
    throw new Error("offline verification cannot promote temporal trust");
  }
  const bytes = new TextEncoder().encode(JSON.stringify(envelope));
  if (!(await verifyGstV2Offline(bytes, eventHash, { trustedIssuers })).sealed) throw new Error("UTF-8 receipt failed");
  for (const input of [new Uint8Array([0xc3, 0x28]), '\ufeff{}', '{"seq":0,"\\u0073eq":1}', { ...envelope, seq: -1 }]) {
    const rejected = await verifyGstV2Offline(input, eventHash, { trustedIssuers });
    if (rejected.sealed || rejected.anchored || rejected.overall_trusted || rejected.clock_state !== "UNKNOWN") throw new Error("hostile input was promoted");
  }
  const args = createTemporalArgs();
  const nonce = await computeGstAnchorNonce(args.gstReceipt);
  if (Array.from(nonce, (b) => b.toString(16).padStart(2, "0")).join("") !== nonceHex || !nonce.includes(0x0a)) throw new Error("binding nonce parity failed");
  const anchored = await verifyTemporalReceiptV2(args);
  if (anchored.verdict !== "anchored" || !anchored.accepted || !anchored.overall_trusted || anchored.clock_state !== "VERIFIED") throw new Error(`anchor verification failed: ${anchored.code}`);
  const tcj = await unixToTcjChecked(args.evaluationTimeUtc, args.tcjTable, args.policy.allowedTableDigest);
  if (!tcj.ok) throw new Error(`TCJ conversion failed: ${tcj.code}`);
  const utc = await tcjToUnixChecked(tcj.value, args.tcjTable, args.policy.allowedTableDigest);
  if (!utc.ok || utc.value.unixSeconds !== args.evaluationTimeUtc.unixSeconds) throw new Error("TCJ roundtrip failed");
  const future = await unixToTcjChecked({ unixSeconds: 1809129601n, nanos: 0 }, args.tcjTable, args.policy.allowedTableDigest);
  if (future.ok || future.code !== "TABLE_EXTRAPOLATED") throw new Error("extrapolation was accepted");
  const lax = createTemporalArgs(); lax.policy.require = "sealed";
  lax.anchorProof = new TextEncoder().encode(JSON.stringify({ ...proof, sig_b64: "A".repeat(86) + "==" }));
  const invalid = await verifyTemporalReceiptV2(lax);
  if (invalid.accepted || invalid.overall_trusted || invalid.code !== "INVALID_ANCHOR") throw new Error("invalid anchor was silently ignored");
  args.anchorProof = null; args.expectedNonce = null;
  const missing = await verifyTemporalReceiptV2(args);
  if (missing.accepted || missing.overall_trusted || missing.code !== "ANCHOR_REQUIRED") throw new Error("missing anchor was accepted");
  return { ...result, anchoredVerified: true };
}
