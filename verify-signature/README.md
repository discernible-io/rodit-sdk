# @rodit/verify-signature

**Version:** 0.3.1 · Depends on `@rodit/rodit-auth-be` **^10.1.2** for `--rpc` chain reads + tip-first publickey key@time. · **License:** AGPL-3.0-only · **Node:** >=20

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

## Self-contained issuer (signed)

Packages from `@rodit/sign-file` ≥0.1.1 include signed `envelope.issuer`:

- `apiBaseUrl` — used for `api-pubkey` / `check-hmac` when `--base-url` / `IDENTYCLAW_BASE_URL` are unset
- `network` — e.g. `near-mainnet` (informational; RPC still uses archival defaults)
- `passportContractId` — used for `--rpc` when `NEAR_CONTRACT_ID` / `--near-contract-id` are unset

CLI overrides still win; a mismatch vs signed issuer is noted in `reasons` (soft warning). Legacy packages without `issuer` keep working with today’s defaults.

## Optional: NEAR RPC (`--rpc`)

After local verify:

1. Confirm `blockHash` via NEAR `get-block` (unless `--skip-tip-check`).
2. When the envelope has `blockHash`: bind `roditId` → Passport key **at tip** via `GET /api/publickey/rodit_token?token_id=&block_id=` (`historicTried: true`). This is the court-ready check — a pre-rotation signature must still verify after key rotation.
3. When there is no `blockHash`: bind against the **current** Passport `owner_id` key via NEAR RPC only (`historicTried: false`).

Tip checks need an **archival** (or other long-retention) RPC. FastNear and `rpc.mainnet.near.org` are **pruned** (~1 day): `UNKNOWN_BLOCK` there is not proof the tip is missing. This client defaults to archival and **does not** fall tip `get-block` through to a pruned alternate after a 429.

```bash
# NEAR_RPC_URL defaults to archival if unset; set explicitly if you prefer:
export NEAR_RPC_URL="https://archival-rpc.mainnet.near.org"
# Passport contract: env/flag, else envelope.issuer.passportContractId
# (IdentyClaw mainnet: genaaaa-identyclaw-com.near)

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
| `--rpc` | Tip + Passport key@time via publickey (`block_id`); current NEAR key only when tip absent |
| `--base-url URL` | Overrides issuer / `IDENTYCLAW_BASE_URL` (hmac / api-pubkey helpers) |
| `--skip-hmac-api` | Do not call `POST /api/filesign/check-hmac` |
| `--skip-tip-check` | With `--rpc`, skip `get-block` |
| `--near-rpc-url` / `--near-contract-id` | Override RPC env for this run (contract else from `envelope.issuer`) |

## Environment

| Variable | Default / role |
| --- | --- |
| `IDENTYCLAW_BASE_URL` | Fallback when package has no `issuer.apiBaseUrl`: `https://api.identyclaw.com` |
| `IDENTYCLAW_API_BASE` | auth-be config for historic `api_fetchpublickeybytes` (default same host) |
| `NEAR_RPC_URL` | Default `https://archival-rpc.mainnet.near.org` with `--rpc`. Tip `get-block` always uses archival (or another non-pruned URL you set); pruned FastNear is not used as a tip fallback. |
| `NEAR_CONTRACT_ID` | With `--rpc`: env/flag, else `envelope.issuer.passportContractId`. IdentyClaw mainnet: `genaaaa-identyclaw-com.near` |
| `NEAR_RPC_TIMEOUT` | optional (ms; auth-be default **5000**) |
| `NEAR_RPC_429_MAX_RETRIES` | optional; same-URL retries on HTTP 429 before any alternate (auth-be default **2**) |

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
