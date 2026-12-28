// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 verared contributors
// Smoke del tarball: npm pack + instalación limpia + consumo real.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { envelope, eventHash, trustedIssuers } from "./fixtures/gst-v2-receipt.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PKG = path.resolve(HERE, "..");

test("tarball npm pack: instalación limpia y superficie completa", () => {
  const packDir = mkdtempSync(path.join(tmpdir(), "gtime-pack-"));
  const consumer = mkdtempSync(path.join(tmpdir(), "gtime-consumer-"));
  try {
    const tarball = execFileSync("npm", ["pack", "--pack-destination", packDir], {
      encoding: "utf8",
      cwd: PKG,
    })
      .trim()
      .split("\n")
      .pop();
    assert.match(tarball, /\.tgz$/);

    writeFileSync(
      path.join(consumer, "package.json"),
      JSON.stringify({ name: "gtime-consumer", type: "module" }, null, 2),
    );
    execFileSync("npm", ["install", "--no-audit", "--no-fund", path.join(packDir, tarball)], {
      cwd: consumer,
      encoding: "utf8",
    });

    // El tarball debe incluir el núcleo embebido + declaraciones TS.
    const installed = path.join(consumer, "node_modules", "@verared", "gerarion-time");
    for (const f of ["dist/index.js", "dist/index.d.ts", "dist/core.mjs", "dist/core.d.mts"]) {
      assert.ok(existsSync(path.join(installed, f)), `falta ${f} en el tarball`);
    }

    // El consumidor ejecuta la superficie desde el tarball instalado.
    writeFileSync(
      path.join(consumer, "consumer.mjs"),
      [
        'import { quickVerify, verifyGstV2Offline, GST_V2_DOMAIN } from "@verared/gerarion-time";',
        "if (GST_V2_DOMAIN.length !== 12) throw new Error('dominio inválido');",
        'if (typeof quickVerify !== "function") throw new Error("quickVerify ausente");',
        'if (typeof verifyGstV2Offline !== "function") throw new Error("verifyGstV2Offline ausente");',
        'if (!quickVerify("2031DY-03-08-T-09:30:00-SC-TCJ+0")) throw new Error("quickVerify falló");',
        'console.log("consumidor externo OK");',
      ].join("\n"),
    );
    const out = execFileSync("node", [path.join(consumer, "consumer.mjs")], {
      cwd: consumer,
      encoding: "utf8",
    });
    assert.match(out, /consumidor externo OK/);
    execFileSync(process.execPath, [path.join(PKG, "scripts/check-no-node-imports.mjs"), "--package-root", installed], { stdio: "inherit" });
    writeFileSync(path.join(consumer, "receipt.json"), JSON.stringify({ envelope, eventHash, trustedIssuers }));
    writeFileSync(path.join(consumer, "verify.mjs"), [
      'import { readFileSync } from "node:fs";',
      'import { verifyGstV2Offline } from "@verared/gerarion-time";',
      'const fx = JSON.parse(readFileSync(new URL("./receipt.json", import.meta.url)));',
      'const r = await verifyGstV2Offline(fx.envelope, fx.eventHash, { trustedIssuers: fx.trustedIssuers });',
      'if (!r.sealed || r.anchored || r.overall_trusted || r.clock_state !== "UNKNOWN") throw new Error(JSON.stringify(r));',
    ].join("\n"));
    execFileSync(process.execPath, [path.join(consumer, "verify.mjs")], { cwd: consumer, stdio: "inherit" });
    writeFileSync(path.join(consumer, "types.mts"), [
      'import * as g from "@verared/gerarion-time";',
      'const tuple: [number, number, number] = g.gregorianFromDayIndex(0);',
      'const date: [number, number, number] = g.jdnToGregorian(g.jdn(...tuple));',
      'const weekdays: [string, string, string][] = g.WEEKDAYS;',
      'const p = g.instantParts(0n); const day: number = p.weekdayIndex;',
      '// @ts-expect-error core.mjs does not return instant on instantParts',
      'p.instant;',
      'const parsed = g.parse("2031DY-03-08-T-09:30:00-SC-TCJ+0");',
      'const flags: string[] = parsed.flags; const nanos: number = parsed.nanos;',
      '// @ts-expect-error parse does not return instant either',
      'parsed.instant;',
      'const full: { instant: bigint; nanos: number } = g.instantFromPartsNanos(0, 0, 0, 0, 0);',
      'const shifted: number = g.partsFromInstant(full.instant, 3600).offsetSeconds;',
      'const canonical: string = g.canonicalOf(g.fromGerarion(0, 1, 1));',
      'const compact: string = g.compactOf(parsed);',
      'declare const args: g.VerifyTemporalArgs;',
      'const verified: Promise<g.TemporalResult> = g.verifyTemporalReceiptV2(args);',
      'const nonce: Promise<Uint8Array> = g.computeGstAnchorNonce(args.gstReceipt);',
      'const converted: Promise<g.Conversion<g.TcjInstant>> = g.unixToTcjChecked(args.evaluationTimeUtc, args.tcjTable, args.policy.allowedTableDigest);',
      'declare const transport: g.WitnessTransport;',
      'const proof: Promise<Uint8Array> = transport.obtain({ nonce: new Uint8Array(32) });',
      'type ExistingIssuer = g.TrustedIssuerKeys;',
      'g.MONTHS[0]; g.SOLAR_THRESHOLD_UD; g.quickVerify(canonical);',
      '// @ts-expect-error the month map has exactly keys 0 through 12',
      'g.MONTHS[13];',
    ].join("\n"));
    execFileSync(fileURLToPath(import.meta.resolve("typescript/bin/tsc")), ["--noEmit", "--strict", "--module", "NodeNext", "--moduleResolution", "NodeNext", "--target", "ES2022", path.join(consumer, "types.mts")], { cwd: consumer, stdio: "inherit" });
  } finally {
    rmSync(packDir, { recursive: true, force: true });
    rmSync(consumer, { recursive: true, force: true });
  }
});
