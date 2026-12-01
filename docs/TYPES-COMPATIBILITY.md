# Declaration compatibility after v0.2.0

## Reproduced cause

Removing `--skipLibCheck` from the isolated tarball consumer under TypeScript
5.6.3 produces `TS2315: Type 'Uint8Array' is not generic` in
`@verared/gerarion-time/dist/gst-v2.d.ts:1`. The published declaration of
`GST_V2_DOMAIN` is inferred as `Uint8Array<ArrayBuffer>` by its TypeScript 5.9
producer. Generic typed arrays were introduced in TypeScript 5.7. This is a
declaration-language floor, not a cryptographic or runtime incompatibility.

## Chosen boundary

The stack development compiler is `~5.7.3`. Its actual locked version is 5.7.3.
The strict NodeNext tarball smoke now checks all 22 installed entrypoints and the
Gatekeeper consumer **without** `skipLibCheck`. Public runtime APIs, package
versions, dependency DAG, publication authentication and the specification pin
are unchanged. Consumers of the published v0.2 temporal declaration surface
should use TypeScript 5.7 or newer; TS 5.6 is not claimed to fully check that
external declaration. No upstream published bytes are patched locally.

An initial `^5.7.3` probe resolved to 5.9.3 and exposed a separate source-build
issue: its narrowed WebCrypto `BufferSource` excludes `SharedArrayBuffer`-backed
views, while older APW helpers annotate their results as broad `Uint8Array`.
The three affected verification sites are attestation, history-log and site-jws.
Pinning the 5.7 minor avoids mixing that unrelated buffer migration into this
declaration fix. Adopting 5.9 requires a separately tested source-level buffer
ownership change, not suppressing declaration errors or adding unchecked casts.

## Reproduce

Run `npm ci` and `npm run smoke:types` on Node 24. The smoke packs all eight
packages, installs them in an isolated consumer and checks every exported value
against the declaration surface with `--noEmit --strict --module NodeNext`.
