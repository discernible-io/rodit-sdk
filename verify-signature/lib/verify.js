"use strict";

/**
 * Offline-first verify for identyclaw.filesign.v1 detached packages.
 * Ported (verify half only) from hermes-identyclaw-auth file-sign.
 */

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const nacl = require("tweetnacl");
const { canonicalize, parseCanonicalJson } = require("./jcs");

const FILESIGN_PROFILE = "identyclaw.filesign.v1";
const HASH_ALG = "sha256";
const MODES = Object.freeze(["raw", "jcs", "prehash"]);
const CLAIM_TYPES = Object.freeze([
  "authorship",
  "witness",
  "declaration",
  "approval",
  "receipt"
]);
const DEFAULT_BASE = "https://api.identyclaw.com";
const HEX64 = /^[0-9a-f]{64}$/;

/** Stable network id for IdentyClaw Passport binding (signed in issuer). */
const DEFAULT_ISSUER_NETWORK = "near-mainnet";
/** IdentyClaw mainnet Passport contract (signed in issuer). */
const DEFAULT_PASSPORT_CONTRACT_ID = "genaaaa-identyclaw-com.near";

function defaultBaseUrl() {
  return process.env.IDENTYCLAW_BASE_URL || DEFAULT_BASE;
}

function toBase64Url(bytes) {
  return Buffer.from(bytes)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

function fromBase64Url(text) {
  const s = String(text || "")
    .replace(/-/g, "+")
    .replace(/_/g, "/");
  const pad = s.length % 4 === 0 ? "" : "=".repeat(4 - (s.length % 4));
  return new Uint8Array(Buffer.from(s + pad, "base64"));
}

function normalizeMode(mode) {
  const m = (mode || "raw").toString().trim().toLowerCase();
  if (!MODES.includes(m)) {
    throw new Error(`Unknown mode ${JSON.stringify(mode)}; expected raw|jcs|prehash`);
  }
  return m;
}

function validateSha256Hex(hex) {
  const h = String(hex || "")
    .trim()
    .toLowerCase();
  if (!HEX64.test(h)) {
    throw new Error("hash must be 64 lowercase hex characters (SHA-256)");
  }
  return h;
}

/**
 * Normalize signed issuer discovery fields (Level B self-contained packages).
 * @returns {{ apiBaseUrl: string, network: string, passportContractId: string }}
 */
function normalizeIssuer(issuer) {
  if (!issuer || typeof issuer !== "object") {
    throw new Error("issuer required (object with apiBaseUrl, network, passportContractId)");
  }
  const apiBaseUrl = String(issuer.apiBaseUrl || "")
    .trim()
    .replace(/\/$/, "");
  const network = String(issuer.network || "")
    .trim()
    .toLowerCase();
  const passportContractId = String(issuer.passportContractId || "").trim();
  if (!apiBaseUrl) throw new Error("issuer.apiBaseUrl required");
  if (!/^https?:\/\//i.test(apiBaseUrl)) {
    throw new Error("issuer.apiBaseUrl must be an http(s) URL");
  }
  if (!network) throw new Error("issuer.network required");
  if (!passportContractId) throw new Error("issuer.passportContractId required");
  return { apiBaseUrl, network, passportContractId };
}

/**
 * Build issuer from known defaults (tests / fixture helpers).
 */
function buildIssuer({
  apiBaseUrl,
  network = DEFAULT_ISSUER_NETWORK,
  passportContractId = DEFAULT_PASSPORT_CONTRACT_ID
} = {}) {
  return normalizeIssuer({ apiBaseUrl, network, passportContractId });
}

/**
 * Resolve API base URL: explicit option → signed issuer → env/default.
 * @param {string|null|undefined} explicit
 * @param {object|null|undefined} envelope
 */
function resolveVerifyBaseUrl(explicit, envelope) {
  if (explicit != null && String(explicit).trim()) {
    return String(explicit).trim().replace(/\/$/, "");
  }
  const fromIssuer = envelope?.issuer?.apiBaseUrl;
  if (fromIssuer != null && String(fromIssuer).trim()) {
    return String(fromIssuer).trim().replace(/\/$/, "");
  }
  return String(defaultBaseUrl()).replace(/\/$/, "");
}

/**
 * Build the unsigned envelope object (undefined fields omitted).
 * Exported for tests / fixture builders (CLI does not sign).
 */
function normalizeClaim(claim) {
  if (claim == null) return undefined;
  if (typeof claim !== "object") {
    throw new Error("claim must be an object with type (and optional statement)");
  }
  const type = String(claim.type || "")
    .trim()
    .toLowerCase();
  if (!CLAIM_TYPES.includes(type)) {
    throw new Error(
      `claim.type must be one of ${CLAIM_TYPES.join("|")}; got ${JSON.stringify(claim.type)}`
    );
  }
  const out = { type };
  if (claim.statement != null && String(claim.statement).length > 0) {
    out.statement = String(claim.statement);
  }
  return out;
}

function effectiveClaimType(envelope) {
  const t = envelope?.claim?.type;
  if (!t) return "authorship";
  return String(t).trim().toLowerCase();
}

function buildEnvelope({
  roditId,
  keyRef,
  addressee,
  timestamp,
  blockHash,
  blockTime,
  noncetsHex,
  apiChallenge,
  apiHashChallenge,
  quorum,
  likely_time_difference_ms,
  claim,
  hash,
  mode,
  filename,
  mediaType,
  soleControl,
  issuer,
  profile = FILESIGN_PROFILE,
  hashAlg = HASH_ALG
} = {}) {
  if (!roditId) throw new Error("roditId required");
  if (!addressee || !String(addressee).trim()) {
    throw new Error("addressee required (agent-chosen; not part of API challenge)");
  }
  if (!timestamp) throw new Error("timestamp required");
  if (!noncetsHex) throw new Error("noncetsHex required");

  const envelope = {
    profile,
    roditId: String(roditId).toLowerCase(),
    keyRef: keyRef || `rodit:${String(roditId).toLowerCase()}`,
    addressee: String(addressee).trim(),
    timestamp: String(timestamp),
    noncetsHex: String(noncetsHex).toUpperCase(),
    hashAlg,
    hash: validateSha256Hex(hash),
    mode: normalizeMode(mode)
  };
  if (blockHash) envelope.blockHash = String(blockHash);
  if (blockTime) envelope.blockTime = String(blockTime);
  if (apiChallenge) envelope.apiChallenge = String(apiChallenge);
  if (apiHashChallenge) envelope.apiHashChallenge = String(apiHashChallenge);
  if (Array.isArray(quorum) && quorum.length) {
    envelope.quorum = quorum.map((s) => String(s));
  }
  if (
    likely_time_difference_ms != null &&
    Number.isFinite(Number(likely_time_difference_ms))
  ) {
    envelope.likely_time_difference_ms = Number(likely_time_difference_ms);
  }
  const normalizedClaim = normalizeClaim(claim);
  if (normalizedClaim) envelope.claim = normalizedClaim;
  if (filename) envelope.filename = String(filename);
  if (mediaType) envelope.mediaType = String(mediaType);
  if (soleControl === true) envelope.soleControl = true;
  if (issuer != null) envelope.issuer = normalizeIssuer(issuer);
  return envelope;
}

function envelopeSigningBytes(envelope) {
  if (!envelope || typeof envelope !== "object") {
    throw new Error("envelope required");
  }
  if (envelope.profile !== FILESIGN_PROFILE) {
    throw new Error(`Unknown profile ${JSON.stringify(envelope.profile)}`);
  }
  return new TextEncoder().encode(canonicalize(envelope));
}

/**
 * Sign envelope with tweetnacl 64-byte secret key (test / fixture helper).
 */
function signEnvelope(envelope, secretKey) {
  if (!(secretKey instanceof Uint8Array) || secretKey.length !== 64) {
    throw new Error("secretKey must be a 64-byte Ed25519 secret key (tweetnacl)");
  }
  const bytes = envelopeSigningBytes(envelope);
  const sig = nacl.sign.detached(bytes, secretKey);
  const publicKey = secretKey.slice(32);
  return {
    envelope,
    agentSig: toBase64Url(sig),
    publicKey: toBase64Url(publicKey)
  };
}

function apiChallengeMessage(blockHash, timestamp) {
  return `${blockHash}\n${timestamp}`;
}

function apiHashChallengeMessage({ blockHash, blockTime, timestamp, hash }) {
  const tip = blockHash && String(blockHash).trim() ? String(blockHash).trim() : "-";
  const bt =
    blockTime && String(blockTime).trim() ? String(blockTime).trim() : "-";
  const ts = String(timestamp || "").trim();
  const h = validateSha256Hex(hash);
  return `${tip}\n${bt}\n${ts}\n${h}`;
}

function resolveApiPublicKeyBytes(apiPublicKey) {
  let pk;
  if (apiPublicKey instanceof Uint8Array) {
    pk = apiPublicKey;
  } else if (typeof apiPublicKey === "string") {
    const s = apiPublicKey.trim();
    if (s.startsWith("ed25519:")) {
      throw new Error("apiPublicKey must be base64url or 32-byte Uint8Array for v1");
    }
    pk = fromBase64Url(s);
  } else {
    throw new Error("apiPublicKey required as base64url string or Uint8Array");
  }
  if (pk.length !== 32) {
    throw new Error("apiPublicKey must decode to 32 bytes");
  }
  return pk;
}

function verifyApiChallenge({ apiChallenge, blockHash, timestamp, apiPublicKey }) {
  if (!apiChallenge || !blockHash || !timestamp || !apiPublicKey) {
    return { checked: false, valid: null };
  }
  const pk = resolveApiPublicKeyBytes(apiPublicKey);
  const msg = new TextEncoder().encode(apiChallengeMessage(blockHash, timestamp));
  const sig = fromBase64Url(apiChallenge);
  const valid = nacl.sign.detached.verify(msg, sig, pk);
  return { checked: true, valid };
}

function verifyApiHashChallenge({
  apiHashChallenge,
  blockHash,
  blockTime,
  timestamp,
  hash,
  apiPublicKey
}) {
  if (!apiHashChallenge || !timestamp || !hash || !apiPublicKey) {
    return { checked: false, valid: null };
  }
  const pk = resolveApiPublicKeyBytes(apiPublicKey);
  const msg = new TextEncoder().encode(
    apiHashChallengeMessage({ blockHash, blockTime, timestamp, hash })
  );
  const sig = fromBase64Url(apiHashChallenge);
  const valid = nacl.sign.detached.verify(msg, sig, pk);
  return { checked: true, valid };
}

function formatHumanReport(report, envelope) {
  const issuer = report.issuer || envelope?.issuer || null;
  const issuerLine = issuer
    ? `${issuer.apiBaseUrl || "—"} / ${issuer.network || "—"} / ${issuer.passportContractId || "—"}`
    : "—";
  const lines = [
    `File-sign verification: ${report.verified ? "PASS" : "FAIL"}`,
    `Profile: ${report.profile || envelope?.profile || "—"}`,
    `Who (roditId/keyRef): ${report.who || "—"}`,
    `Addressee: ${envelope?.addressee || "—"}`,
    `Issuer (api/network/contract): ${issuerLine}`,
    `Tip (blockHash): ${report.tip || "—"}`,
    `Actual timestamp: ${report.actualTimestamp || "—"}`,
    `Claim type: ${report.claimType || "authorship"}`,
    `Challenge path: ${report.challengePath || "—"}`,
    `Hash (${report.mode || envelope?.mode || "?"}): ${report.hash || "—"}`
  ];
  if (report.passportKeyBound != null) {
    lines.push(`Passport key bound (RPC): ${report.passportKeyBound}`);
  }
  if (report.tipExists != null) {
    lines.push(`Tip exists on chain (RPC): ${report.tipExists}`);
  }
  if (report.reasons?.length) {
    lines.push("Notes:");
    for (const r of report.reasons) lines.push(`  - ${r}`);
  }
  return lines.join("\n");
}

/**
 * Local verify of a detached package (+ optional content hash / path).
 */
function verifyPackage({
  package: pkg,
  path: filePath,
  hash: suppliedHash,
  apiPublicKey = null,
  expectedAddressee = null
} = {}) {
  const report = {
    ok: false,
    verified: false,
    profile: null,
    who: null,
    tip: null,
    actualTimestamp: null,
    claimType: null,
    challengePath: null,
    hash: null,
    mode: null,
    reasons: []
  };

  try {
    if (!pkg || typeof pkg !== "object") {
      throw new Error("package required");
    }
    const envelope = pkg.envelope;
    const agentSig = pkg.agentSig;
    if (!envelope || !agentSig) {
      throw new Error("package must include envelope and agentSig");
    }
    if (envelope.profile !== FILESIGN_PROFILE) {
      throw new Error(`Unknown profile ${JSON.stringify(envelope.profile)}`);
    }
    normalizeMode(envelope.mode);
    validateSha256Hex(envelope.hash);

    report.profile = envelope.profile;
    report.who = envelope.roditId || envelope.keyRef;
    report.tip = envelope.blockHash || null;
    report.actualTimestamp = envelope.timestamp;
    report.claimType = effectiveClaimType(envelope);
    report.hash = envelope.hash;
    report.mode = envelope.mode;
    if (envelope.claim != null) {
      normalizeClaim(envelope.claim);
    }
    if (envelope.issuer) {
      try {
        report.issuer = normalizeIssuer(envelope.issuer);
      } catch (err) {
        throw new Error(`invalid envelope.issuer: ${err.message || String(err)}`);
      }
    } else {
      report.issuer = null;
      report.reasons.push(
        "no envelope.issuer — using verifier defaults / CLI for apiBaseUrl and Passport contract"
      );
    }

    if (expectedAddressee != null && String(expectedAddressee).trim()) {
      if (String(envelope.addressee).trim() !== String(expectedAddressee).trim()) {
        throw new Error(
          `addressee mismatch: envelope ${JSON.stringify(envelope.addressee)} vs expected ${JSON.stringify(expectedAddressee)}`
        );
      }
    }

    let contentHash = suppliedHash ? validateSha256Hex(suppliedHash) : null;
    if (filePath) {
      if (envelope.mode === "prehash" && !suppliedHash) {
        const buf = fs.readFileSync(path.resolve(filePath));
        contentHash = crypto.createHash("sha256").update(buf).digest("hex");
      } else if (envelope.mode !== "prehash") {
        const resolved = path.resolve(filePath);
        if (envelope.mode === "jcs") {
          const text = fs.readFileSync(resolved, "utf8");
          parseCanonicalJson(text);
          contentHash = crypto.createHash("sha256").update(text, "utf8").digest("hex");
        } else {
          const buf = fs.readFileSync(resolved);
          contentHash = crypto.createHash("sha256").update(buf).digest("hex");
        }
      }
    }
    if (contentHash && contentHash !== envelope.hash) {
      throw new Error("content hash mismatch");
    }
    if (!contentHash && !filePath && !suppliedHash) {
      report.reasons.push("content hash not checked (no path or hash supplied)");
    }

    const pub = pkg.publicKey ? fromBase64Url(pkg.publicKey) : null;
    if (!pub || pub.length !== 32) {
      throw new Error("package.publicKey (base64url, 32 bytes) required for local verify");
    }
    const bytes = envelopeSigningBytes(envelope);
    const sig = fromBase64Url(agentSig);
    if (!nacl.sign.detached.verify(bytes, sig, pub)) {
      throw new Error("agentSig verification failed");
    }

    if (envelope.apiHashChallenge && apiPublicKey) {
      const hch = verifyApiHashChallenge({
        apiHashChallenge: envelope.apiHashChallenge,
        blockHash: envelope.blockHash,
        blockTime: envelope.blockTime,
        timestamp: envelope.timestamp,
        hash: envelope.hash,
        apiPublicKey
      });
      if (!hch.valid) {
        throw new Error("apiHashChallenge verification failed");
      }
      report.challengePath = "apiHashChallenge";
      report.reasons.push("apiHashChallenge verified (API co-attested content hash)");
    } else if (envelope.apiHashChallenge && !apiPublicKey) {
      report.challengePath = "apiHashChallenge-present-unchecked";
      report.reasons.push(
        "apiHashChallenge present but apiPublicKey not supplied — hash challenge not verified offline"
      );
    } else if (envelope.apiChallenge && envelope.blockHash && apiPublicKey) {
      const ch = verifyApiChallenge({
        apiChallenge: envelope.apiChallenge,
        blockHash: envelope.blockHash,
        timestamp: envelope.timestamp,
        apiPublicKey
      });
      if (!ch.valid) {
        throw new Error("apiChallenge verification failed");
      }
      report.challengePath = "apiChallenge";
    } else if (envelope.apiChallenge && envelope.blockHash && !apiPublicKey) {
      report.challengePath = "apiChallenge-present-unchecked";
      report.reasons.push(
        "apiChallenge present but apiPublicKey not supplied — challenge not verified offline"
      );
    } else if (envelope.blockHash && envelope.noncetsHex) {
      report.challengePath = "hmac-requires-api";
      report.reasons.push(
        "no apiChallenge (or no apiPublicKey); HMAC re-derive via POST /api/filesign/check-hmac when baseUrl is set"
      );
    } else {
      report.challengePath = "legacy-or-missing-watermark";
      report.reasons.push("blockHash/apiChallenge absent — watermark weak/legacy");
    }

    if (report.claimType === "witness" && !envelope.apiHashChallenge && !envelope.quorum) {
      report.reasons.push(
        "claim.type=witness without apiHashChallenge/quorum — weak witness evidence"
      );
    }

    report.ok = true;
    report.verified = true;
    report.human = formatHumanReport(report, envelope);
    return report;
  } catch (err) {
    report.ok = false;
    report.verified = false;
    report.reasons.push(err.message || String(err));
    report.human = formatHumanReport(report, pkg?.envelope || null);
    return report;
  }
}

async function fetchApiPubkey(baseUrl = defaultBaseUrl()) {
  const root = String(baseUrl || defaultBaseUrl()).replace(/\/$/, "");
  const res = await fetch(`${root}/api/filesign/api-pubkey`);
  if (!res.ok) {
    return null;
  }
  const data = await res.json();
  return data?.publicKey || null;
}

async function checkHmacIssuance({
  baseUrl = defaultBaseUrl(),
  blockHash,
  timestamp,
  noncetsHex
} = {}) {
  const root = String(baseUrl || defaultBaseUrl()).replace(/\/$/, "");
  const res = await fetch(`${root}/api/filesign/check-hmac`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({ blockHash, timestamp, noncetsHex })
  });
  if (res.status === 503) {
    return { ok: false, checked: false, unavailable: true, reason: "hmac_unavailable" };
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    return {
      ok: false,
      checked: false,
      reason: data?.error?.code || `http_${res.status}`
    };
  }
  return {
    ok: Boolean(data.ok),
    checked: Boolean(data.checked),
    reason: data.reason || null,
    algorithm: data.algorithm
  };
}

/**
 * Verify from CLI/library inputs (path and/or hash + package object or JSON path).
 * No JWT required. Fetches public api-pubkey / check-hmac when needed.
 */
async function verifyFile({
  path: filePath = null,
  hash: userHash = null,
  sig,
  apiPublicKey = null,
  expectedAddressee = null,
  baseUrl = null,
  skipHmacApi = false
} = {}) {
  let pkg = sig;
  if (typeof sig === "string") {
    const text = fs.existsSync(sig) ? fs.readFileSync(path.resolve(sig), "utf8") : sig;
    pkg = JSON.parse(text);
    if (pkg.package) pkg = pkg.package;
  }

  const envelope = pkg?.envelope;
  const resolvedBaseUrl = resolveVerifyBaseUrl(baseUrl, envelope);

  let resolvedPubkey = apiPublicKey;
  if (!resolvedPubkey && envelope?.apiChallenge && envelope?.blockHash) {
    try {
      resolvedPubkey = await fetchApiPubkey(resolvedBaseUrl);
    } catch {
      resolvedPubkey = null;
    }
  }

  const report = verifyPackage({
    package: pkg,
    path: filePath,
    hash: userHash,
    apiPublicKey: resolvedPubkey,
    expectedAddressee
  });
  report.apiBaseUrl = resolvedBaseUrl;

  const issuerUrl = envelope?.issuer?.apiBaseUrl
    ? String(envelope.issuer.apiBaseUrl).trim().replace(/\/$/, "")
    : null;
  if (
    baseUrl != null &&
    String(baseUrl).trim() &&
    issuerUrl &&
    resolvedBaseUrl !== issuerUrl
  ) {
    report.reasons.push(
      `baseUrl override ${JSON.stringify(resolvedBaseUrl)} differs from signed issuer.apiBaseUrl ${JSON.stringify(issuerUrl)}`
    );
  } else if (issuerUrl && resolvedBaseUrl === issuerUrl && (baseUrl == null || !String(baseUrl).trim())) {
    report.reasons.push("apiBaseUrl taken from signed envelope.issuer");
  }

  const needsHmac =
    !skipHmacApi &&
    report.ok &&
    (report.challengePath === "hmac-requires-api" ||
      report.challengePath === "apiChallenge-present-unchecked" ||
      report.challengePath === "apiHashChallenge-present-unchecked") &&
    envelope?.blockHash &&
    envelope?.noncetsHex &&
    envelope?.timestamp;

  if (needsHmac) {
    try {
      const hmac = await checkHmacIssuance({
        baseUrl: resolvedBaseUrl,
        blockHash: envelope.blockHash,
        timestamp: envelope.timestamp,
        noncetsHex: envelope.noncetsHex
      });
      if (hmac.unavailable) {
        report.reasons.push(
          "HMAC check unavailable on API (watermark secret unset); prefer packages with apiChallenge"
        );
      } else if (hmac.checked && hmac.ok) {
        report.challengePath = "hmac-api";
        report.reasons = (report.reasons || []).filter(
          (r) =>
            !String(r).includes("HMAC re-derive") &&
            !String(r).includes("apiPublicKey not supplied")
        );
        report.reasons.push("HMAC issuance verified via POST /api/filesign/check-hmac");
      } else if (hmac.checked && !hmac.ok) {
        report.ok = false;
        report.verified = false;
        report.challengePath = "hmac-api-mismatch";
        report.reasons.push("HMAC issuance check failed (noncetsHex mismatch)");
        report.human = formatHumanReport(report, envelope);
      } else {
        report.reasons.push(`HMAC check did not complete: ${hmac.reason || "unknown"}`);
      }
      if (report.verified) {
        report.human = formatHumanReport(report, envelope);
      }
    } catch (err) {
      report.reasons.push(`HMAC API call failed: ${err.message || String(err)}`);
      report.human = formatHumanReport(report, envelope);
    }
  } else if (report.challengePath === "apiChallenge" && resolvedPubkey && !apiPublicKey) {
    report.reasons.push("apiPublicKey fetched from GET /api/filesign/api-pubkey");
    report.human = formatHumanReport(report, envelope);
  } else if (report.verified) {
    report.human = formatHumanReport(report, envelope);
  }

  return report;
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
  resolveVerifyBaseUrl,
  buildEnvelope,
  envelopeSigningBytes,
  signEnvelope,
  apiChallengeMessage,
  apiHashChallengeMessage,
  verifyApiChallenge,
  verifyApiHashChallenge,
  formatHumanReport,
  verifyPackage,
  fetchApiPubkey,
  checkHmacIssuance,
  verifyFile,
  toBase64Url,
  fromBase64Url
};
