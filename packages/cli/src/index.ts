import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { resolveApwIdentity } from '@verared/apw';
import { verifyArtifactTemporal, type AdapterTemporalPolicy, type TrustedRoots } from '@verared/trust-layer/temporal';
import type { IssuerRoot, TcjTable, UnixInstant, WitnessRoot } from '@verared/gerarion-time';
import { checkSurfaceConstants, runVector, type VectorReport } from './conformance';

// --- temporal: verificación offline de bundles/sidecars temporales v0.2 ---
// Bundle JSON (wire): instantes como {seconds: string, nanos: number}.
interface WireInstant { seconds: string; nanos: number }
interface WireIssuerRoot { issuer: string; kid: string; ed25519: string; mldsa: string; allowedMlDsaLevels?: Array<'ML-DSA-44' | 'ML-DSA-65' | 'ML-DSA-87'>; validFrom: WireInstant | null; validUntil: WireInstant | null; revokedAt: WireInstant | null }
interface WireWitnessRoot { id: string; ed25519PublicKeyHex: string; validFrom: WireInstant | null; validUntil: WireInstant | null; revokedAt: WireInstant | null }
interface WireTcjTable { id: string; digest: string; validUntilUnixSeconds: string; smearPolicy?: 'reject'; entries: Array<{ fromUnixSeconds: string; taiMinusUtcSeconds: number }> }
interface TemporalBundle {
  sidecar: unknown;
  artifactHex: string;
  gstReceiptHex: string;
  anchorProofHex?: string | null;
  trustedRoots: { issuers: WireIssuerRoot[]; witnesses: WireWitnessRoot[] };
  tcjTable: WireTcjTable;
  policy: AdapterTemporalPolicy;
  evaluationTimeUtcSeconds: string;
}

function hexToBytes(value: string): Uint8Array {
  if (!/^(?:[0-9a-f]{2})+$/.test(value)) throw new Error('hex inválido');
  return Uint8Array.from(value.match(/../g)!.map((h) => parseInt(h, 16)));
}
function wireInstant(v: WireInstant | null) {
  return v === null ? null : { seconds: BigInt(v.seconds), nanos: v.nanos };
}

async function temporalVerify(path: string, asJson: boolean, io: CliIO): Promise<number> {
  const bundle = JSON.parse(await readFile(path, 'utf8')) as TemporalBundle;
  if (!isRecord(bundle)) throw new Error('bundle debe ser un objeto JSON');
  const roots: TrustedRoots = {
    issuers: (bundle.trustedRoots?.issuers ?? []).map((r): IssuerRoot => ({
      issuer: r.issuer, kid: r.kid, ed25519: r.ed25519, mldsa: r.mldsa,
      ...(r.allowedMlDsaLevels ? { allowedMlDsaLevels: r.allowedMlDsaLevels } : {}),
      validFrom: wireInstant(r.validFrom), validUntil: wireInstant(r.validUntil), revokedAt: wireInstant(r.revokedAt),
    })),
    witnesses: (bundle.trustedRoots?.witnesses ?? []).map((w): WitnessRoot => ({
      id: w.id, ed25519PublicKey: hexToBytes(w.ed25519PublicKeyHex),
      validFrom: wireInstant(w.validFrom), validUntil: wireInstant(w.validUntil), revokedAt: wireInstant(w.revokedAt),
    })),
  };
  const table: TcjTable = {
    id: bundle.tcjTable.id,
    digest: bundle.tcjTable.digest as TcjTable['digest'],
    validUntilUnixSeconds: BigInt(bundle.tcjTable.validUntilUnixSeconds),
    ...(bundle.tcjTable.smearPolicy ? { smearPolicy: bundle.tcjTable.smearPolicy } : {}),
    entries: bundle.tcjTable.entries.map((e) => ({ fromUnixSeconds: BigInt(e.fromUnixSeconds), taiMinusUtcSeconds: e.taiMinusUtcSeconds })),
  };
  const evaluationTimeUtc: UnixInstant = { unixSeconds: BigInt(bundle.evaluationTimeUtcSeconds), nanos: 0 };
  const result = await verifyArtifactTemporal({
    sidecar: bundle.sidecar,
    artifactBytes: hexToBytes(bundle.artifactHex),
    gstReceipt: hexToBytes(bundle.gstReceiptHex),
    anchorProof: bundle.anchorProofHex ? hexToBytes(bundle.anchorProofHex) : null,
    trustedRoots: roots,
    tcjTable: table,
    policy: bundle.policy,
    evaluationTimeUtc,
  });
  const summary = {
    verdict: result.verdict, code: result.code, reason: result.reason,
    accepted: result.accepted, overall_trusted: result.overall_trusted, clock_state: result.clock_state,
  };
  io.out(asJson ? JSON.stringify(summary) : `${summary.verdict} (${summary.code}): accepted=${summary.accepted} overall_trusted=${summary.overall_trusted} clock=${summary.clock_state}`);
  // Fail-closed: exit 0 solo si accepted (p. ej. anchored bajo require:"anchored");
  // ANCHOR_REQUIRED o cualquier rechazo → exit 1.
  return result.accepted ? 0 : 1;
}

const usage = 'Usage: verared verify <domain> [--json]\n       verared conformance <vectors-dir>\n       verared temporal <bundle.json> [--json]';
export interface CliIO {
  out(line: string): void;
  error(line: string): void;
  fetch?: typeof fetch;
}

async function json(path: string): Promise<unknown> {
  return JSON.parse(await readFile(path, 'utf8'));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function conformance(dir: string, io: CliIO): Promise<number> {
  const manifest = await json(join(dir, 'manifest.json'));
  if (!isRecord(manifest)) throw new Error('Expected a vector manifest object');
  const entries: unknown = manifest.vectorFiles ?? manifest.vectors;
  if (!Array.isArray(entries) || entries.length === 0) throw new Error('Expected a non-empty APW or SVRI vector manifest');
  const files = new Set<string>();
  for (const entry of entries) {
    if (!isRecord(entry) || typeof entry.file !== 'string' || !/^[\w-]+\.json$/.test(entry.file) || entry.file === 'manifest.json') {
      throw new Error('Invalid vector filename in manifest');
    }
    files.add(entry.file);
  }
  const reports: VectorReport[] = [];
  for (const filename of files) {
    const vector = await json(join(dir, filename));
    if (!isRecord(vector)) throw new Error(`Expected a vector object in ${filename}`);
    const report = await runVector(vector);
    if (report.total === 0) throw new Error(`No executable cases in ${filename}`);
    reports.push(report);
    for (const row of report.results) if (row.status !== 'pass') io.error(`${report.vector}: ${row.label}: ${row.status}${row.detail ? ` (${row.detail})` : ''}`);
  }
  const counts = reports.reduce((all, row) => ({ passed: all.passed + row.passed, failed: all.failed + row.failed, unsupported: all.unsupported + row.unsupported }),
    { passed: 0, failed: 0, unsupported: 0 });
  const missing = checkSurfaceConstants();
  if (missing.length) io.error(`Missing or invalid APW exports: ${missing.join(', ')}`);
  io.out(`${counts.passed} passed, ${counts.failed} failed, ${counts.unsupported} unsupported (${reports.length} vector files)`);
  return counts.failed || counts.unsupported || missing.length ? 1 : 0;
}

export async function runCli(args: readonly string[], io: CliIO): Promise<number> {
  if (args.length === 1 && args[0] === '--help') {
    io.out(usage);
    return 0;
  }
  try {
    const [command, value, flag] = args;
    if (command === 'conformance' && args.length === 2 && value) return await conformance(value, io);
    if (command === 'temporal' && value && (args.length === 2 || (args.length === 3 && flag === '--json'))) {
      return await temporalVerify(value, flag === '--json', io);
    }
    if (command === 'verify' && value && (args.length === 2 || (args.length === 3 && flag === '--json'))) {
      const domain = value.toLowerCase().replace(/\.$/, '');
      if (domain.length > 253 || !/^(?:[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?\.)+[a-z](?:[a-z\d-]{0,61}[a-z\d])?$/.test(domain)) {
        throw new Error('Expected a DNS domain (use ASCII/Punycode)');
      }
      const signal = AbortSignal.timeout(10_000);
      const result = await resolveApwIdentity(domain, (url, init) => (io.fetch ?? fetch)(url, { ...init, signal, redirect: 'error' }));
      const summary = { did: result.did, verified: result.verified, reason: result.reason, keyThumbprint: result.keyThumbprint };
      io.out(flag === '--json' ? JSON.stringify(summary) : `${summary.did}: ${summary.verified ? 'verified' : `not verified (${summary.reason})`}`);
      return summary.verified ? 0 : 1;
    }
    throw new Error(usage);
  } catch (error) {
    io.error(error instanceof Error ? error.message : String(error));
    return 2;
  }
}
