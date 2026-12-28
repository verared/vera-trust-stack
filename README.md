# Vera Trust Stack (`@verared/*`)

Open-source TypeScript/ESM reference implementation of the **Vera Trust Stack** — **APW**, **Local Trust Protocol**, **SVRI/HSVR**, neutral **Trust Layer**, **Cloud Images**, and **ATProto Identity** — published under the **Apache License 2.0**.

- **Author:** Gerardo Loyola
- **License:** [Apache-2.0](./LICENSE) (every package includes its own `LICENSE` file)
- **Pinned Specification:** [`SPEC-PIN.json`](./SPEC-PIN.json) → [`verared/vera-trust-spec`](https://github.com/verared/vera-trust-spec) (`v0.2.1`, commit `d6089f58924f53b1244734cdfbf234409f789726`, G1 corpus digest `wNQ9gG2BPs8JO1wPsiPgoz265juDT-TCjuGMbTzSYXA`)
- **Roadmap:** [Implementation and compatibility milestones](./ROADMAP.md)
- **Vision:** [Portable identity and independent verification](https://github.com/verared/vera-trust-spec/blob/main/VISION.md)
- **Migration history:** [Host-neutral contracts introduced before v0.1.0](./docs/MIGRATION-v0.1.0-alpha.2.md)

## What this repo is / What this repo is not

- **Is:** A host-neutral TypeScript/ESM reference implementation with reusable packages and conformance tests against the pinned specification.
- **Is not:** The normative specification, a host application, or a dependency of independent implementations.

### Ecosystem and licenses

The specification and reference implementation are independent of consumer hosts. Applications own their integration, storage, ingress and deployment choices; no particular host is required.

| Repository | License | Responsibility |
|---|---|---|
| [`verared/vera-trust-spec`](https://github.com/verared/vera-trust-spec) | CC BY 4.0 (prose) / CC0-1.0 (schemas, vectors, roots) | Specification, schemas, and test vectors |
| [`verared/vera-trust-stack`](https://github.com/verared/vera-trust-stack) | Apache-2.0 | TypeScript reference implementation |

---

## How the layers fit

APW resolves domain-backed identities and verifies signed artifacts and history. Local Trust Protocol acquires bounded proof material and checks it against the caller's policy. SVRI projects admitted evidence with its provenance and uncertainty; HSVR reconstructs that assessment over time. A Witness Index helps find verifiable observations, and a `community attester` provides attributable signed evidence. Neither witness discovery nor a score confers access.

Host applications supply ingress, persistence, policy and settlement adapters. Web Bot Auth can authenticate a signed automated reader; content policies express `allow`, `block` or `charge` for AI input. Search and training preferences are cooperative signals. The libraries provide verification and policy primitives; the host decides how to enforce them and expose public or governed responses.

## Packages (`0.2.2`)

| Layer | Package | Public entrypoints | Purpose | Runtime |
|---|---|---|---|---|
| **L0-net** | [`@verared/net`](./packages/net) | `.` | Bounded fetch, trusted-ingress helpers and egress budgets | Web APIs; no `node:*` imports |
| **L1** | [`@verared/apw`](./packages/apw-resolver) | `.`, `./full`, `./resolver`, `./did-apw`, `./scoring`, `./federation`, `./temporal` | Identity, signed history and opt-in temporal diagnostics | Node 24 baseline; Web APIs without `node:*` imports |
| **L1** | [`@verared/local-trust`](./packages/ltp-engine) | `.`, `./temporal` | Bounded identity proof verification and separate opt-in temporal diagnostics | Core: Node-only; `./temporal`: portable Web APIs |
| **L1** | [`@verared/reputation`](./packages/ltp-reputation) | `.` | Deterministic SVRI projection of admitted evidence | Node 24 baseline |
| **L2** | [`@verared/trust-layer`](./packages/trust-layer) | `.`, `./site-trust`, `./policy`, `./billing`, `./ledger`, `./net`, `./temporal` | Web Bot Auth, policy, budgets, usage, settlement and opt-in temporal snapshots | Node 24 baseline |
| **L2** | [`@verared/cloud-images`](./packages/cloud-images) | `.`, `./temporal` | Signed image sidecars and opt-in temporal JWS verification | Node 24 baseline |
| **L2** | [`@verared/identity-atproto`](./packages/identity-atproto) | `.` | AT Protocol identity resolution and links to APW evidence | Node 24 baseline |
| **L2** | [`@verared/cli`](./packages/cli) | `.`; `verared` binary | Verify an APW identity binding or run specification vectors | Node-only |

All **8 packages and 22 public entrypoints** ship ESM and TypeScript declarations checked with strict `NodeNext`. See the [runtime smoke script](./scripts/smoke-runtimes.mjs) for the current tested surfaces; the [v0.1 runtime matrix](./docs/RUNTIME-PARITY.md) records the earlier baseline. See [CHANGELOG.md](./CHANGELOG.md).

> **Time/Trust frontier (M-07b):** the deterministic-time axis (`@verared/gerarion-time`, GUS/TCJ core and offline GST v2 receipt verification) belongs exclusively to [`verared/gerarion`](https://github.com/verared/gerarion), which publishes it to npm via its own OIDC workflow. This repository ships only the 8 blind-trust packages above and consumes `@verared/gerarion-time` as an external dependency pinned to the exact version `0.2.0` (no `^`, no `~`). The boundary gate in [`scripts/check-stack-boundaries.mjs`](./scripts/check-stack-boundaries.mjs) fails closed if `packages/gerarion-time` is ever reintroduced here.

---

## Install from npm

Use Node 24. All eight packages listed above are published as stable **`0.1.0`** on **`registry.npmjs.org`**, under the **`latest`** dist-tag, with **Sigstore provenance**. See [the registry package](https://www.npmjs.com/package/@verared/trust-layer/v/0.1.0) and the [v0.1.0 release](https://github.com/verared/vera-trust-stack/releases/tag/v0.1.0).

```bash
npm install @verared/trust-layer@latest
npm install --save-exact @verared/trust-layer@0.1.0
npx @verared/cli@0.1.0 --help
```

Choose either install command. Pin other directly consumed `@verared/*` packages to `0.1.0` as well and commit the consumer lockfile. Historical prereleases remain available, but `next` is not the stable channel.

## Consuming via GitHub Release Tarballs (No Registry Token Required)

Take all eight archives from the same [published stable release, v0.1.0](https://github.com/verared/vera-trust-stack/releases/tag/v0.1.0). Run in an empty consumer directory:

```bash
set -e
version=0.1.0
release="https://github.com/verared/vera-trust-stack/releases/download/v$version"
mkdir vendor
curl -fsSL "$release/SHA256SUMS" -o vendor/SHA256SUMS
packages=(net apw local-trust reputation trust-layer cloud-images identity-atproto cli)
for pkg in "${packages[@]}"; do
  filename="verared-$pkg-$version.tgz"
  curl -fsSL "$release/$filename" -o "vendor/$filename"
done
(cd vendor && sha256sum -c --strict SHA256SUMS)
npm init -y
for pkg in "${packages[@]}"; do
  npm pkg set "dependencies.@verared/$pkg=file:vendor/verared-$pkg-$version.tgz" \
    "overrides.@verared/$pkg=\$@verared/$pkg"
done
npm install
```

The overrides keep transitive workspace dependencies on the same verified archives. Keep the lockfile and archives together and use `npm ci` for subsequent installs.

---

## Development & Verification

Run `npm ci` with Node 24. For the vector tests, check out the exact specification commit from `SPEC-PIN.json` and set `VERARED_SPEC_DIR` to its `spec/` directory (the default expects a sibling checkout). Run the build before the boundary guard and tests.

| Gate | Evidence |
|---|---|
| `npm run build` | Eight packages compile to ESM and declarations. |
| `npm run check:boundaries` | License, package DAG, host neutrality, Web-API import graphs and exact specification pin. |
| `npm test -- --maxWorkers=2` | Unit, policy and pinned specification vector coverage; live DoH is opt-in. |
| `npm run smoke:tarballs` | An isolated consumer imports all 22 ESM entrypoints and runs CLI conformance. |
| `npm run smoke:types` | All 22 entrypoints and the Gatekeeper consumer compile with strict `NodeNext` from the tarballs. |
| `npm run smoke:runtimes -- --require-deno` | Imports and APW Ed25519 verification on Node 24, Workers and Deno, subject to the runtime matrix. |
| `npm run pack:release` | Eight versioned `.tgz` files and `SHA256SUMS` in a clean output directory; the [tag workflow](./.github/workflows/release.yml) gates and publishes the assets. |

## Opt-in temporal diagnostics (v0.2)

After v0.2.0 is published, pin consumed packages to `0.2.0`. Existing v0.1
entrypoints and ProofPackage wire `version: "0.1"` remain compatible. Temporal
evaluation runs only when explicitly called through the dedicated subpaths:

```ts
import { attachApwTemporalSidecar, verifyApwTemporal } from '@verared/apw/temporal';
import { diagnoseLocalTrustTemporal } from '@verared/local-trust/temporal';

// The host supplies an existing v0.1 local outcome and its exact handoff.
// gstReceipt is issued externally over SHA-256 of these exact package bytes.
const sidecar = await attachApwTemporalSidecar({
  subject: handoff.subject, artifactBytes: handoff.packageBytes, gstReceipt,
  policyRequire: 'anchored', issuedAt,
});
const evidence = { temporalSidecar: sidecar, gstReceipt, anchorProof,
  trustedRoots, tcjTable, policy, evaluationTimeUtc };
const apwDiagnostic = await verifyApwTemporal({
  ...evidence, subject: handoff.subject, artifactBytes: handoff.packageBytes,
});
const diagnostics = await diagnoseLocalTrustTemporal({ local, handoff, temporal: evidence });
// diagnostics.local === local; temporal evidence never grants or repairs trust.
```

Use `apwProofArtifactBytes(proofPackage)` from `@verared/apw/temporal` when
issuing a receipt over canonical package JSON; for an individual compact JWS use
`new TextEncoder().encode(jws)` without decoding or rewriting it. The verifier
checks temporal binding, not the APW signatures or identity itself. An altered
artifact returns `NONCE_MISMATCH`. Keep the sidecar and receipt outside both the
ProofPackage and the signed JWS history.

`@verared/trust-layer/temporal` provides `buildTemporalSidecar`,
`verifyArtifactTemporal`, `sealLedgerSnapshot` and `verifyLedgerSnapshotTemporal`.
`@verared/cloud-images/temporal` provides `attachImageTemporalSidecar` and
`verifyImageTemporal`: image bytes are verified only when the independent
content-hash status is `match`. The CLI supports
`verared temporal <bundle.json> [--json]`; run
`node examples/temporal-standalone/index.mjs` for complete offline sealed/anchored
fixtures with caller-supplied roots, pinned TCJ table, policy and evaluation time.
Adapters use `@verared/gerarion-time@0.2.0` — an **external, exactly-pinned** dependency published from [`verared/gerarion`](https://github.com/verared/gerarion) — via its root export (APW directly,
local-trust through APW); hybrid support uses `@noble/post-quantum ^0.7.1`.

### Temporal limits and runtime boundary

- `sealed` means receipt verification, **not trusted clock time**:
  `overall_trusted: false`, `clock_state: "UNKNOWN"`. With `require: "anchored"`
  it is rejected (`ANCHOR_REQUIRED`). An invalid supplied anchor is rejected even
  with `require: "sealed"`. Sidecar policy metadata cannot downgrade caller policy.
- Only `anchored` with `clock_state: "VERIFIED"` can yield `overall_trusted: true`,
  and that flag applies only to the temporal diagnostic. It never promotes the
  local v0.1 outcome or grants access, reputation or implementation authorization.
- APW DNS TXT `anchoredSeq` and GTS temporal anchoring are independent. No temporal
  field is inserted into ProofPackage or signed history. GST timestamps and
  sidecar expiry metadata never extend package expiry, cache/DNS TTLs, deadlines,
  snapshot freshness or signing-key windows.
- Both new `/temporal` runtime graphs have zero `node:*` imports, no runtime
  imports from the local-trust core and no offline network/filesystem/socket I/O.
  They run on Node and Workers without `nodejs_compat`; CI requires Deno as well.
  **The existing local-trust v0.1 core stays Node-only**, preserving its synchronous
  crypto, DNS and HTTPS APIs. Its types may be referenced with `import type` only.
- Anchoring proves an upper bound of existence under the witness policy, not
  truth, human authorship, minimum creation time or latest version. No independent
  external security audit, multi-witness quorum or full UDP Roughtime transport
  is claimed. Replay admission is host-owned (`replay: "not_checked"`). The temporal
  profile is an opt-in draft; `SPEC-PIN.json` remains `v0.1.0-draft.1`.
- UI: N/A: sin panel frontend ni interfaz UI en este repositorio.
- CSP: N/A: repositorio de librerías y CLI sin páginas HTML.

## Gatekeeper integration

Use the root `@verared/trust-layer` verifier with a trusted ingress resolver and a shared `ResolutionBudget` for host-controlled egress. Bind the verified signing key to the reader's DID before calling the bounded identity verifier in `@verared/local-trust`. Admit evidence under the appropriate profile, keep reader scores separate from public site projections in `@verared/reputation`, then evaluate the read policy with `@verared/apw/scoring`. A valid proof or public level alone does not grant access. Keep unavailable verification distinct from invalid credentials.

See the [migration and wiring guide](./docs/MIGRATION-v0.1.0-alpha.2.md) for exact signatures, fail-closed behavior and the B3 decision boundary.

The [accepted B3 ADR](./docs/decisions/ADR-0003-b3-unsigned-readers.md) describes the admission API shipped in `0.1.0`. The tag workflow publishes verified archives to npm in dependency order with provenance and runs an isolated registry smoke when `NPM_TOKEN` is configured. To validate packaging and order locally, run `node scripts/publish-npm.mjs --dry-run`.

## Release and integration status

- **Verified:** [all eight stable 0.1.0 packages under latest with Sigstore provenance](./ROADMAP.md#phase-7--npm-registry-publication), [typed Gatekeeper/B3 integration and admission tests](./ROADMAP.md#phase-6--gatekeeper-in-real-consumers-and-b3) and [runtime and CLI smoke coverage](./ROADMAP.md#phase-8--runtime-parity-and-cli).
- **Still open:** broader deployment parity, [independent ML-DSA review](./ROADMAP.md#phase-9--independent-security-and-ml-dsa-review) and the specification's independent conformance milestones. A stable library release does not change the draft specification pin.

See [`CONTRIBUTING.md`](./CONTRIBUTING.md) for DCO (`Signed-off-by`) requirements.
