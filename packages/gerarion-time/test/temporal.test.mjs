// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 verared contributors
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { computeGstAnchorNonce, verifyTemporalReceiptV2, unixToTcjChecked, tcjToUnixChecked, setMlDsaLoaderForTests } from "../dist/index.js";
import { createTemporalArgs, encode, fromHex, gst, proof, referenceTable, tableDigest, nonceHex } from "./fixtures/temporal-receipt.mjs";
import { jcsSerialize } from "../dist/jcs.js";

function rejected(result, code) {
  assert.equal(result.accepted, false, JSON.stringify({ ...result, window: undefined }));
  assert.equal(result.anchored, false); assert.equal(result.overall_trusted, false); assert.equal(result.clock_state, "UNKNOWN");
  assert.ok(result.code && result.reason); if (code) assert.equal(result.code, code, result.reason);
}
function oracle() {
  return JSON.parse(execFileSync(process.env.GERARION_PYTHON || "python3", [fileURLToPath(new URL("./temporal-reference.py", import.meta.url))],
    { encoding: "utf8", maxBuffer: 8 * 1024 * 1024 }));
}

test("real Python GST/Roughtime vectors: nonce with newline, exact signed bytes and ±1 ns boundaries", async () => {
  const fx = oracle();
  assert.equal(fx.tableDigest, tableDigest); assert.equal(fx.nonceHex, nonceHex);
  assert.ok(fromHex(nonceHex).includes(0x0a));
  assert.equal(Buffer.from(atob(proof.signed_b64), "binary").toString("hex"), fx.signedHex);
  for (const vector of fx.vectors) {
    if (vector.name.startsWith("offset_")) {
      assert.equal(vector.pythonVerifierSealed, false);
      assert.match(vector.pythonReason, /offset TCJ fuera de rango/);
    } else assert.equal(vector.sealed, vector.pythonVerifierSealed);
    const args = createTemporalArgs(); args.gstReceipt = encode(vector.gst); args.anchorProof = encode(vector.anchorProof); args.expectedNonce = fromHex(vector.nonceHex);
    assert.equal(Buffer.from(await computeGstAnchorNonce(args.gstReceipt)).toString("hex"), vector.nonceHex);
    const result = await verifyTemporalReceiptV2(args);
    assert.equal(result.sealed, vector.sealed, vector.name);
    assert.equal(result.anchored, vector.anchored, `${vector.name}: ${result.code}`);
    assert.equal(result.accepted, vector.anchored);
    if (vector.anchored) {
      assert.equal(result.verdict, "anchored"); assert.equal(result.overall_trusted, true); assert.equal(result.clock_state, "VERIFIED");
      assert.equal(result.window.upper.seconds.toString(), fx.window[1]);
      assert.equal(result.receiptDigest, `sha256:${vector.nonceHex}`); assert.equal(result.tableDigest, tableDigest);
    } else rejected(result, "ANCHOR_WINDOW_MISMATCH");
  }
  const another = createTemporalArgs(); another.anchorProof = encode(fx.vectors.find((v) => v.name === "below_one_ns").anchorProof);
  rejected(await verifyTemporalReceiptV2(another), "NONCE_MISMATCH");
  for (const vector of fx.conversions) {
    const result = await unixToTcjChecked({ unixSeconds: BigInt(vector.unix), nanos: 0 }, referenceTable, tableDigest);
    if (vector.extrapolated) assert.deepEqual(result, { ok: false, code: "TABLE_EXTRAPOLATED" });
    else {
      assert.equal(result.ok, true); assert.equal(result.value.seconds.toString(), vector.tcj);
      const inverse = await tcjToUnixChecked(result.value, referenceTable, tableDigest);
      assert.equal(inverse.ok, true); assert.equal(inverse.value.unixSeconds.toString(), vector.unix);
    }
  }
  assert.deepEqual(await tcjToUnixChecked({ seconds: BigInt(fx.gap), nanos: 0 }, referenceTable, tableDigest), { ok: false, code: "UTC_GAP" });
});

test("nonce binding is canonical, includes signatures, excludes external sidecars and rejects hostile bytes", async () => {
  const base = await computeGstAnchorNonce(encode(gst));
  assert.deepEqual(await computeGstAnchorNonce(new TextEncoder().encode(JSON.stringify(gst, null, 2))), base);
  const changed = structuredClone(gst); changed.sigs.sigs.ed25519 = "00".repeat(64);
  assert.notDeepEqual(await computeGstAnchorNonce(encode(changed)), base);
  for (const input of [new Uint8Array([0xc3, 0x28]), new TextEncoder().encode('\ufeff{}'), encode({ ...gst, anchor: proof }),
    new TextEncoder().encode('{"seq":0,"\\u0073eq":1}'), new TextEncoder().encode('{"\\udfff":0}'), new TextEncoder().encode('{"x":"\\ud800"}'),
    new TextEncoder().encode('['.repeat(65) + '0' + ']'.repeat(65)),
    encode({ ...gst, seq: 2 ** 53 }), encode({ ...gst, ts: gst.ts.replace("TCJ+0", "TCJ+24:01") })]) {
    await assert.rejects(computeGstAnchorNonce(input), (e) => e.code === "INVALID_GST");
    const args = createTemporalArgs(); args.gstReceipt = input; rejected(await verifyTemporalReceiptV2(args));
  }
});

test("explicit roots, key windows, revocations, allowed witnesses and policy limits fail closed", async () => {
  const mutations = [
    ["ISSUER_NOT_TRUSTED", (a) => { a.trustedRoots.issuers = []; }],
    ["ISSUER_NOT_TRUSTED", (a) => { a.trustedRoots.issuers[0].kid = "other"; }],
    ["ISSUER_NOT_TRUSTED", (a) => { a.trustedRoots.issuers.push(structuredClone(a.trustedRoots.issuers[0])); }],
    ["WITNESS_NOT_TRUSTED", (a) => { a.trustedRoots.witnesses = []; }],
    ["WITNESS_NOT_TRUSTED", (a) => { a.policy.allowedWitnessIds = []; }],
    ["KEY_REVOKED", (a) => { a.trustedRoots.issuers[0].revokedAt = { seconds: BigInt(gst.ins), nanos: 0 }; }],
    ["KEY_REVOKED", (a) => { a.trustedRoots.witnesses[0].revokedAt = { seconds: 1n, nanos: 0 }; }],
    ["KEY_REVOKED", (a) => { a.trustedRoots.witnesses[0].revokedAt = { seconds: BigInt(gst.ins) + 1n, nanos: 0 }; }],
    ["KEY_WINDOW_UNPROVEN", (a) => { a.trustedRoots.issuers[0].validFrom = { seconds: BigInt(gst.ins) + 1n, nanos: 0 }; }],
    ["KEY_WINDOW_UNPROVEN", (a) => { a.trustedRoots.witnesses[0].validUntil = { seconds: BigInt(gst.ins) - 1n, nanos: 0 }; }],
    ["UNCERTAINTY_EXCEEDED", (a) => { a.policy.maxRadiusSeconds = 1; }],
    ["ANCHOR_WINDOW_MISMATCH", (a) => { a.policy.maxAnchorAgeSeconds = 0; }],
    ["BINDING_PROFILE_UNSUPPORTED", (a) => { a.policy.bindingProfile = "guess"; }],
    ["WITNESS_PROFILE_UNSUPPORTED", (a) => { a.policy.witnessProfile = "udp"; }],
    ["NONCE_MISMATCH", (a) => { a.expectedNonce[0] ^= 1; }],
    ["NONCE_MISMATCH", (a) => { a.expectedNonce = null; }],
    ["NONCE_MISMATCH", (a) => { a.expectedNonce = new Uint8Array(31); }],
    ["EVENT_HASH_MISMATCH", (a) => { a.expectedEventHash = "sha256:" + "cd".repeat(32); }],
    ["TABLE_UNTRUSTED", (a) => { a.tcjTable.digest = "sha256:" + "00".repeat(32); }],
  ];
  for (const [code, mutate] of mutations) {
    const args = createTemporalArgs(); mutate(args); rejected(await verifyTemporalReceiptV2(args), code);
  }
  const bounded = createTemporalArgs();
  bounded.trustedRoots.issuers[0].validFrom = { seconds: BigInt(gst.ins), nanos: 0 };
  bounded.trustedRoots.issuers[0].validUntil = { seconds: BigInt(gst.ins), nanos: 0 };
  bounded.trustedRoots.witnesses[0].validFrom = { seconds: BigInt(gst.ins) - 4n, nanos: 0 };
  bounded.trustedRoots.witnesses[0].validUntil = { seconds: BigInt(gst.ins), nanos: 0 };
  assert.equal((await verifyTemporalReceiptV2(bounded)).anchored, true);
  bounded.trustedRoots.witnesses[0].revokedAt = { seconds: BigInt(gst.ins), nanos: 0 };
  rejected(await verifyTemporalReceiptV2(bounded), "KEY_WINDOW_UNPROVEN");
  const freshness = createTemporalArgs(); freshness.policy.maxAnchorAgeSeconds = 34;
  assert.equal((await verifyTemporalReceiptV2(freshness)).anchored, true);
  freshness.evaluationTimeUtc.nanos = 1;
  rejected(await verifyTemporalReceiptV2(freshness), "ANCHOR_WINDOW_MISMATCH");
});

test("supplied bad anchors are never ignored by a sealed policy; no-anchor results are honest", async () => {
  const args = createTemporalArgs(); args.anchorProof = null; args.expectedNonce = null;
  const required = await verifyTemporalReceiptV2(args); rejected(required, "ANCHOR_REQUIRED"); assert.equal(required.verdict, "sealed");
  args.policy.require = "sealed";
  const sealed = await verifyTemporalReceiptV2(args); assert.equal(sealed.verdict, "sealed"); assert.equal(sealed.accepted, true); assert.equal(sealed.overall_trusted, false);
  for (const [name, value] of [["radius_s", -1], ["radius_s", "2"], ["radius_s", 1], ["midpoint_rfc3339", "2026-02-30T07:09:21Z"],
    ["midpoint_rfc3339", "2026-05-23T07:09:22Z"],
    ["midpoint_rfc3339", "2026-05-23T07:09:21Z\n"], ["pubkey_b64", proof.pubkey_b64 + "\n"],
    ["sig_b64", proof.sig_b64.slice(0, -2)], ["signed_b64", "!!!!"], ["type", "unregistered"]]) {
    const a = createTemporalArgs(); a.policy.require = "sealed"; a.anchorProof = encode({ ...proof, [name]: value });
    rejected(await verifyTemporalReceiptV2(a));
  }
  const a = createTemporalArgs(); a.policy.require = "sealed";
  a.anchorProof = encode({ ...proof, sig_b64: "A".repeat(86) + "==" });
  rejected(await verifyTemporalReceiptV2(a), "INVALID_ANCHOR");
  // S + L is a noncanonical Ed25519 signature even if the curve equation holds.
  const sig = Uint8Array.from(atob(proof.sig_b64), (c) => c.charCodeAt(0));
  let scalar = BigInt("0x" + Buffer.from(sig.slice(32)).reverse().toString("hex"));
  scalar += (1n << 252n) + 27742317777372353535851937790883648493n;
  for (let i = 32; i < 64; i++) { sig[i] = Number(scalar & 255n); scalar >>= 8n; }
  a.anchorProof = encode({ ...proof, sig_b64: Buffer.from(sig).toString("base64") });
  rejected(await verifyTemporalReceiptV2(a), "INVALID_ANCHOR");
  for (const anchorProof of [new Uint8Array([0xff]), new TextEncoder().encode('\ufeff{}'),
    new TextEncoder().encode('{"radius_s":0,"radius_s":2}'), encode({ ...proof, pubkey_b64: proof.pubkey_b64.slice(0, -2) + "9=" })]) {
    const a = createTemporalArgs(); a.anchorProof = anchorProof;
    rejected(await verifyTemporalReceiptV2(a), "INVALID_ANCHOR");
  }
});

test("aborts, exotic typed input, missing PQC and caller mutations cannot promote trust", async () => {
  const abort = new AbortController(); abort.abort();
  rejected(await verifyTemporalReceiptV2({ ...createTemporalArgs(), signal: abort.signal }), "ABORTED");
  for (const value of [null, {}, new Proxy({}, { getPrototypeOf() { throw new Error("trap"); } }),
    { get policy() { throw new Error("accessor"); } }]) rejected(await verifyTemporalReceiptV2(value));
  const args = createTemporalArgs(); const pending = verifyTemporalReceiptV2(args); args.trustedRoots.issuers.length = 0; args.expectedNonce.fill(0);
  assert.equal((await pending).anchored, true);
  const midAbort = new AbortController(); const call = verifyTemporalReceiptV2({ ...createTemporalArgs(), signal: midAbort.signal }); midAbort.abort();
  rejected(await call, "ABORTED");
  try {
    setMlDsaLoaderForTests(async () => null);
    rejected(await verifyTemporalReceiptV2(createTemporalArgs()), "ML_DSA_UNAVAILABLE");
  } finally { setMlDsaLoaderForTests(null); }
  const savedFetch = globalThis.fetch;
  globalThis.fetch = () => { throw new Error("offline verifier attempted network I/O"); };
  try { assert.equal((await verifyTemporalReceiptV2(createTemporalArgs())).anchored, true); }
  finally { globalThis.fetch = savedFetch; }
});

test("TCJ table shape, pinned digest, smear, nanos, conventions and exact horizon", async () => {
  const at = (unixSeconds, nanos = 0, table = referenceTable, digest = tableDigest) => unixToTcjChecked({ unixSeconds, nanos }, table, digest);
  assert.equal((await at(-378691201n)).convention, "proleptic-pre1958");
  assert.equal((await at(-1n)).convention, "conventional-1958-1971");
  assert.equal((await at(63072000n)).convention, "table");
  assert.equal((await at(1809129600n)).ok, true);
  for (const [sec, ns] of [[1809129601n, 0], [1809129600n, 1]]) assert.deepEqual(await at(sec, ns), { ok: false, code: "TABLE_EXTRAPOLATED" });
  for (const ns of [-1, 1e9, NaN, 0.5, "0"]) assert.deepEqual(await at(0n, ns), { ok: false, code: "INVALID_TIME" });
  assert.deepEqual(await at(0), { ok: false, code: "INVALID_TIME" });
  assert.deepEqual(await at(0n, 0, referenceTable, "sha256:" + "00".repeat(32)), { ok: false, code: "TABLE_UNTRUSTED" });
  for (const change of [(t) => { t.entries.reverse(); }, (t) => { t.entries[1].fromUnixSeconds = t.entries[0].fromUnixSeconds; },
    (t) => { t.smearPolicy = "UTC-SLS"; }, (t) => { t.entries[0].taiMinusUtcSeconds = "10"; }]) {
    const t = structuredClone(referenceTable); change(t);
    const wire = { id: t.id, smearPolicy: t.smearPolicy, validUntilUnixSeconds: t.validUntilUnixSeconds.toString(),
      entries: t.entries.map((e) => ({ fromUnixSeconds: e.fromUnixSeconds.toString(), taiMinusUtcSeconds: e.taiMinusUtcSeconds })) };
    // A malformed table must fail even when its own digest and the explicit pin agree.
    t.digest = `sha256:${Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(jcsSerialize(wire)))).toString("hex")}`;
    assert.deepEqual(await at(0n, 0, t, t.digest), { ok: false, code: "TABLE_UNTRUSTED" });
  }
  assert.deepEqual(await unixToTcjChecked({ unixSeconds: 0n, nanos: 0, smear: true }, referenceTable, tableDigest), { ok: false, code: "INVALID_TIME" });
  const negative = await tcjToUnixChecked({ seconds: -1n, nanos: 999999999 }, referenceTable, tableDigest);
  assert.equal(negative.ok, true);
  const back = await unixToTcjChecked(negative.value, referenceTable, tableDigest);
  assert.deepEqual(back.value, { seconds: -1n, nanos: 999999999 });
});
