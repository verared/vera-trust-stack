# temporal-standalone (ejemplo mínimo, neutral)

Ejemplo ejecutable y autocontenido (Node >= 24, sin ninguna referencia a
Portaless ni a ningún host) que verifica **offline** dos bundles de sidecar
temporal del perfil v0.2:

- `fixtures/sealed-bundle.json` — snapshot finalizado del ledger sellado
  (`sealed`): `accepted=true` pero `overall_trusted=false`, reloj `UNKNOWN`.
- `fixtures/anchored-bundle.json` — mismo artefacto con ancla de testigo
  `gusroughtime-001` válida (`bindingProfile: gst-v2-jcs-sha256/1`):
  `anchored`, `overall_trusted=true`, `clock_state=VERIFIED`,
  `source=witness-window` (solo cota superior de existencia).

Consumo: `@verared/trust-layer/temporal` (adaptador opt-in, subpath separado
del core v0.1) sobre `@verared/gerarion-time` (export raíz `"."`, Web-API
puro). La emisión de recibos GST v2 la realiza el emisor autorizado; aquí
solo se verifica.

```bash
npm install
npm start
```

Los fixtures se regeneran con el helper de tests del monorepo
(`tests/helpers/temporal-issuer.ts`, emisor GST v2 de prueba con
`@noble/post-quantum` 0.7.x + Ed25519 WebCrypto; solo para tests/ejemplos).

Nota: el subpath `@verared/trust-layer/temporal` se publica con el próximo
release del stack que incluya este adaptador; hasta entonces el ejemplo
puede ejecutarse contra el build del workspace del monorepo.
