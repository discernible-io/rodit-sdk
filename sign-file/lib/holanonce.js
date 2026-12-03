"use strict";

const { getNonce } = require("@rodit/hola-client");

const DEFAULT_BASE = "https://api.identyclaw.com";

function defaultBaseUrl() {
  return (process.env.IDENTYCLAW_BASE_URL || DEFAULT_BASE).replace(/\/$/, "");
}

/**
 * Fetch holanonce watermark fields for file-sign (no addressee).
 * Caller supplies a host JWT — this package does not manage login sessions.
 *
 * @returns {Promise<{ timestamp: string, noncetsHex: string, blockHash?: string, apiChallenge?: string, algorithm?: string, requestId?: string, length?: unknown }>}
 */
async function fetchHolanonce({ baseUrl = defaultBaseUrl(), jwt } = {}) {
  if (!jwt || typeof jwt !== "string") {
    throw new Error("jwt required for holanonce (host Passport session)");
  }
  const data = await getNonce({
    baseUrl: String(baseUrl || defaultBaseUrl()).replace(/\/$/, ""),
    jwt
  });
  if (!data?.noncetsHex || !data?.timestamp) {
    throw new Error("Holanonce response missing noncetsHex or timestamp");
  }
  return {
    timestamp: data.timestamp,
    noncetsHex: String(data.noncetsHex).toUpperCase(),
    blockHash: data.blockHash || undefined,
    apiChallenge: data.apiChallenge || undefined,
    algorithm: data.algorithm,
    requestId: data.requestId,
    length: data.length
  };
}

/**
 * Fetch quorum watermark + optional apiHashChallenge for a content hash (WITNESS).
 * @returns {Promise<object>}
 */
async function fetchSignHash({ baseUrl = defaultBaseUrl(), jwt, hash } = {}) {
  if (!jwt || typeof jwt !== "string") {
    throw new Error("jwt required for sign-hash (host Passport session)");
  }
  const h = String(hash || "")
    .trim()
    .toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(h)) {
    throw new Error("hash must be 64 lowercase hex characters (SHA-256)");
  }
  const root = String(baseUrl || defaultBaseUrl()).replace(/\/$/, "");
  const res = await fetch(`${root}/api/filesign/sign-hash`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${jwt}`,
      "Content-Type": "application/json",
      Accept: "application/json"
    },
    body: JSON.stringify({ hash: h })
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg =
      data?.error?.message || data?.message || `HTTP ${res.status}`;
    throw new Error(`sign-hash failed: ${msg}`);
  }
  if (!data?.noncetsHex || !data?.timestamp) {
    throw new Error("sign-hash response missing noncetsHex or timestamp");
  }
  return {
    timestamp: data.timestamp,
    noncetsHex: String(data.noncetsHex).toUpperCase(),
    blockHash: data.blockHash || undefined,
    blockTime: data.blockTime || undefined,
    apiChallenge: data.apiChallenge || undefined,
    apiHashChallenge: data.apiHashChallenge || undefined,
    quorum: data.quorum,
    likely_time_difference_ms: data.likely_time_difference_ms,
    algorithm: data.algorithm,
    requestId: data.requestId,
    length: data.length,
    hash: data.hash || h
  };
}

module.exports = {
  DEFAULT_BASE,
  defaultBaseUrl,
  fetchHolanonce,
  fetchSignHash
};
