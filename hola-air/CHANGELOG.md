# Changelog

## 0.1.0 — 2026-12-05

- Initial public release: `HEY/<passportId>/<32hex>/<checksum>` air-challenge wire extracted from app `holaAirChallenge.ts`.
- Checksum uses `@rodit/hola-client` `computeHolaChecksum` (same alphabet as HOLA lines).
- API: `createAirChallenge`, `parseAirChallenge`, `extractPeerAirChallenge`, `randomNoncetsHex`.
