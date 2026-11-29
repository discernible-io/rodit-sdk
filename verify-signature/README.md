# @rodit/verify-signature

**Version:** 0.2.0 · Depends on `@rodit/rodit-auth-be` **^10.1.0** for `--rpc` chain reads + historic publickey. · **License:** AGPL-3.0-only · **Node:** >=20

```bash
npx @rodit/verify-signature report --path ./doc.pdf --sig ./doc.filesign.json
```

Part of the [Discernible IO SDK monorepo](../README.md).

Offline-first verification for IdentyClaw **`identyclaw.filesign.v1`** detached packages. Aimed at **relying parties** who do **not** hold an IdentyClaw Passport / JWT — auditors, counterparties, CI.

For signing, use [`@rodit/sign-file`](../sign-file/) (or the Hermes / OpenClaw plugin that wraps it). For HOLA lines, use [`@rodit/verify-hola`](../verify-hola/). Claims matrix: [filesign-verification](https://github.com/discernible-io/idclawserver/blob/main/public/references/filesign-verification.md).

## Default: local crypto (no login)

Checks content hash (when `--path` / `--hash` given), `agentSig` over the JCS envelope, and prefers offline `apiChallenge` when an API Passport pubkey is available. Optional public HTTP helpers (no JWT):

- `GET /api/filesign/api-pubkey`
- `POST /api/filesign/check-hmac` (issuance only — not a full file verify)

```bash
npx @rodit/verify-signature verify --path ./doc.pdf --sig ./pkg.json
npx @rodit/verify-signature verify --hash <sha256hex> --sig ./pkg.json --api-pubkey <b64url>
npx @rodit/verify-signature report --path ./doc.pdf --sig ./pkg.json --skip-hmac-api
```

From this monorepo:

```bash
node bin/verify-signature.js report --path ./doc.pdf --sig ./pkg.json
```

## Optional: NEAR RPC (`--rpc`)

After local verify:

1. Confirm `blockHash` via NEAR `get-block` (unless `--skip-tip-check`).
2. Bind `roditId` → **current** Passport `owner_id` key via NEAR RPC (must equal `package.publicKey`).
3. Only if current key mismatches and the envelope has `blockHash`: historic bind via `GET /api/publickey/rodit_token?token_id=&block_id=` (same `--rpc` UX).

```bash
export NEAR_RPC_URL="https://rpc.mainnet.fastnear.com"
export NEAR_CONTRACT_ID="genaaaa-identyclaw-com.near"

npx @rodit/verify-signature report --path ./doc.pdf --sig ./pkg.json --rpc
```

## Commands

| Command | Description |
| --- | --- |
| `verify-signature verify ...` | Cryptographic verify (JSON). Exit `0` if `verified`. |
| `verify-signature report ...` | Same checks + human summary field. Exit `0` if `verified`. |

### Flags

| Flag | Notes |
| --- | --- |
| `--path FILE` | Hash file and compare to envelope `hash` |
| `--hash HEX` | Supply SHA-256 hex (64 lowercase) instead of / with path rules |
| `--sig PKG.json` | Detached package JSON (or wrapper with `.package`) |
| `--api-pubkey B64URL` | API Passport Ed25519 pubkey for offline `apiChallenge` |
| `--expected-addressee X` | Fail if envelope addressee differs |
| `--rpc` | Tip + current Passport key via NEAR RPC; historic publickey only on current-key mismatch |
| `--base-url URL` | Overrides `IDENTYCLAW_BASE_URL` (hmac / api-pubkey helpers only) |
| `--skip-hmac-api` | Do not call `POST /api/filesign/check-hmac` |
| `--skip-tip-check` | With `--rpc`, skip `get-block` |
| `--near-rpc-url` / `--near-contract-id` | Override RPC env for this run |

## Environment

| Variable | Default / role |
| --- | --- |
| `IDENTYCLAW_BASE_URL` | `https://api.identyclaw.com` (hmac / api-pubkey helpers) |
| `IDENTYCLAW_API_BASE` | auth-be config for historic `api_fetchpublickeybytes` (default same host) |
| `NEAR_RPC_URL` | Required with `--rpc` |
| `NEAR_CONTRACT_ID` | Required with `--rpc` |
| `NEAR_RPC_TIMEOUT` | optional (ms; auth-be default) |

## Library

```js
const { verifyFile, buildSignatureReport } = require("@rodit/verify-signature");
const { verifyFileViaRpc } = require("@rodit/verify-signature/lib/verify-rpc");

const report = await verifyFile({
  path: "./doc.pdf",
  sig: "./pkg.json",
  skipHmacApi: true
});
```

## Not claimed

Not an X.509 / AdES / QES product. Does not prove key state at signing time (current Passport key only). HMAC success only proves Identyclaw watermark issuance, not agent identity.
