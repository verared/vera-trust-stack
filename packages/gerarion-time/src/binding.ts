// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 verared contributors
import { readJsonInput } from "./json-input.js";
import { jcsSerialize } from "./jcs.js";
import { parse, canonicalOf, fromGerarion, instantFromParts } from "./core.mjs";
import { errorData, exactKeys, fail, P2Error, plain, sha256 } from "./p2-util.js";

/** Structural validation only: hashing a receipt never authorizes its embedded keys. */
export function parseGstReceipt(input: Uint8Array): Record<string, unknown> {
  try {
    if (!(input instanceof Uint8Array)) fail("INVALID_GST");
    const env = plain(readJsonInput(input, 65536, 32), "INVALID_GST");
    if (Object.hasOwn(env, "anchor")) fail("INVALID_GST", "binding profile forbids embedded anchor");
    for (const name of ["ts", "kid", "issuer", "policy_version", "kid_classical", "kid_pqc"]) {
      if (typeof env[name] !== "string" || !(env[name] as string).length) fail("INVALID_GST");
    }
    if (env.gst_version !== "2.0" || env.scale !== "TCJ" || env.alg_classical !== "ED25519" ||
        typeof env.alg_pqc !== "string" || !["ML-DSA-44", "ML-DSA-65", "ML-DSA-87"].includes(env.alg_pqc) ||
        env.alg !== `HYBRID-ED25519-${env.alg_pqc}`) fail("INVALID_GST");
    const descriptor = ["alg_classical", "alg_pqc", "kid_classical", "kid_pqc", "pub_classical", "pub_pqc"];
    if (Object.keys(env).some((k) => /^(alg|kid|pub)_/.test(k) && !descriptor.includes(k))) fail("INVALID_GST");
    if (typeof env.ins !== "number" || !Number.isSafeInteger(env.ins) || typeof env.seq !== "number" ||
        !Number.isSafeInteger(env.seq) || env.seq < 0 || typeof env.nanos !== "number" ||
        !Number.isInteger(env.nanos) || env.nanos < 0 || env.nanos > 999999999 ||
        typeof env.nonce !== "string" || env.nonce.length !== 32 || /[^0-9a-f]/.test(env.nonce)) fail("INVALID_GST");
    if (typeof env.event_hash !== "string" || ![71, 135].includes(env.event_hash.length) ||
        !/^(?:sha256:[0-9a-f]{64}|sha512:[0-9a-f]{128})$/.test(env.event_hash)) fail("INVALID_GST");
    const sigs = plain(env.sigs, "INVALID_GST"); exactKeys(sigs, ["alg", "sigs"], "INVALID_GST");
    const pair = plain(sigs.sigs, "INVALID_GST"); exactKeys(pair, ["ed25519", "mldsa"], "INVALID_GST");
    if (sigs.alg !== env.alg) fail("INVALID_GST");
    const lengths = { "ML-DSA-44": [1312, 2420], "ML-DSA-65": [1952, 3309], "ML-DSA-87": [2592, 4627] } as const;
    const [pubSize, sigSize] = lengths[env.alg_pqc as keyof typeof lengths];
    for (const [value, size] of [[env.pub_classical, 32], [env.pub_pqc, pubSize], [pair.ed25519, 64], [pair.mldsa, sigSize]] as const) {
      if (typeof value !== "string" || value.length !== size * 2 || /[^0-9a-f]/i.test(value)) fail("INVALID_GST");
    }
    const p = parse(env.ts as string);
    if (canonicalOf(p) !== env.ts || instantFromParts(fromGerarion(p.year, p.month, p.day).dayIndex,
      p.hour, p.minute, p.second, p.offsetSeconds) !== BigInt(env.ins)) fail("INVALID_GST");
    return env;
  } catch { return fail("INVALID_GST", "malformed GST/binding input"); }
}

export async function computeGstAnchorNonce(gstReceipt: Uint8Array): Promise<Uint8Array> {
  try {
    const env = parseGstReceipt(gstReceipt);
    return await sha256(new TextEncoder().encode(jcsSerialize(env, { maxBytes: 65536, maxDepth: 32 })));
  } catch (error) {
    const { code, reason } = errorData(error, "INVALID_GST");
    throw new P2Error(code, reason);
  }
}
