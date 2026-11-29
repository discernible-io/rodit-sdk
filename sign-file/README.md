# @rodit/sign-file

**Version:** 0.1.1 · Depends on `@rodit/hola-client` **^0.1.2** for NEAR key + holanonce fetch. · **License:** AGPL-3.0-only · **Node:** >=20

```bash
npx @rodit/sign-file sign --path ./doc.pdf --addressee PEER \
  --near-private-key "$NEAR_PRIVATE_KEY" --rodit-id TOKEN --jwt "$JWT" \
  --out doc.filesign.json
```

Part of the [Discernible IO SDK monorepo](../README.md).

Create IdentyClaw **`identyclaw.filesign.v1`** detached packages (local Ed25519 + holanonce watermark). Aimed at **Passport holders** / agent hosts that already have a host JWT from `@rodit/rodit-auth-be` login.

For verification (no Passport required), use [`@rodit/verify-signature`](../verify-signature/). Host Passport login stays in the agent host (Hermes/OpenClaw) — this package does **not** mint JWTs.

## Default: hash + sign (needs JWT for holanonce)

```bash
npx @rodit/sign-file hash --path ./doc.pdf
npx @rodit/sign-file sign --path ./doc.pdf --addressee PEER \
  --near-private-key "$NEAR_PRIVATE_KEY" --rodit-id TOKEN --jwt "$JWT" \
  --out doc.filesign.json
```

From this monorepo:

```bash
node bin/sign-file.js hash --path ./doc.pdf
node bin/sign-file.js sign --path ./doc.pdf --addressee PEER \
  --near-private-key "$NEAR_PRIVATE_KEY" --rodit-id TOKEN --jwt "$JWT"
```

Refuse-to-sign without tip watermark unless `--allow-legacy` / `IDENTYCLAW_FILESIGN_ALLOW_LEGACY=1`.

## Commands

| Command | Description |
| --- | --- |
| `sign-file hash ...` | SHA-256 of file (`raw` or `jcs`). JSON to stdout. |
| `sign-file sign ...` | Holanonce + local Ed25519 → detached package JSON. |

### Flags (`sign`)

| Flag | Notes |
| --- | --- |
| `--path FILE` | Hash file (`raw` / `jcs`) |
| `--hash HEX` | Supply SHA-256 hex (mode `prehash`); exclusive with `--path` |
| `--mode raw\|jcs\|prehash` | Content hashing mode |
| `--addressee ID` | Required agent-chosen addressee |
| `--near-private-key KEY` | NEAR `ed25519:…` private key |
| `--rodit-id ID` | Passport token id |
| `--jwt JWT` | Host login JWT for `GET /api/holanonce16ts` |
| `--out FILE` | Write package JSON (also printed) |
| `--base-url URL` | Overrides `IDENTYCLAW_BASE_URL` (also signed into `envelope.issuer.apiBaseUrl`) |
| `--allow-legacy` | Allow sign when holanonce lacks `blockHash` |
| `--filename` / `--media-type` | Optional envelope metadata |

Each signed package includes a signed **`envelope.issuer`** block so verifiers can discover how to check it without ambient config:

```json
"issuer": {
  "apiBaseUrl": "https://api.identyclaw.com",
  "network": "near-mainnet",
  "passportContractId": "genaaaa-identyclaw-com.near"
}
```

## Environment

| Variable | Default / role |
| --- | --- |
| `NEAR_PRIVATE_KEY` / `IDENTYCLAW_NEAR_PRIVATE_KEY` | Signing key |
| `RODIT_ID` / `IDENTYCLAW_RODIT_ID` | Passport id |
| `IDENTYCLAW_JWT` | Host session JWT |
| `IDENTYCLAW_BASE_URL` | `https://api.identyclaw.com` (holanonce + `issuer.apiBaseUrl`) |
| `IDENTYCLAW_NETWORK` | `near-mainnet` → `issuer.network` |
| `NEAR_CONTRACT_ID` | `genaaaa-identyclaw-com.near` → `issuer.passportContractId` |
| `IDENTYCLAW_FILESIGN_ALLOW_LEGACY` | `1` / `true` / `yes` → allow missing tip |

## Library

```js
const { signFile, hashFile } = require("@rodit/sign-file");

const result = await signFile({
  path: "./doc.pdf",
  addressee: "PEERTOKENID",
  nearPrivateKey: process.env.NEAR_PRIVATE_KEY,
  roditId: "abcdefghijkl",
  jwt: process.env.IDENTYCLAW_JWT,
});
```

## Not claimed

Not an X.509 / AdES / QES product. Agent hosts remain responsible for Passport session (JWT) lifecycle.
