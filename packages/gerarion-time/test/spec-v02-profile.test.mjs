// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 verared contributors
// Paridad con el perfil temporal v0.2 del spec (vera-trust-spec, draft):
// nombres de perfil fijados y códigos esperados de los vectores tv-01..tv-06,
// incrustados aquí a propósito para no acoplar rutas externas al paquete npm.
import { test } from "node:test";
import assert from "node:assert/strict";
import { verifyTemporalReceiptV2 } from "../dist/index.js";
import { createTemporalArgs, referenceTable } from "./fixtures/temporal-receipt.mjs";

function rejected(result) {
  assert.equal(result.accepted, false);
  assert.equal(result.anchored, false);
  assert.equal(result.overall_trusted, false);
  assert.equal(result.clock_state, "UNKNOWN");
}

test("spec v0.2: tv-01 sealed y tv-02 anchored (nombres de perfil gst-v2-jcs-sha256/1 + gusroughtime-001)", async () => {
  const sealedArgs = createTemporalArgs();
  sealedArgs.policy.require = "sealed";
  sealedArgs.anchorProof = null;
  sealedArgs.expectedNonce = null;
  const sealed = await verifyTemporalReceiptV2(sealedArgs);
  assert.equal(sealed.verdict, "sealed");
  assert.equal(sealed.sealed, true);
  assert.equal(sealed.accepted, true);
  assert.equal(sealed.overall_trusted, false);
  assert.equal(sealed.clock_state, "UNKNOWN");

  const anchored = await verifyTemporalReceiptV2(createTemporalArgs());
  assert.equal(anchored.verdict, "anchored");
  assert.equal(anchored.accepted, true);
  assert.equal(anchored.overall_trusted, true);
  assert.equal(anchored.clock_state, "VERIFIED");
  assert.equal(anchored.source, "witness-window");
});

test("spec v0.2: tv-03 bindingProfile incorrecto -> BINDING_PROFILE_UNSUPPORTED fail-closed", async () => {
  const args = createTemporalArgs();
  args.policy.bindingProfile = "gst-v2-jcs-sha256/2";
  const result = await verifyTemporalReceiptV2(args);
  rejected(result);
  assert.equal(result.verdict, "unverified");
  assert.equal(result.failure, "unsupported");
  assert.equal(result.code, "BINDING_PROFILE_UNSUPPORTED");

  const witnessArgs = createTemporalArgs();
  witnessArgs.policy.witnessProfile = "udp-roughtime-raw";
  const w = await verifyTemporalReceiptV2(witnessArgs);
  rejected(w);
  assert.equal(w.code, "WITNESS_PROFILE_UNSUPPORTED");
  assert.equal(w.failure, "unsupported");
});

test("spec v0.2: tv-04 require anchored sin ancla -> ANCHOR_REQUIRED (sin degradación silenciosa)", async () => {
  const args = createTemporalArgs();
  args.anchorProof = null;
  args.expectedNonce = null;
  const result = await verifyTemporalReceiptV2(args);
  rejected(result);
  assert.equal(result.verdict, "sealed");
  assert.equal(result.code, "ANCHOR_REQUIRED");
});

test("spec v0.2: tv-05 nonce del testigo no coincide -> NONCE_MISMATCH", async () => {
  const args = createTemporalArgs();
  args.expectedNonce = new Uint8Array(32);
  const result = await verifyTemporalReceiptV2(args);
  rejected(result);
  assert.equal(result.code, "NONCE_MISMATCH");
});

test("spec v0.2: tv-06 evaluación más allá del horizonte TCJ -> TABLE_EXTRAPOLATED", async () => {
  const args = createTemporalArgs();
  args.evaluationTimeUtc = { unixSeconds: referenceTable.validUntilUnixSeconds + 1n, nanos: 0 };
  const result = await verifyTemporalReceiptV2(args);
  rejected(result);
  assert.equal(result.code, "TABLE_EXTRAPOLATED");
});
