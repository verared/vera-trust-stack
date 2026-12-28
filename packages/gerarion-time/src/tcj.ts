// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 verared contributors
import type { Conversion, TcjInstant, TcjTable, UnixInstant } from "./anchor.js";
import { jcsSerialize } from "./jcs.js";
import { errorData, exactKeys, fail, hex, instant, nanos, own, plain, seconds, sha256, snapshot, text } from "./p2-util.js";

export const TCJ_OFFSET_SECONDS = 8400n;
export const GUS_UNIX_EPOCH_OFFSET = 62318160000n;
const BRIDGE = TCJ_OFFSET_SECONDS + GUS_UNIX_EPOCH_OFFSET;
const START_1958 = -378691200n;
const START_1972 = 63072000n;

function unixInput(input: unknown): UnixInstant {
  const r = plain(input, "INVALID_TIME"); exactKeys(r, ["unixSeconds", "nanos"], "INVALID_TIME");
  return { unixSeconds: seconds(own(r, "unixSeconds", "INVALID_TIME")), nanos: nanos(own(r, "nanos", "INVALID_TIME")) };
}

/** Hash excludes digest; all bigint coordinates use canonical decimal strings in the JCS preimage. */
export async function validateTcjTable(input: TcjTable, expectedDigest: string): Promise<TcjTable> {
  try {
    const table = snapshot(input);
    plain(table, "TABLE_UNTRUSTED");
    exactKeys(table, ["id", "digest", "validUntilUnixSeconds", "entries", "smearPolicy"], "TABLE_UNTRUSTED");
    text(table.id, "TABLE_UNTRUSTED", 128);
    if (typeof expectedDigest !== "string" || expectedDigest.length !== 71 || !/^sha256:[0-9a-f]{64}$/.test(expectedDigest) ||
        table.digest !== expectedDigest || (table.smearPolicy !== undefined && table.smearPolicy !== "reject")) fail("TABLE_UNTRUSTED");
    seconds(table.validUntilUnixSeconds, "TABLE_UNTRUSTED");
    if (!Array.isArray(table.entries) || table.entries.length < 2 || table.entries.length > 1024 || table.validUntilUnixSeconds < START_1972) fail("TABLE_UNTRUSTED");
    let previousEpoch: bigint | undefined;
    let previousOffset = 0;
    for (const entry of table.entries) {
      plain(entry, "TABLE_UNTRUSTED"); exactKeys(entry, ["fromUnixSeconds", "taiMinusUtcSeconds"], "TABLE_UNTRUSTED");
      seconds(entry.fromUnixSeconds, "TABLE_UNTRUSTED");
      const offset = entry.taiMinusUtcSeconds;
      if (typeof offset !== "number" || !Number.isSafeInteger(offset) || offset < 0 || offset > 1024 ||
          entry.fromUnixSeconds > table.validUntilUnixSeconds || (previousEpoch !== undefined &&
            (entry.fromUnixSeconds <= previousEpoch || offset < previousOffset || offset > previousOffset + 1))) fail("TABLE_UNTRUSTED");
      previousEpoch = entry.fromUnixSeconds; previousOffset = offset;
    }
    if (table.entries[0]!.fromUnixSeconds !== START_1958 || table.entries[0]!.taiMinusUtcSeconds !== 10 ||
        table.entries[1]!.fromUnixSeconds !== START_1972 || table.entries[1]!.taiMinusUtcSeconds !== 10) fail("TABLE_UNTRUSTED");
    seconds(table.validUntilUnixSeconds + BRIDGE + BigInt(previousOffset), "TABLE_UNTRUSTED");
    const preimage = {
      id: table.id, smearPolicy: "reject", validUntilUnixSeconds: table.validUntilUnixSeconds.toString(),
      entries: table.entries.map((e) => ({ fromUnixSeconds: e.fromUnixSeconds.toString(), taiMinusUtcSeconds: e.taiMinusUtcSeconds })),
    };
    const actual = `sha256:${hex(await sha256(new TextEncoder().encode(jcsSerialize(preimage))))}`;
    if (actual !== expectedDigest) fail("TABLE_UNTRUSTED");
    return table;
  } catch { return fail("TABLE_UNTRUSTED", "table shape, digest, order or smear policy is not trusted"); }
}

function convention(unix: bigint): "table" | "proleptic-pre1958" | "conventional-1958-1971" {
  return unix < START_1958 ? "proleptic-pre1958" : unix < START_1972 ? "conventional-1958-1971" : "table";
}
function checkHorizon(input: UnixInstant, table: TcjTable): void {
  if (input.unixSeconds > table.validUntilUnixSeconds || (input.unixSeconds === table.validUntilUnixSeconds && input.nanos > 0)) fail("TABLE_EXTRAPOLATED");
}
export function unixToTcjValue(input: UnixInstant, table: TcjTable): TcjInstant {
  const value = unixInput(input); checkHorizon(value, table);
  let offset = 0;
  for (const e of table.entries) { if (e.fromUnixSeconds > value.unixSeconds) break; offset = e.taiMinusUtcSeconds; }
  return { seconds: seconds(value.unixSeconds + BRIDGE + BigInt(offset)), nanos: value.nanos };
}
export function tcjToUnixValue(input: TcjInstant, table: TcjTable): UnixInstant {
  const value = instant(input);
  const tai = value.seconds - BRIDGE;
  for (let i = 0; i <= table.entries.length; i++) {
    const offset = i === 0 ? 0 : table.entries[i - 1]!.taiMinusUtcSeconds;
    const utc = tai - BigInt(offset);
    const low = i === 0 ? null : table.entries[i - 1]!.fromUnixSeconds;
    const high = table.entries[i]?.fromUnixSeconds;
    if ((low === null || utc >= low) && (high === undefined || utc < high)) {
      const result = { unixSeconds: seconds(utc), nanos: value.nanos }; checkHorizon(result, table); return result;
    }
  }
  return fail("UTC_GAP", "continuous TCJ instant has no Unix label");
}
function conversionFailure(error: unknown): { ok: false; code: "INVALID_TIME" | "TABLE_UNTRUSTED" | "TABLE_EXTRAPOLATED" | "UTC_GAP" } {
  const { code } = errorData(error, "INVALID_TIME");
  return { ok: false, code: code === "TABLE_UNTRUSTED" || code === "TABLE_EXTRAPOLATED" || code === "UTC_GAP" ? code : "INVALID_TIME" };
}
export async function unixToTcjChecked(input: UnixInstant, table: TcjTable, expectedDigest: `sha256:${string}`): Promise<Conversion<TcjInstant>> {
  try {
    const value = unixInput(snapshot(input));
    const checked = await validateTcjTable(table, expectedDigest);
    return { ok: true, value: unixToTcjValue(value, checked), convention: convention(value.unixSeconds) };
  } catch (error) { return conversionFailure(error); }
}
export async function tcjToUnixChecked(input: TcjInstant, table: TcjTable, expectedDigest: `sha256:${string}`): Promise<Conversion<UnixInstant>> {
  try {
    const value = instant(snapshot(input));
    const checked = await validateTcjTable(table, expectedDigest);
    const utc = tcjToUnixValue(value, checked);
    return { ok: true, value: utc, convention: convention(utc.unixSeconds) };
  } catch (error) { return conversionFailure(error); }
}
