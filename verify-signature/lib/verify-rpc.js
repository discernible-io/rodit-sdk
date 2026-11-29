"use strict";

/**
 * Optional NEAR RPC binding for file-sign packages:
 *   - tip: get-block(blockHash)
 *   - current Passport key bind via NEAR RPC (primary)
 *   - historic bind via GET /api/publickey/rodit_token only when current key fails
 *     and envelope.blockHash is present
 */

const { verifyFile, formatHumanReport, fromBase64Url } = require("./verify");

function ensureNearEnv({ nearRpcUrl, nearContractId } = {}) {
  if (nearRpcUrl) process.env.NEAR_RPC_URL = nearRpcUrl;
  if (nearContractId) process.env.NEAR_CONTRACT_ID = nearContractId;

  const rpc = process.env.NEAR_RPC_URL;
  const contract = process.env.NEAR_CONTRACT_ID;
  if (!rpc) {
    throw new Error(
      "NEAR_RPC_URL is required for --rpc verification (e.g. https://rpc.mainnet.fastnear.com)"
    );
  }
  if (!contract) {
    throw new Error(
      "NEAR_CONTRACT_ID is required for --rpc verification (e.g. genaaaa-identyclaw-com.near)"
    );
  }
  return { rpc, contract };
}

function isRoditTokenExpired(token) {
  const notAfter = token?.metadata?.not_after;
  if (!notAfter || String(notAfter).startsWith("1970-01-01")) {
    return false;
  }
  const notAfterMs = Date.parse(String(notAfter));
  if (Number.isNaN(notAfterMs)) {
    return false;
  }
  return Date.now() > notAfterMs;
}

function publicKeysEqual(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a[i] ^ b[i];
  return diff === 0;
}

/**
 * Resolve tip via NEAR get-block.
 * @returns {Promise<{ exists: boolean, hash: string|null, height: number|null }>}
 */
function loadBlockchainService(override) {
  if (override) return override;
  return require("@rodit/rodit-auth-be").blockchainService;
}

async function resolveTip(blockHash, blockchainService = loadBlockchainService()) {
  const response = await blockchainService.fetchNearRpc(
    {
      jsonrpc: "2.0",
      id: "verify-signature-tip",
      method: "block",
      params: { block_id: blockHash }
    },
    { operation: "verify_signature_tip", sourceId: "verify-signature.verify-rpc" }
  );
  // Real fetchNearRpc returns a fetch Response; tests may return a parsed body.
  const parsed =
    response && typeof response.json === "function"
      ? await response.json()
      : response;
  if (response && typeof response.ok === "boolean" && !response.ok) {
    throw new Error(`NEAR get-block HTTP ${response.status}`);
  }
  const header = parsed?.result?.header;
  const hash = header?.hash || null;
  const height =
    header?.height != null && Number.isFinite(Number(header.height))
      ? Number(header.height)
      : null;
  return { exists: Boolean(hash), hash, height };
}

async function checkTipExists(blockHash, blockchainService) {
  const tip = await resolveTip(blockHash, blockchainService);
  return tip.exists;
}

function loadPackage(sig) {
  let pkg = sig;
  if (typeof pkg === "string") {
    const fs = require("fs");
    const path = require("path");
    const text = fs.existsSync(pkg)
      ? fs.readFileSync(path.resolve(pkg), "utf8")
      : pkg;
    pkg = JSON.parse(text);
    if (pkg.package) pkg = pkg.package;
  }
  return pkg;
}

/**
 * Local crypto verify, then bind Passport key (NEAR current first) + optional tip.
 */
async function verifyFileViaRpc(options = {}) {
  const {
    nearRpcUrl,
    nearContractId,
    skipTipCheck = false,
    baseUrl,
    _testBlockchainService = null,
    ...verifyOptions
  } = options;

  ensureNearEnv({ nearRpcUrl, nearContractId });

  const report = await verifyFile({ ...verifyOptions, baseUrl });
  report.verifyPath = "local+near-rpc";
  report.nearRpcUrl = process.env.NEAR_RPC_URL;
  report.nearContractId = process.env.NEAR_CONTRACT_ID;
  report.passportKeySource = null;
  report.checks = {
    localVerified: Boolean(report.verified),
    tokenExists: false,
    tokenActive: false,
    passportKeyBound: false,
    tipExists: null,
    historicTried: false
  };

  if (!report.verified) {
    report.human = formatHumanReport(report, null);
    return report;
  }

  const pkg = loadPackage(verifyOptions.sig);
  const envelope = pkg?.envelope;
  const roditId = String(envelope?.roditId || "")
    .trim()
    .toLowerCase();
  if (!/^[a-z]{12}$/.test(roditId)) {
    report.ok = false;
    report.verified = false;
    report.reasons.push("roditId missing or invalid for RPC binding");
    report.human = formatHumanReport(report, envelope);
    return report;
  }

  const blockchainService = loadBlockchainService(_testBlockchainService);
  let tipMeta = null;

  try {
    if (!skipTipCheck && envelope?.blockHash) {
      try {
        tipMeta = await resolveTip(envelope.blockHash, blockchainService);
        report.checks.tipExists = tipMeta.exists;
        report.tipExists = tipMeta.exists;
        report.tipHeight = tipMeta.height;
        if (!tipMeta.exists) {
          report.ok = false;
          report.verified = false;
          report.reasons.push("blockHash not found via NEAR RPC get-block");
          report.human = formatHumanReport(report, envelope);
          return report;
        }
        report.reasons.push("blockHash exists on NEAR (get-block)");
      } catch (err) {
        report.checks.tipExists = false;
        report.tipExists = false;
        report.ok = false;
        report.verified = false;
        report.reasons.push(
          `tip check failed: ${err.message || String(err)}`
        );
        report.human = formatHumanReport(report, envelope);
        return report;
      }
    } else if (!envelope?.blockHash) {
      report.reasons.push("no blockHash in envelope — tip check skipped");
    }

    const token = await blockchainService.nearorg_rpc_tokenfromroditid(roditId);
    if (!token || !token.token_id) {
      report.ok = false;
      report.verified = false;
      report.reasons.push("passport token missing on chain");
      report.human = formatHumanReport(report, envelope);
      return report;
    }
    report.checks.tokenExists = true;
    report.checks.tokenActive = !isRoditTokenExpired(token);
    report.profilePassport = {
      tokenId: roditId,
      ownerAccountId: token.owner_id || null,
      active: report.checks.tokenActive
    };
    if (!report.checks.tokenActive) {
      report.ok = false;
      report.verified = false;
      report.reasons.push("passport token expired (not_after)");
      report.human = formatHumanReport(report, envelope);
      return report;
    }

    const packagePk = fromBase64Url(pkg.publicKey);
    const chainPk = await blockchainService.nearorg_rpc_fetchpublickeybytes(
      token.owner_id
    );
    const currentBound =
      chainPk &&
      packagePk &&
      chainPk.length === 32 &&
      packagePk.length === 32 &&
      publicKeysEqual(chainPk, packagePk);

    if (currentBound) {
      report.checks.passportKeyBound = true;
      report.passportKeyBound = true;
      report.passportKeySource = "near-rpc";
      report.reasons.push("Passport key bound via NEAR RPC (current owner_id)");
      report.human = formatHumanReport(report, envelope);
      return report;
    }

    report.reasons.push(
      "package.publicKey does not match current Passport owner_id key — trying historic publickey"
    );

    if (!envelope?.blockHash) {
      report.ok = false;
      report.verified = false;
      report.checks.passportKeyBound = false;
      report.passportKeyBound = false;
      report.passportKeySource = "near-rpc";
      report.reasons.push(
        "historic publickey skipped (no envelope.blockHash); current key mismatch"
      );
      report.human = formatHumanReport(report, envelope);
      return report;
    }

    report.checks.historicTried = true;
    const block_id =
      tipMeta?.height != null ? tipMeta.height : envelope.blockHash;
    const historic = await blockchainService.api_fetchpublickeybytes({
      token_id: roditId,
      block_id
    });

    report.passportKeyLookup = {
      source: historic.source,
      txHash: historic.txHash,
      blockHeight: historic.blockHeight,
      cacheMiss: historic.cacheMiss,
      block_id
    };

    const historicPk = historic.publicKeyBytes;
    const historicBound =
      historicPk &&
      packagePk &&
      historicPk.length === 32 &&
      packagePk.length === 32 &&
      publicKeysEqual(historicPk, packagePk);

    report.checks.passportKeyBound = Boolean(historicBound);
    report.passportKeyBound = Boolean(historicBound);
    report.passportKeySource =
      historic.source || "identyclaw-publickey";

    if (!historicBound) {
      report.ok = false;
      report.verified = false;
      report.reasons.push(
        "package.publicKey does not match historic Passport key at tip (publickey API)"
      );
      report.human = formatHumanReport(report, envelope);
      return report;
    }

    const sourceNote = historic.source
      ? `source: ${historic.source}`
      : "identyclaw publickey";
    const cacheNote =
      historic.cacheMiss != null
        ? `; cacheMiss: ${String(historic.cacheMiss)}`
        : "";
    report.reasons.push(
      `Passport key bound via historic publickey (${sourceNote}${cacheNote})`
    );
  } catch (err) {
    report.ok = false;
    report.verified = false;
    report.reasons.push(`RPC binding failed: ${err.message || String(err)}`);
  }

  report.human = formatHumanReport(report, envelope);
  return report;
}

async function buildSignatureReportViaRpc(options = {}) {
  return verifyFileViaRpc(options);
}

module.exports = {
  ensureNearEnv,
  verifyFileViaRpc,
  buildSignatureReportViaRpc,
  checkTipExists,
  resolveTip,
  publicKeysEqual
};
