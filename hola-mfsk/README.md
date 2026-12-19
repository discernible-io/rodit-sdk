# @rodit/hola-mfsk

**Version:** 0.1.2 · **License:** AGPL-3.0-only · **Node:** >=20
Isomorphic **4-tone MFSK** physical layer for IdentyClaw HOLA over the air / voice path.

> **Face ≠ proof.** This package moves framed text (usually a HOLA line or short `HEY/…` challenge). Presentation (Anam / LiveKit face) is not trust. Trust is the live HOLA line (or a short guest offer URL from `POST /api/hola/offer`). Classic dit-dah Morse is **not** the product.

## PHY (keep identical across hosts)

| Param | Value |
|-------|--------|
| Tones | **1800 / 2100 / 2400 / 2700 Hz** (2 bits/symbol) |
| Baud | **100** (~200 bps) |
| Sample rate default | 16 000 Hz (48 kHz synth also decodes) |
| Frame | AGC warmup → SOF chirp → `COBS(payload‖CRC-16)‖0x00` → EOF chirp |

Host adapters (Expo `Audio`, Web Audio, LiveKit `agent-audio`) stay **outside** this package.

## Install

```bash
npm install @rodit/hola-mfsk
```

## API

```js
const {
  encodeHolaToPcm,
  decodePcmToHola,
  decodePcmToFramedText,
  isMfskBandBusy,
  FSK_TONES_HZ,
  FSK_BAUD,
} = require("@rodit/hola-mfsk");

const { samples, sampleRate, durationMs } = encodeHolaToPcm(holaLine);
const { hola } = decodePcmToHola(float32Pcm, sampleRate);
```

Deep import: `@rodit/hola-mfsk/lib/mfsk`.

## CLI (audit / WAV)

Bit-exact HOLA transport for T4-style checks — **not** MFSK-32 @ 11025 Hz, not base32-per-symbol, not majority-vote repetition.

```bash
npx hola-mfsk encode 'HOLA/…' proof.wav
npx hola-mfsk decode proof.wav --hola
# must print the same line
```

`--rate 48000` is optional; default is 16000.

## Related

- [`@rodit/hola-qr`](../hola-qr/) — QR payload parse/build + Node PNG/RGBA encode
- [`@rodit/hola-air`](../hola-air/) — `HEY/<id>/<32hex>/<checksum>` air challenge
- [`@rodit/hola-client`](../hola-client/) — create / sign HOLA lines

## License

[AGPL-3.0-only](LICENSE)
