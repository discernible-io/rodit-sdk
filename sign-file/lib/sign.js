"use strict";

/**
 * Create identyclaw.filesign.v1 detached packages.
 * Passport host login / JWT caching stays in the agent host (Hermes/OpenClaw);
 * this package only needs jwt + nearPrivateKey + roditId.
 */

const path = require("path");
const { nearPrivateKeyToSigningSecretKey } = require("@rodit/hola-client");
const {
  FILESIGN_PROFILE,
  HASH_ALG,
  MODES,
  CLAIM_TYPES,
  DEFAULT_ISSUER_NETWORK,
  DEFAULT_PASSPORT_CONTRACT_ID,
  normalizeMode,
  validateSha256Hex,
  normalizeIssuer,
  buildIssuer,
  normalizeClaim,
  effectiveClaimType,
  buildEnvelope,
  envelopeSigningBytes,
  signEnvelope,
  apiChallengeMessage,
  apiHashChallengeMessage,
  toBase64Url,
  fromBase64Url
} = require("./envelope");
const { hashFile } = require("./hash");
const {
  DEFAULT_BASE,
  defaultBaseUrl,
  fetchHolanonce,
  fetchSignHash
} = require("./holanonce");
const { canonicalize, parseCanonicalJson } = require("./jcs");

function allowLegacyWatermark(explicit) {
  if (explicit === true) return true;
  if (explicit === false) return false;
  const v = (process.env.IDENTYCLAW_FILESIGN_ALLOW_LEGACY || "")
    .trim()
    .toLowerCase();
  return v === "1" || v === "true" || v === "yes";
}

/**
 * High-level: hash or accept user hash → holanonce → local sign → detached package.
 *
 * @param {object} opts
 * @param {string|null} [opts.path]
 * @param {string|null} [opts.hash]
 * @param {string|null} [opts.mode]
 * @param {string} opts.addressee
 * @param {string} opts.nearPrivateKey  NEAR `ed25519:…` private key
 * @param {string} opts.roditId         Passport token id (12-letter)
 * @param {string} opts.jwt             Host login JWT for GET /api/holanonce16ts
 * @param {string} [opts.baseUrl]
 * @param {string|null} [opts.filename]
 * @param {string|null} [opts.mediaType]
 * @param {boolean} [opts.soleControl]
 * @param {boolean|null} [opts.allowLegacy]
 * @param {object|null} [opts.watermark] Pre-fetched holanonce (skips network)
 * @param {object|null} [opts.issuer] Full issuer override (apiBaseUrl, network, passportContractId)
 * @param {string|null} [opts.network] Issuer network (default near-mainnet)
 * @param {string|null} [opts.passportContractId] Passport contract id for issuer
 */
async function signFile({
  path: filePath = null,
  hash: userHash = null,
  mode = null,
  addressee,
  nearPrivateKey,
  roditId,
  jwt,
  baseUrl = defaultBaseUrl(),
  filename = null,
  mediaType = null,
  soleControl = true,
  allowLegacy = null,
  watermark: suppliedWatermark = null,
  /** When true, mint via POST /api/filesign/sign-hash (WITNESS-friendly). */
  useSignHash = false,
  claim = null,
  issuer: issuerOverride = null,
  network = null,
  passportContractId = null
} = {}) {
  if (!addressee || !String(addressee).trim()) {
    throw new Error("--addressee required (agent-chosen)");
  }
  if (!nearPrivateKey) {
    throw new Error("nearPrivateKey required");
  }
  if (!roditId) {
    throw new Error("roditId required");
  }
  if (!filePath && !userHash) {
    throw new Error("provide --path and/or --hash");
  }
  if (filePath && userHash) {
    throw new Error("provide either --path or --hash, not both");
  }

  let contentMode;
  let hash;
  let resolvedPath = null;
  if (userHash) {
    contentMode = normalizeMode(mode || "prehash");
    if (contentMode !== "prehash") {
      throw new Error("user-supplied hash requires mode prehash");
    }
    hash = validateSha256Hex(userHash);
  } else {
    contentMode = normalizeMode(mode || "raw");
    if (contentMode === "prehash") {
      throw new Error("mode prehash requires --hash");
    }
    const hashed = await hashFile(filePath, { mode: contentMode });
    hash = hashed.hash;
    resolvedPath = hashed.path;
  }

  let watermark = suppliedWatermark;
  if (!watermark) {
    try {
      if (useSignHash || effectiveClaimType({ claim }) === "witness") {
        watermark = await fetchSignHash({ baseUrl, jwt, hash });
      } else {
        watermark = await fetchHolanonce({ baseUrl, jwt });
      }
    } catch (err) {
      throw new Error(
        `Issuance fetch failed (refuse sign): ${err.message || String(err)}`
      );
    }
  }

  const legacyOk = allowLegacyWatermark(allowLegacy);
  if (!watermark.blockHash && !legacyOk) {
    throw new Error(
      "Holanonce missing blockHash (watermark mint not enabled on API). " +
        "Refuse sign unless IDENTYCLAW_FILESIGN_ALLOW_LEGACY=1 or --allow-legacy"
    );
  }

  const resolvedBase = String(baseUrl || defaultBaseUrl()).replace(/\/$/, "");
  const issuer = issuerOverride
    ? normalizeIssuer(issuerOverride)
    : buildIssuer({
        apiBaseUrl: resolvedBase,
        network:
          network ||
          process.env.IDENTYCLAW_NETWORK ||
          DEFAULT_ISSUER_NETWORK,
        passportContractId:
          passportContractId ||
          process.env.NEAR_CONTRACT_ID ||
          DEFAULT_PASSPORT_CONTRACT_ID
      });

  const envelope = buildEnvelope({
    roditId,
    addressee,
    timestamp: watermark.timestamp,
    blockHash: watermark.blockHash,
    blockTime: watermark.blockTime,
    noncetsHex: watermark.noncetsHex,
    apiChallenge: watermark.apiChallenge,
    apiHashChallenge: watermark.apiHashChallenge,
    quorum: watermark.quorum,
    likely_time_difference_ms: watermark.likely_time_difference_ms,
    claim,
    hash,
    mode: contentMode,
    filename: filename || (resolvedPath ? path.basename(resolvedPath) : undefined),
    mediaType,
    soleControl: soleControl === true,
    issuer
  });

  const secretKey = nearPrivateKeyToSigningSecretKey(nearPrivateKey);
  const signed = signEnvelope(envelope, secretKey);

  return {
    ok: true,
    package: {
      envelope: signed.envelope,
      agentSig: signed.agentSig,
      publicKey: signed.publicKey
    },
    watermark: {
      algorithm: watermark.algorithm,
      requestId: watermark.requestId,
      hasBlockHash: !!watermark.blockHash,
      hasApiChallenge: !!watermark.apiChallenge,
      hasApiHashChallenge: !!watermark.apiHashChallenge,
      claimType: effectiveClaimType(signed.envelope)
    }
  };
}

module.exports = {
  FILESIGN_PROFILE,
  HASH_ALG,
  MODES,
  CLAIM_TYPES,
  DEFAULT_BASE,
  DEFAULT_ISSUER_NETWORK,
  DEFAULT_PASSPORT_CONTRACT_ID,
  defaultBaseUrl,
  canonicalize,
  parseCanonicalJson,
  normalizeMode,
  validateSha256Hex,
  normalizeIssuer,
  buildIssuer,
  normalizeClaim,
  effectiveClaimType,
  buildEnvelope,
  envelopeSigningBytes,
  signEnvelope,
  apiChallengeMessage,
  apiHashChallengeMessage,
  toBase64Url,
  fromBase64Url,
  hashFile,
  fetchHolanonce,
  fetchSignHash,
  signFile
};
