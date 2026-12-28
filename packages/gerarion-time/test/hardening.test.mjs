// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 verared contributors
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { verifyGstV2Offline, setMlDsaLoaderForTests } from "../dist/index.js";
import { jcsSerialize, JcsError } from "../dist/jcs.js";
import { envelope, eventHash, trustedIssuers } from "./fixtures/gst-v2-receipt.mjs";

const oracle = fileURLToPath(new URL("./hardening-reference.py", import.meta.url));
function python(args = [], input) {
  return JSON.parse(execFileSync(process.env.GERARION_PYTHON || "python3", [oracle, ...args], {
    encoding: "utf8", input: input && JSON.stringify(input), maxBuffer: 4 * 1024 * 1024,
  }));
}
const options = { trustedIssuers };
function denied(r) {
  assert.equal(r.sealed, false);
  assert.equal(r.anchored, false);
  assert.equal(r.overall_trusted, false);
  assert.equal(r.clock_state, "UNKNOWN");
  assert.ok(r.code && r.reason);
}

test("JCS Number, keys and values agree with the Python integer/Unicode oracle", () => {
  const inputs = ['9007199254740991', '-9007199254740991', '9007199254740992', '-9007199254740992',
    '0.1', '{"é":"😀","a":[true,null]}', '"\\ud800"', '{"\\udfff":1}',
    'NaN', 'Infinity', '-Infinity'];
  const results = python(["jcs"], inputs);
  for (const [i, text] of inputs.entries()) {
    let value;
    try { value = JSON.parse(text); } catch { value = Number(text); }
    if (results[i].ok) assert.equal(Buffer.from(jcsSerialize(value)).toString("hex"), results[i].hex);
    else assert.throws(() => jcsSerialize(value), JcsError);
  }
  for (const n of [2 ** 53, -(2 ** 53), Number.MAX_SAFE_INTEGER + 1, NaN, Infinity, -Infinity]) {
    assert.throws(() => jcsSerialize({ n }), JcsError);
  }
  assert.throws(() => jcsSerialize({ "\ud800": "ok" }), JcsError);
  assert.throws(() => jcsSerialize({ ok: "\udfff" }), JcsError);
  // Python retains the exponent token's float type; JS has only Number.
  assert.equal(python(["jcs"], ["1e21"])[0].ok, true);
  assert.throws(() => jcsSerialize(JSON.parse("1e21")), JcsError);
});

test("resigned descriptor/schema mutations have the same rejection verdict as Python v2", async () => {
  const fx = python();
  for (const row of fx.cases) {
    const r = await verifyGstV2Offline(row.envelope, fx.eventHash, { trustedIssuers: fx.trustedIssuers });
    assert.equal(r.sealed, row.accepted, `${row.name}: ${r.code} ${r.reason}`);
    assert.equal(r.anchored, false);
    assert.equal(r.overall_trusted, false);
    if (!row.accepted) denied(r);
    else assert.equal((await verifyGstV2Offline(JSON.stringify(row.envelope), fx.eventHash,
      { trustedIssuers: fx.trustedIssuers })).sealed, true, `${row.name}: serialized input`);
  }
  // Explicitly record the stricter admission edges instead of claiming false Python equivalence.
  for (const row of fx.strictCases) {
    assert.equal(row.pythonAccepted, true, row.name);
    denied(await verifyGstV2Offline(row.envelope, fx.eventHash, { trustedIssuers: fx.trustedIssuers }));
  }
  const base = fx.cases[0].envelope;
  const nonce = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(jcsSerialize(base)));
  assert.equal(Buffer.from(nonce).toString("hex"), fx.bindingNonceHex);
  const altered = structuredClone(base); altered.sigs.sigs.ed25519 = "00".repeat(64);
  const changed = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(jcsSerialize(altered)));
  assert.notEqual(Buffer.from(changed).toString("hex"), fx.bindingNonceHex);
});

test("valid objects, frozen objects, strings and UTF-8 bytes retain sealed semantics", async () => {
  for (const input of [envelope, Object.freeze(structuredClone(envelope)), JSON.stringify(envelope), new TextEncoder().encode(JSON.stringify(envelope))]) {
    const r = await verifyGstV2Offline(input, eventHash, options);
    assert.equal(r.verdict, "sealed", `${r.code}: ${r.reason}`);
    assert.equal(r.anchored, false);
    assert.equal(r.overall_trusted, false);
    assert.equal(r.clock_state, "UNKNOWN");
  }
});

test("hostile JSON/objects and options never escape the structured boundary", async () => {
  const cycle = {}; cycle.self = cycle;
  let getterCalls = 0;
  const getter = { get ts() { getterCalls++; throw new Error("getter executed"); } };
  const hostileProxy = new Proxy({}, { ownKeys() { throw new Error("trap"); } });
  const forgedError = new Proxy({}, { ownKeys() { throw Object.create(JcsError.prototype); } });
  const unreadableError = new Proxy({}, { ownKeys() {
    throw new Proxy({}, { getPrototypeOf() { throw new Error("unreadable thrown value"); } });
  } });
  const inputs = [null, [], 1n, cycle, getter, hostileProxy, forgedError, unreadableError, Object.create({ contaminated: true }),
    new Uint8Array([0xc3, 0x28]), new Uint8Array([0xef, 0xbb, 0xbf, 0x7b, 0x7d]),
    '\ufeff{}', '{', '{"seq":0,"seq":1}', '{"seq":0,"\\u0073eq":1}',
    '{"x":"\\ud800"}', '{"\\udfff":0}', '{"n":1e400}',
    '['.repeat(70) + '0' + ']'.repeat(70), ' '.repeat(65537),
    { toJSON() { throw new Error("must not invoke toJSON"); } },
    { ...envelope, ins: 2 ** 53 }, { ...envelope, seq: Infinity },
    { ...envelope, pub_pqc: "z".repeat(3904) },
    { ...envelope, sigs: { ...envelope.sigs, sig_b64: "AAAA==" } },
    { ...envelope, alg_unknown: "ED25519" },
  ];
  for (const input of inputs) denied(await verifyGstV2Offline(input, eventHash, options));
  assert.equal(getterCalls, 0);
  for (const opt of [null, Infinity, NaN, -1, 0, { maxBytes: null }, { maxDepth: null }, { maxBytes: 1024 * 1024 + 1 }, { maxDepth: 65 }, { maxDepth: NaN }, getter, { get trustedIssuers() { throw new Error("policy getter"); } }]) {
    denied(await verifyGstV2Offline(envelope, eventHash, opt));
  }
  const inheritedPolicy = Object.create({ [envelope.issuer]: trustedIssuers[envelope.issuer] });
  denied(await verifyGstV2Offline(envelope, eventHash, { trustedIssuers: inheritedPolicy }));
  denied(await verifyGstV2Offline(envelope, eventHash, { trustedIssuers: {
    [envelope.issuer]: { ...trustedIssuers[envelope.issuer], allowedMlDsaLevels: "ML-DSA-65" },
  } }));
  const newlineHex = structuredClone(envelope);
  newlineHex.sigs.sigs.ed25519 = newlineHex.sigs.sigs.ed25519.slice(0, -1) + "\n";
  const badHex = await verifyGstV2Offline(newlineHex, eventHash, options);
  denied(badHex); assert.equal(badHex.code, "INVALID_ENCODING");
});

test("byte and depth bounds are enforced at the boundary, not only after parsing", async () => {
  const bytes = new TextEncoder().encode(JSON.stringify(envelope));
  assert.equal((await verifyGstV2Offline(bytes, eventHash, { ...options, maxBytes: bytes.length })).sealed, true);
  denied(await verifyGstV2Offline(bytes, eventHash, { ...options, maxBytes: bytes.length - 1 }));
  const tooDeep = await verifyGstV2Offline(envelope, eventHash, { ...options, maxDepth: 2 });
  assert.equal(tooDeep.code, "JSON_DEPTH_EXCEEDED"); denied(tooDeep);
  const hugeSparse = []; hugeSparse.length = 2 ** 32 - 1;
  denied(await verifyGstV2Offline(hugeSparse, eventHash, options));
});

test("snapshot before await and explicit PQC loader/backend failures remain fail-closed", async () => {
  const input = structuredClone(envelope);
  const pending = verifyGstV2Offline(input, eventHash, options);
  input.sigs.sigs.ed25519 = "00".repeat(64);
  assert.equal((await pending).sealed, true);
  try {
    setMlDsaLoaderForTests(async () => { throw new Error("offline backend"); });
    const unavailable = await verifyGstV2Offline(envelope, eventHash, options);
    denied(unavailable); assert.equal(unavailable.verdict, "unsupported");
    setMlDsaLoaderForTests(async () => ({ ml_dsa65: { verify() { throw new Error("malformed backend input"); } } }));
    denied(await verifyGstV2Offline(envelope, eventHash, options));
  } finally { setMlDsaLoaderForTests(null); }
});
