"use strict";

const {
  computeHolaChecksum,
  normalizeTokenId,
} = require("@rodit/hola-client");

const AIR_CHALLENGE_PREFIX = "HEY";
const AIR_CHALLENGE_CHAR_ESTIMATE = 52;
const PASSPORT_ID_PATTERN = /^[a-z]{12}$/;
const NONCETS_HEX_PATTERN = /^[0-9A-F]{32}$/;

function normalizePassportId(value) {
  const lettersOnly = String(value || "").replace(/[^a-zA-Z]/g, "");
  return normalizeTokenId(lettersOnly).slice(0, 12);
}

function randomNoncetsHex() {
  const bytes = new Uint8Array(16);
  if (typeof globalThis.crypto?.getRandomValues === "function") {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 16; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0"))
    .join("")
    .toUpperCase();
}

function normalizeNoncetsHex(value) {
  return String(value || "")
    .trim()
    .toUpperCase()
    .replace(/[^0-9A-F]/g, "")
    .slice(0, 32);
}

/** Canonical unsigned prefix ending in `/` for checksum. */
function buildAirChallengePrefix(tokenId, noncetsHex) {
  const id = normalizePassportId(tokenId).toUpperCase();
  const nonce = normalizeNoncetsHex(noncetsHex);
  return `${AIR_CHALLENGE_PREFIX}/${id}/${nonce}/`;
}

function createAirChallenge(tokenId, options) {
  const id = normalizePassportId(tokenId);
  if (!PASSPORT_ID_PATTERN.test(id)) {
    throw new Error("Air challenge requires a 12-letter Passport ID");
  }
  const challengeNonce = options?.noncetsHex
    ? normalizeNoncetsHex(options.noncetsHex)
    : randomNoncetsHex();
  if (!NONCETS_HEX_PATTERN.test(challengeNonce)) {
    throw new Error("Air challenge nonce must be 32 hex characters");
  }
  const prefix = buildAirChallengePrefix(id, challengeNonce);
  const checksum = computeHolaChecksum(prefix);
  return {
    line: `${prefix}${checksum}`,
    tokenId: id,
    challengeNonce,
  };
}

/**
 * Parse a HEY/… challenge from decoded framed text.
 * Fail closed on bad shape or checksum.
 */
function parseAirChallenge(raw) {
  const source = String(raw || "").trim();
  if (!source) return null;

  const match = source.match(
    /HEY\/([a-zA-Z]{12})\/([0-9a-fA-F]{32})\/([A-Z])/i
  );
  if (!match) return null;

  const tokenId = normalizePassportId(match[1]);
  const noncetsHex = normalizeNoncetsHex(match[2]);
  const checksum = String(match[3] || "").toUpperCase();
  if (!PASSPORT_ID_PATTERN.test(tokenId) || !NONCETS_HEX_PATTERN.test(noncetsHex)) {
    return null;
  }

  const prefix = buildAirChallengePrefix(tokenId, noncetsHex);
  const expected = computeHolaChecksum(prefix);
  if (checksum !== expected) return null;

  return {
    tokenId,
    noncetsHex,
    line: `${prefix}${checksum}`,
  };
}

/** Prefer HEY/id/nonce/checksum; bare Passport ID alone is not challenge-bound. */
function extractPeerAirChallenge(raw) {
  return parseAirChallenge(raw);
}

module.exports = {
  AIR_CHALLENGE_PREFIX,
  AIR_CHALLENGE_CHAR_ESTIMATE,
  PASSPORT_ID_PATTERN,
  normalizePassportId,
  randomNoncetsHex,
  buildAirChallengePrefix,
  createAirChallenge,
  parseAirChallenge,
  extractPeerAirChallenge,
};
