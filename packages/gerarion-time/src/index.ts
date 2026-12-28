// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 verared contributors
/**
 * @verared/gerarion-time — núcleo temporal determinista de Gerarion
 * y verificador offline de recibos GST v2.
 *
 * Superficie:
 * - Núcleo GUS/TCJ re-exportado de forma tipada (fuente única de verdad:
 *   `web/engine/core.mjs`, embebido verbatim en el build).
 * - Verificador offline GST v2 (`verifyGstV2Offline`): híbrido
 *   Ed25519 + ML-DSA sobre bytes canónicos RFC 8785 (JCS).
 * - Contrato `AnchorProvider` para v0.2 (honestidad temporal): la
 *   verificación offline de un recibo sin ancla externa verificada
 *   devuelve `sealed`, JAMÁS `anchored`.
 * - API P2-B separada: binding, registro explícito, testigo offline y puente
 *   TCJ/UTC fijado por digest. No cambia verifyGstV2Offline ni añade I/O.
 */

export * from "./core.mjs";
export * from "./gst-v2.js";
export * from "./anchor.js";
export { computeGstAnchorNonce } from "./binding.js";
export { unixToTcjChecked, tcjToUnixChecked, TCJ_OFFSET_SECONDS, GUS_UNIX_EPOCH_OFFSET } from "./tcj.js";
export { verifyTemporalReceiptV2 } from "./temporal.js";
export { P2Error } from "./p2-util.js";
