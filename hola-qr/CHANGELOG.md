## 0.1.2 — 2026-12-05

- `normalizeHolaInput`: require first-party verify origin for `?hola=` / `/o/{26}` (reject foreign hosts).

## 0.1.1 — 2026-12-05

- Republish after npm staged-version conflict on 0.1.0.

# Changelog

## 0.1.0 — 2026-12-05

- Initial public release: HOLA / offer / verify deep-link payload helpers extracted from app `holaText.ts` and mintclient `holaInput.js`.
- Node PNG/RGBA encode (`encodeQrPng`, `encodeQrRgba`, `pngToRgba`) for LiveKit `agent-qr` frames (depends on `qrcode` + `pngjs`).
- No React / React Native UI components — hosts own overlays and camera scanners.
- Server still mints proof strings (`POST /api/hola/offer`, demo proofs); this package does not call the API.
