// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 verared contributors
import type { P2Code, TcjInstant } from "./anchor.js";
import { assertWellFormed } from "./jcs.js";

export class P2Error extends Error {
  constructor(readonly code: P2Code, message: string = code) { super(message); }
}
export const MIN_I64 = -(1n << 63n);
export const MAX_I64 = (1n << 63n) - 1n;
export function fail(code: P2Code, message?: string): never { throw new P2Error(code, message); }
export function plain(v: unknown, code: P2Code): Record<string, unknown> {
  if (!v || typeof v !== "object" || Array.isArray(v)) return fail(code);
  const proto = Object.getPrototypeOf(v);
  if (proto !== null && proto !== Object.prototype) return fail(code);
  return v as Record<string, unknown>;
}
export function own(v: object, key: string, code: P2Code): unknown {
  const d = Object.getOwnPropertyDescriptor(v, key);
  if (d && (!("value" in d) || !d.enumerable)) return fail(code);
  return d?.value;
}
export function exactKeys(v: object, allowed: readonly string[], code: P2Code): void {
  if (Reflect.ownKeys(v).some((k) => typeof k !== "string" || !allowed.includes(k))) fail(code);
}
export function text(v: unknown, code: P2Code, max = 256): string {
  if (typeof v !== "string" || !v.length || v.length > max) return fail(code);
  assertWellFormed(v); return v;
}
export function seconds(v: unknown, code: P2Code = "INVALID_TIME"): bigint {
  if (typeof v !== "bigint" || v < MIN_I64 || v > MAX_I64) return fail(code);
  return v;
}
export function nanos(v: unknown): number {
  if (typeof v !== "number" || !Number.isSafeInteger(v) || v < 0 || v > 999999999) return fail("INVALID_TIME");
  return v;
}
export function instant(v: unknown): TcjInstant {
  const r = plain(v, "INVALID_TIME");
  exactKeys(r, ["seconds", "nanos"], "INVALID_TIME");
  return { seconds: seconds(own(r, "seconds", "INVALID_TIME")), nanos: nanos(own(r, "nanos", "INVALID_TIME")) };
}
export function compare(a: TcjInstant, b: TcjInstant): number {
  return a.seconds < b.seconds ? -1 : a.seconds > b.seconds ? 1 : Math.sign(a.nanos - b.nanos);
}
export function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0; for (let i = 0; i < a.length; i++) diff |= a[i]! ^ b[i]!;
  return diff === 0;
}
export function hex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}
export async function sha256(bytes: Uint8Array): Promise<Uint8Array> {
  try { return new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as BufferSource)); }
  catch { return fail("UNAVAILABLE", "SHA-256 backend unavailable"); }
}
export function bytes(v: unknown, length?: number): Uint8Array {
  if (!(v instanceof Uint8Array) || v.length > 65536 || (length !== undefined && v.length !== length)) return fail("INVALID_ANCHOR");
  return new Uint8Array(v);
}

/** Bounded data snapshot for typed configuration (which also contains bigint and bytes). */
export function snapshot<T>(input: T): T {
  let budget = 1024 * 1024;
  const active = new Set<object>();
  const visit = (v: unknown, depth: number): unknown => {
    if (depth > 32 || --budget < 0) return fail("UNSUPPORTED_PROFILE", "configuration limit exceeded");
    if (v === null || typeof v === "boolean") return v;
    if (typeof v === "bigint") return seconds(v);
    if (typeof v === "number") {
      if (!Number.isSafeInteger(v)) return fail("UNSUPPORTED_PROFILE", "configuration numbers must be safe integers");
      return v;
    }
    if (typeof v === "string") {
      if (v.length > budget) return fail("UNSUPPORTED_PROFILE", "configuration limit exceeded");
      assertWellFormed(v); budget -= new TextEncoder().encode(v).length;
      if (budget < 0) return fail("UNSUPPORTED_PROFILE"); return v;
    }
    if (v instanceof Uint8Array) { const copy = bytes(v); budget -= copy.length; if (budget < 0) return fail("UNSUPPORTED_PROFILE"); return copy; }
    if (!v || typeof v !== "object" || active.has(v)) return fail("UNSUPPORTED_PROFILE", "configuration is not acyclic data");
    active.add(v);
    const array = Array.isArray(v);
    if (array) {
      if (Object.getPrototypeOf(v) !== Array.prototype) return fail("UNSUPPORTED_PROFILE");
    } else plain(v, "UNSUPPORTED_PROFILE");
    const keys = Reflect.ownKeys(v);
    if (keys.length > 4096 || keys.some((k) => typeof k !== "string")) return fail("UNSUPPORTED_PROFILE");
    let result: unknown;
    if (array) {
      const length = Object.getOwnPropertyDescriptor(v, "length")?.value;
      if (!Number.isSafeInteger(length) || length < 0 || length > 4096 || keys.length !== length + 1) return fail("UNSUPPORTED_PROFILE");
      result = Array.from({ length }, (_, i) => visit(own(v, String(i), "UNSUPPORTED_PROFILE"), depth + 1));
    } else {
      const out: Record<string, unknown> = Object.create(null);
      for (const key of keys as string[]) {
        budget -= key.length; assertWellFormed(key);
        const value = own(v, key, "UNSUPPORTED_PROFILE");
        if (value !== undefined) out[key] = visit(value, depth + 1);
      }
      result = out;
    }
    active.delete(v); return result;
  };
  return visit(input, 0) as T;
}

const codes = new Set<P2Code>(["SEALED_ONLY", "ANCHOR_VERIFIED", "INVALID_TIME", "INVALID_GST", "EVENT_HASH_MISMATCH", "ISSUER_NOT_TRUSTED", "KEY_REVOKED", "KEY_WINDOW_UNPROVEN", "INVALID_ANCHOR", "WITNESS_NOT_TRUSTED", "NONCE_MISMATCH", "ANCHOR_WINDOW_MISMATCH", "UNCERTAINTY_EXCEEDED", "TABLE_UNTRUSTED", "TABLE_EXTRAPOLATED", "UTC_GAP", "ANCHOR_REQUIRED", "UNSUPPORTED_PROFILE", "BINDING_PROFILE_UNSUPPORTED", "WITNESS_PROFILE_UNSUPPORTED", "ML_DSA_UNAVAILABLE", "UNAVAILABLE", "ABORTED"]);
export function errorData(error: unknown, fallback: P2Code): { code: P2Code; reason: string } {
  try {
    if (error && typeof error === "object") {
      const code = Object.getOwnPropertyDescriptor(error, "code")?.value;
      const message = Object.getOwnPropertyDescriptor(error, "message")?.value;
      if (codes.has(code) && code !== "SEALED_ONLY" && code !== "ANCHOR_VERIFIED") {
        return { code, reason: typeof message === "string" && message.length > 0 && message.length <= 256 ? message : code };
      }
    }
  } catch { /* hostile thrown values cannot escape public result boundaries */ }
  return { code: fallback, reason: fallback };
}
export function checkAbort(signal?: AbortSignal): void {
  if (signal !== undefined) {
    const getter = Object.getOwnPropertyDescriptor(AbortSignal.prototype, "aborted")!.get!;
    if (getter.call(signal)) fail("ABORTED");
  }
}

export interface KeyWindow { validFrom: TcjInstant | null; validUntil: TcjInstant | null; revokedAt: TcjInstant | null }
export function validateKeyWindow(root: KeyWindow): void {
  for (const value of [root.validFrom, root.validUntil, root.revokedAt]) if (value !== null) instant(value);
  if (root.validFrom && root.validUntil && compare(root.validFrom, root.validUntil) > 0) fail("KEY_WINDOW_UNPROVEN");
}
export function checkKeyWindow(root: KeyWindow, lower: TcjInstant, upper = lower): void {
  if (root.revokedAt && compare(lower, root.revokedAt) >= 0) fail("KEY_REVOKED");
  if ((root.validFrom && compare(lower, root.validFrom) < 0) ||
      (root.validUntil && compare(upper, root.validUntil) > 0) ||
      (root.revokedAt && compare(upper, root.revokedAt) >= 0)) fail("KEY_WINDOW_UNPROVEN");
}
