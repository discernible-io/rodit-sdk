## 0.1.2 — 2026-12-05

- Add `hola-mfsk` CLI (`encode` / `decode` mono s16le WAV) so audit/host tooling uses this PHY instead of hand-rolled MFSK-32 codecs.

## 0.1.1 — 2026-12-05

- Republish after npm staged-version conflict on 0.1.0.

# Changelog

## 0.1.0 — 2026-12-05

- Initial public release: isomorphic 4-tone MFSK PHY extracted from IdentyClaw app `src/lib/fsk.ts`.
- Tones **1800 / 2100 / 2400 / 2700 Hz**, **100 baud**, **2 bits/symbol**.
- Air packet: AGC warmup → SOF chirp → COBS(payload‖CRC-16)‖0x00 → EOF chirp.
- API: `encodeHolaToPcm`, `decodePcmToHola` / `decodePcmToFramedText`, carrier sense (`isMfskBandBusy` / `scoreMfskBandBusy`), SOF/EOF helpers.
- Golden tests ported from app `scripts/test-fsk.ts`.
- Host I/O (Expo audio, Web Audio, LiveKit tracks) stays outside this package.
