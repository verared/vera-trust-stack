// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 verared contributors
/** Bounded RFC 8785 serialization; no getters, implicit coercion or Node APIs. */
export class JcsError extends Error {
  constructor(message: string, readonly code = "JCS_INVALID") { super(message); }
}

export const JSON_MAX_DEPTH = 64;
export const JSON_MAX_BYTES = 1024 * 1024;

export function assertWellFormed(s: string): void {
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff) {
      const low = s.charCodeAt(++i);
      if (!(low >= 0xdc00 && low <= 0xdfff)) throw new JcsError("isolated UTF-16 surrogate");
    } else if (c >= 0xdc00 && c <= 0xdfff) throw new JcsError("isolated UTF-16 surrogate");
  }
}

export function assertJsonNumber(n: number): void {
  if (!Number.isFinite(n) || (Number.isInteger(n) && !Number.isSafeInteger(n))) {
    throw new JcsError("number is non-finite or outside the safe-integer range");
  }
}

export function jcsSerialize(value: unknown, options: {
  maxBytes?: number; maxDepth?: number; allowBigInt?: boolean;
} = {}): string {
  const maxBytes = options.maxBytes ?? JSON_MAX_BYTES;
  const maxDepth = options.maxDepth ?? JSON_MAX_DEPTH;
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > JSON_MAX_BYTES ||
      !Number.isSafeInteger(maxDepth) || maxDepth < 1 || maxDepth > JSON_MAX_DEPTH) {
    throw new JcsError("invalid JSON resource limits", "INVALID_OPTIONS");
  }
  const active = new Set<object>();
  const chunks: string[] = [];
  const encoder = new TextEncoder();
  let bytes = 0;
  const append = (s: string) => {
    bytes += encoder.encode(s).byteLength;
    if (bytes > maxBytes) throw new JcsError("JSON exceeds byte limit", "ENVELOPE_TOO_LARGE");
    chunks.push(s);
  };
  const string = (s: string) => {
    if (s.length > maxBytes - bytes) throw new JcsError("JSON exceeds byte limit", "ENVELOPE_TOO_LARGE");
    assertWellFormed(s);
    append(JSON.stringify(s));
  };
  const visit = (v: unknown, depth: number): void => {
    if (depth > maxDepth) throw new JcsError("JSON exceeds depth limit", "JSON_DEPTH_EXCEEDED");
    if (v === null) { append("null"); return; }
    switch (typeof v) {
      case "boolean": append(v ? "true" : "false"); return;
      case "number": assertJsonNumber(v); append(JSON.stringify(v)); return;
      case "string": string(v); return;
      case "bigint":
        if (options.allowBigInt === false || v > BigInt(Number.MAX_SAFE_INTEGER) || v < -BigInt(Number.MAX_SAFE_INTEGER)) {
          throw new JcsError("BigInt is not an interoperable JSON number");
        }
        append(v.toString()); return;
      case "object": {
        if (active.has(v)) throw new JcsError("cyclic JSON object");
        const array = Array.isArray(v);
        const proto = Object.getPrototypeOf(v);
        if (array ? proto !== Array.prototype : proto !== Object.prototype && proto !== null) {
          throw new JcsError("non-JSON object prototype");
        }
        active.add(v);
        const keys = Reflect.ownKeys(v);
        if (keys.length > maxBytes) throw new JcsError("JSON exceeds member limit", "ENVELOPE_TOO_LARGE");
        if (keys.some((k) => typeof k !== "string")) throw new JcsError("symbol member is not JSON");
        const length = array ? Object.getOwnPropertyDescriptor(v, "length")?.value : 0;
        if (array && (!Number.isSafeInteger(length) || length < 0 || length > maxBytes || keys.length !== length + 1)) {
          throw new JcsError("sparse or extended JSON array");
        }
        append(array ? "[" : "{");
        const names = array ? Array.from({ length }, (_, i) => String(i)) : (keys as string[]).sort();
        for (let i = 0; i < names.length; i++) {
          const k = names[i]!;
          const d = Object.getOwnPropertyDescriptor(v, k);
          if (!d || !("value" in d) || !d.enumerable) throw new JcsError("accessor or hidden member is not JSON");
          if (i) append(",");
          if (!array) { string(k); append(":"); }
          visit(d.value, depth + 1);
        }
        append(array ? "]" : "}");
        active.delete(v);
        return;
      }
      default: throw new JcsError("value is not JSON");
    }
  };
  visit(value, 0);
  return chunks.join("");
}
