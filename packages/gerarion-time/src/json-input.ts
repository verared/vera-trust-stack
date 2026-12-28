// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 verared contributors
import { assertJsonNumber, assertWellFormed, jcsSerialize, JcsError } from "./jcs.js";

export class JsonInputError extends Error {
  constructor(readonly code: string, message: string) { super(message); }
}

/** Strict UTF-8/JSON boundary. Duplicate decoded names are rejected before building a map. */
export function readJsonInput(input: unknown, maxBytes: number, maxDepth: number): unknown {
  let text: string;
  if (input instanceof Uint8Array) {
    if (input.byteLength > maxBytes) throw new JsonInputError("ENVELOPE_TOO_LARGE", "input exceeds byte limit");
    try { text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(input); }
    catch { throw new JsonInputError("INVALID_UTF8", "input is not valid UTF-8"); }
  } else if (typeof input === "string") {
    text = input;
  } else {
    // Snapshot own data properties before any await, without invoking toJSON/getters.
    text = jcsSerialize(input, { maxBytes, maxDepth, allowBigInt: false });
  }
  if (text.length > maxBytes || new TextEncoder().encode(text).byteLength > maxBytes) {
    throw new JsonInputError("ENVELOPE_TOO_LARGE", "input exceeds byte limit");
  }
  if (text.charCodeAt(0) === 0xfeff) throw new JsonInputError("BOM_FORBIDDEN", "UTF-8 BOM is not permitted");
  let pos = 0;
  const fail = (): never => { throw new JsonInputError("INVALID_JSON", "invalid JSON syntax"); };
  const ws = () => { while (/[\x20\t\r\n]/.test(text[pos] ?? "x")) pos++; };
  const string = (): string => {
    const start = pos++;
    while (pos < text.length) {
      const ch = text[pos++];
      if (ch === "\\") { pos++; continue; }
      if (ch === '"') {
        let s: string;
        try { s = JSON.parse(text.slice(start, pos)); } catch { return fail(); }
        assertWellFormed(s);
        return s;
      }
    }
    return fail();
  };
  const value = (depth: number): unknown => {
    if (depth > maxDepth) throw new JcsError("JSON exceeds depth limit", "JSON_DEPTH_EXCEEDED");
    ws();
    const ch = text[pos];
    if (ch === '"') return string();
    if (ch === "{" || ch === "[") {
      pos++; ws();
      const array = ch === "[";
      const end = array ? "]" : "}";
      const out: Record<string, unknown> | unknown[] = array ? [] : Object.create(null);
      const seen = new Set<string>();
      if (text[pos] === end) { pos++; return out; }
      while (true) {
        ws();
        if (array) (out as unknown[]).push(value(depth + 1));
        else {
          if (text[pos] !== '"') return fail();
          const key = string(); ws();
          if (seen.has(key)) throw new JsonInputError("DUPLICATE_JSON_KEY", "duplicate decoded JSON member");
          seen.add(key);
          if (text[pos++] !== ":") return fail();
          (out as Record<string, unknown>)[key] = value(depth + 1);
        }
        ws();
        if (text[pos] === end) { pos++; return out; }
        if (text[pos++] !== ",") return fail();
      }
    }
    for (const [token, v] of [["true", true], ["false", false], ["null", null]] as const) {
      if (text.startsWith(token, pos)) { pos += token.length; return v; }
    }
    const match = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(text.slice(pos));
    if (!match) return fail();
    pos += match[0].length;
    const n = Number(match[0]); assertJsonNumber(n); return n;
  };
  const result = value(0); ws();
  if (pos !== text.length) return fail();
  return result;
}
