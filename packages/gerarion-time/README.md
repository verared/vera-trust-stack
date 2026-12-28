# @verared/gerarion-time

Núcleo temporal determinista de Gerarion (GUS/TCJ) y verificador offline de
recibos GST v2, empaquetado para npm. **100% Web-API puro**: cero imports
`node:*` en `src/` y `dist/` — ejecuta en Node >= 20.19 (verificado en CI con
Node 24; `@noble/post-quantum@0.7.1` requiere Node >= 20.19), Deno y
Cloudflare Workers (workerd sin `nodejs_compat`).

**Estado: `0.2.0` (estable dentro de 0.x, publicado con `--tag latest`).** El
corte `0.2.0` incluye P2-B (anclaje offline + puente TCJ ↔ UTC) sobre el núcleo
de `0.1.0-alpha.1`; se publica vía OIDC/provenance solo tras el tag humano
`gerarion-time-v0.2.0`. **Estable no implica auditoría criptográfica externa
ni promesa de compatibilidad 1.x**: sin auditoría independiente, revisar los
Honest Limits antes de usar en producción.

## Instalación

```bash
npm install @verared/gerarion-time
```

## Uso

### Núcleo determinista (calendario GUS/TCJ)

El paquete re-exporta de forma tipada el núcleo determinista de
`web/engine/core.mjs` (fuente única de verdad, embebido verbatim en el
build):

```js
import { parse, quickVerify, instantFromParts, canonicalOf } from "@verared/gerarion-time";

quickVerify("2031DY-03-08-T-09:30:00-SC-TCJ+0"); // true
const d = parse("2031DY-03-08-T-09:30:00-SC-TCJ+0");
canonicalOf(d); // forma canónica
```

### Verificador offline de recibos GST v2 (fail-closed)

```js
import { verifyGstV2Offline } from "@verared/gerarion-time";

const result = await verifyGstV2Offline(envelope, "sha256:<digest-del-artefacto>", {
  trustedIssuers: {
    "emisor-autorizado": {
      ed25519: "<hex pub Ed25519 autorizada>",
      mldsa: "<hex pub ML-DSA autorizada>",
    },
  },
});
// { verdict: "sealed" | "invalid" | "unsupported", sealed, code, reason,
//   anchored: false, overall_trusted: false, clock_state: "UNKNOWN" }
```

- `sealed`: **política explícita de emisores autorizados** con llaves que
  coinciden exactamente con las del sobre (las llaves embebidas solas NO
  bastan; sin `trustedIssuers` → `invalid`/`MISSING_ISSUER_POLICY`),
  coherencia temporal interna ts/ins/nanos verificada con el núcleo GUS,
  `event_hash` exacto, tamaño dentro del límite (bytes UTF-8 reales,
  64 KiB por defecto) y doble firma híbrida Ed25519 + ML-DSA válida sobre
  `GUS3-GST-V2\x00 + JCS(payload)`.
- `invalid`: firma, digest, JCS, llave, escala, versión, emisor no
  autorizado (`UNAUTHORIZED_ISSUER` / `KEY_NOT_AUTHORIZED`), incoherencia
  temporal (`TEMPORAL_FIELD_MISMATCH`) o tamaño excedido
  (`ENVELOPE_TOO_LARGE`) inválidos.
- `unsupported`: backend ML-DSA ausente (`ml_dsa_unavailable`) o
   algoritmo/perfil no soportado.

También se aceptan texto JSON y bytes `Uint8Array` UTF-8: se rechazan BOM,
claves duplicadas (incluidas claves escapadas equivalentes), UTF-8 inválido,
surrogates aislados y enteros Number fuera del rango seguro. Los objetos se
copian antes de cualquier `await`, sin ejecutar getters/toJSON. Los objetos
planos congelados son válidos; ciclos/prototipos ajenos a JSON no lo son.
Para datos de red usa texto/bytes: un objeto ya parseado no conserva evidencia
de claves duplicadas. Todo fallo devuelve un resultado estructurado.

El perfil formal [gst-v2-jcs-sha256/1](../../docs/en/profiles/gst-v2-jcs-sha256-1.md)
define la preimagen de P2-B: `SHA-256(UTF8(JCS(GST completo, incluidas sigs,
sin sidecar externo)))`, exactamente 32 bytes. No es el mensaje de firma GST,
que sigue excluyendo `sigs`. El documento incluye esquema, límites, diferencias
defensivas frente al validador Python e inventario de códigos de error.

## P2-B: anclaje offline y puente TCJ ↔ UTC

La API de P2-B es separada del verificador anterior. El corte `0.2.0` es el
primer release estable que incluye P2-B; las versiones `0.1.0-alpha.1`
(`latest` histórico) y `0.2.0-alpha.1` (`next`) no son el release estable.

```ts
import {
  computeGstAnchorNonce, verifyTemporalReceiptV2,
  unixToTcjChecked, tcjToUnixChecked,
} from "@verared/gerarion-time";

// gstBytes, artifactHash y witnessBytes son artefactos externos.
// roots, table, trustedPolicy y evaluationTimeUtc son configuración/contexto
// confiables del llamador, nunca claves/tabla/hora copiadas de la prueba.
const expectedNonce = await computeGstAnchorNonce(gstBytes);
const result = await verifyTemporalReceiptV2({
  gstReceipt: gstBytes,
  expectedEventHash: artifactHash,
  anchorProof: witnessBytes,
  expectedNonce,
  trustedRoots: roots,
  tcjTable: table,
  policy: { ...trustedPolicy, require: "anchored" },
  evaluationTimeUtc,
});
if (!result.accepted || result.verdict !== "anchored") {
  throw new Error(`${result.code}: ${result.reason}`);
}
console.log(result.window.upper); // { seconds: bigint, nanos: number }

const converted = await unixToTcjChecked(
  evaluationTimeUtc, table, trustedPolicy.allowedTableDigest,
);
if (converted.ok) {
  const inverse = await tcjToUnixChecked(
    converted.value, table, trustedPolicy.allowedTableDigest,
  );
  console.log(inverse);
}
```

`IssuerRoot` autoriza `(issuer,kid)` y ambas claves híbridas. `WitnessRoot`
autoriza un ID y una clave Ed25519 externa. Cada registro declara
`validFrom`, `validUntil`, `revokedAt` como `{seconds: bigint,nanos:number}`
o null explícito. No hay raíces ni tabla por defecto. El digest independiente
de la tabla debe coincidir con sus bytes canónicos, además del campo `digest`.

`computeGstAnchorNonce` valida estructura/coherencia y calcula el compromiso:
no autentica claves ni firmas por sí solo. Un recibo malformado rechaza con
`P2Error` y código; la API temporal y las conversiones devuelven resultados
estructurados ante datos hostiles. El puerto TypeScript `WitnessTransport`
solo declara `obtain({nonce,signal})`; no implementa transporte ni se invoca
dentro de la verificación offline.

- `unverified`: GST/registro inválido o backend/perfil no soportado; nunca éxito.
- `sealed`: firmas y registro GST válidos; `overall_trusted:false`, reloj UNKNOWN.
  Sin ancla, solo se acepta si la política pide sealed. Si pide anchored,
  devuelve `ANCHOR_REQUIRED`, `accepted:false`.
- `anchored`: ancla, binding, raíces, vigencias, tabla y política verificados;
  `overall_trusted:true`, reloj VERIFIED **del testigo**, no del reloj local,
  y `source:"witness-window"`. Una ancla inválida suministrada se rechaza
  también bajo `require:"sealed"`; no hay degradación silenciosa.

El horizonte de la tabla es inclusivo con nanos cero; +1 ns o un segundo
posterior se rechaza como `TABLE_EXTRAPOLATED`. No se inventan etiquetas
Unix para huecos de intercalares (`UTC_GAP`), ni se acepta smear. El formato
canónico de tabla, reglas de vigencia, incertidumbre y frescura se definen
en el [perfil formal](../../docs/en/profiles/gst-v2-jcs-sha256-1.md#8-digest-pinned-tcj-table).

**Límite honesto:** anchored solo prueba una cota superior de existencia bajo
la política elegida; no prueba veracidad del contenido, autoría humana, fecha
mínima de creación, última versión ni honestidad del reloj del testigo. No hay
quorum multi-testigo ni protocolo UDP Roughtime completo. Todas las ramas de
P2-B mantienen `replay:"not_checked"`: la admisión atómica sigue fuera del
verificador. Las coordenadas bigint del resultado requieren codificación
explícita si una aplicación quiere serializarlas como JSON.

## Honest Limits

- **0.x estable sin auditoría externa**: versión `0.2.0`; "estable" no
  significa auditado criptográficamente ni cubierto por una promesa 1.x.
- **ML-DSA sin auditoría independiente**: la rama post-cuántica usa
  `@noble/post-quantum`, que no ha sido auditada por terceros.
- **API legacy intacta**: `verifyGstV2Offline` sigue devolviendo solo sealed /
  invalid / unsupported y nunca eleva UNKNOWN a VERIFIED. P2-B es una API
  separada que consume pruebas externas; no emite GST ni obtiene testigos.
- **Admisión anti-replay atómica**: responsabilidad del host. Este contrato
  es puro y sin estado mutable oculto; la deduplicación de nonces/seq
  (p. ej. contra un `ReplayStore` transaccional) debe implementarla el
  llamador como operación atómica.
- **Límite de tamaño**: por defecto los sobres superiores a 64 KiB se
  rechazan (`ENVELOPE_TOO_LARGE`), configurable con `maxBytes` hasta 1 MiB.
  La profundidad por defecto es 32 (`maxDepth`, máximo 64). Ambos límites
  deben ser enteros seguros positivos; no se permiten Infinity ni límites
  ilimitados. Las firmas/llaves GST son hex estricto, no base64.

`npm run check:pure` comprueba src/dist y los grafos transitivos Node/browser,
incluido el import dinámico ML-DSA: builtins Node con o sin `node:` provocan
salida no cero. Los tests verifican también el tarball instalado y sus tipos
reales con `tsc --noEmit`; los drivers de tooling pueden usar Node.

Los smokes `node test/smoke-tarball.mjs node|deno|workers` consumen el tarball
instalado y prueban sealed y anchored. El workflow ejecuta los tres modos;
Workers no usa `nodejs_compat`. Un Deno ausente localmente se reporta omitido.

## Licencia

Apache-2.0. Ver `LICENSE` y `NOTICE`.

---

## Vera Trust Stack integration (absorbed in M-07, v0.2.1)

This package is absorbed verbatim (Apache-2.0) from `verared/gerarion` into the
`verared/vera-trust-stack` monorepo as its ninth workspace package
(`packages/gerarion-time`). Integration notes:

- **Build:** the root `npm run build` compiles this package with a full NodeNext
  `tsc` emit (`tsconfig.build.json`, extending the root `tsconfig.base.json`) and
  ships the vendored verbatim core as `dist/core.mjs` + `dist/core.d.mts`
  (committed under `src/`; the upstream build copied it from
  `verared/gerarion/web/engine/core.mjs`, which this repo does not depend on).
- **Purity:** `scripts/check-no-node-imports.mjs` runs as part of the build and
  enforces 0 `node:*` imports across `src/`, `dist/` and the transitive runtime
  graphs.
- **Tests:** the root `npm test` runs the self-contained suites
  (`test/pack.test.mjs`, `test/pure.test.mjs`, `test/spec-v02-profile.test.mjs`).
  The Python-oracle parity suites (`test/parity.test.mjs`, `test/verify.test.mjs`,
  `test/negatives.test.mjs`, `test/temporal.test.mjs`, `test/hardening.test.mjs`,
  `test/jcs-edge.test.mjs`) require the `gerarion` Python package importable and
  run via `npm run test:gerarion-time:oracle` where that reference implementation
  is available (e.g. inside `verared/gerarion`).
- **Adaptations vs upstream:** `package.json` points at this repository, uses the
  stack conventions (`engines: >=24`, `main`/`types`, exact internal pins,
  `veraredSpecCommit` traceability) and `test/pack.test.mjs` resolves `tsc` from
  the hoisted root `node_modules`. Source and test logic are otherwise verbatim.
