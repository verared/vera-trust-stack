# Changelog

## [0.2.0]

Release preparation; publication follows human review, merge and creation of the
`v0.2.0` tag. All eight packages and internal workspace dependencies move in
lockstep to `0.2.0`; the v0.1 APIs and frozen proof wire formats remain intact.

### Added

- Opt-in `@verared/trust-layer/temporal`: external artifact sidecars and finalized
  ledger snapshot verification over `@verared/gerarion-time@^0.2.0` (root export).
- Opt-in `@verared/cloud-images/temporal`: temporal evidence over the exact image
  JWS, separate from the signed image payload and image-byte verification.
- Opt-in `@verared/apw/temporal`: canonical external ProofPackage bytes or exact
  compact JWS bytes, subject/receipt/nonce binding and fail-closed offline temporal
  diagnostics. Artifact substitution returns `NONCE_MISMATCH`. No fields are
  inserted into ProofPackage or signed history; `anchoredSeq` remains DNS-only.
- Opt-in `@verared/local-trust/temporal`: diagnostic composition with an existing
  v0.1 verification outcome, retaining the original outcome without promotion or
  access grants. The host supplies the same handoff used by its local verifier.
- CLI temporal bundle verification and `examples/temporal-standalone/` with sealed
  and anchored offline examples. Hybrid test issuance uses
  `@noble/post-quantum ^0.7.1` (also used by trust-layer).
- All 22 public entrypoints covered by tarball and declaration smokes. New temporal
  subpaths exercise anchored, sealed, missing-anchor and invalid-anchor cases on
  Node and Workers; CI also requires Deno.

### Security and honest limits

- Temporal diagnostics execute only on explicit subpath calls. Both new
  `/temporal` runtime graphs have zero Node builtin imports and perform no
  network/filesystem/socket I/O. **The existing local-trust v0.1 core remains
  Node-only**, including its crypto, DNS and HTTPS transport. Its runtime code and
  synchronous APIs are unchanged; the portable subpath uses only core type imports.
- `sealed` never yields `overall_trusted: true`. Only `anchored` with
  `clock_state: "VERIFIED"` does; `require: "anchored"` rejects an absent anchor
  with `ANCHOR_REQUIRED`. Invalid supplied anchors reject even under sealed policy.
- GTS temporal anchoring is independent of APW DNS TXT `anchoredSeq`. GST timestamps
  and sidecar expiry metadata never extend ProofPackage `expiresAt`, DNS/cache TTLs,
  deadlines, snapshot freshness or signing-key validity windows.
- A valid APW identity, sealed receipt or anchored temporal diagnostic does not
  confer access, reputation admission or implementation authorization. Anchoring
  proves an upper bound of existence under the configured witness policy, not
  content truth, human authorship, a minimum creation date or latest-version status.
- Replay admission remains host-owned (`replay: "not_checked"`); no multi-witness
  quorum, full UDP Roughtime transport or independent external security audit is
  claimed. The temporal specification profile remains an opt-in draft.
- `SPEC-PIN.json` stays at `v0.1.0-draft.1`. Apache-2.0, the layer DAG, host
  neutrality, eight exact release tarballs and the existing `NPM_TOKEN` publication
  authentication are preserved. Net, reputation and identity-atproto have only
  version/internal-range changes.
- UI: N/A: sin panel frontend ni interfaz UI en este repositorio.
- CSP: N/A: repositorio de librerías y CLI sin páginas HTML.
