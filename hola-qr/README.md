# @rodit/hola-qr

**Version:** 0.1.2 · **License:** AGPL-3.0-only · **Node:** >=20
IdentyClaw **QR payload** parse/build plus **Node** PNG/RGBA encode for LiveKit `agent-qr` frames.

> **Face ≠ proof.** A QR carries a HOLA deep link or a short guest offer URL (`/o/{26}`). Anam/LiveKit face tracks are presentation only. The API mints proof **strings**, not pixels.

## Install

```bash
npm install @rodit/hola-qr
```

## Payload (isomorphic)

```js
const {
  extractHolaFromQrPayload,
  extractOfferRedeemToken,
  buildVerifyDeepLink,
  buildOfferUrl,
  normalizeHolaInput,
} = require("@rodit/hola-qr");

const parsed = extractHolaFromQrPayload(scanned);
const offer = extractOfferRedeemToken("https://verify.identyclaw.com/o/…");
const href = buildVerifyDeepLink(hola, tokenId, {
  verifyOrigin: "https://verify.identyclaw.com",
});
```

Deep import: `@rodit/hola-qr/lib/payload` (no Node graphics deps needed if tree-shaken by host; package still lists `qrcode`/`pngjs`).

## Node encode (LiveKit)

```js
const { encodeQrRgba } = require("@rodit/hola-qr/lib/encode-node");

const { rgba, width, height } = await encodeQrRgba(deepLink, { width: 360 });
```

## Related

- [`@rodit/hola-mfsk`](../hola-mfsk/) — acoustic MFSK PHY
- [`@rodit/hola-air`](../hola-air/) — `HEY/…` challenge wire
- [`@rodit/hola-client`](../hola-client/) — create / sign HOLA

## License

[AGPL-3.0-only](LICENSE)
