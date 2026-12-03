"use strict";

const {
  DEFAULT_BASE,
  DEFAULT_ISSUER_NETWORK,
  DEFAULT_PASSPORT_CONTRACT_ID,
  defaultBaseUrl,
  verifyFile,
  verifyPackage,
  formatHumanReport,
  FILESIGN_PROFILE,
  buildEnvelope,
  buildIssuer,
  normalizeIssuer,
  resolveVerifyBaseUrl,
  signEnvelope,
  verifyApiChallenge,
  verifyApiHashChallenge,
  apiChallengeMessage,
  apiHashChallengeMessage,
  CLAIM_TYPES,
  normalizeClaim,
  effectiveClaimType,
  normalizeMode,
  validateSha256Hex,
  fetchApiPubkey,
  checkHmacIssuance,
  canonicalize,
  parseCanonicalJson
} = require("./verify");

/**
 * Build a verification report (local crypto + optional public HMAC/api-pubkey).
 * For NEAR Passport binding use buildSignatureReportViaRpc / --rpc.
 */
async function buildSignatureReport(options = {}) {
  const report = await verifyFile(options);
  return report;
}

module.exports = {
  DEFAULT_BASE,
  DEFAULT_ISSUER_NETWORK,
  DEFAULT_PASSPORT_CONTRACT_ID,
  defaultBaseUrl,
  FILESIGN_PROFILE,
  verifyFile,
  verifyPackage,
  buildSignatureReport,
  formatHumanReport,
  buildEnvelope,
  buildIssuer,
  normalizeIssuer,
  resolveVerifyBaseUrl,
  signEnvelope,
  verifyApiChallenge,
  verifyApiHashChallenge,
  apiChallengeMessage,
  apiHashChallengeMessage,
  CLAIM_TYPES,
  normalizeClaim,
  effectiveClaimType,
  normalizeMode,
  validateSha256Hex,
  fetchApiPubkey,
  checkHmacIssuance,
  canonicalize,
  parseCanonicalJson
};
