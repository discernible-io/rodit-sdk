"use strict";

/**
 * Optional NEAR RPC binding for file-sign packages:
 *   - tip: get-block(blockHash) via archival-first RPC (never pruned fallback)
 *   - when envelope.blockHash is present: key@time bind via
 *     GET /api/publickey/rodit_token?token_id=&block_id= (historicTried always)
 *   - when no tip: current Passport key bind via NEAR RPC only
 */

const {
  verifyFile,
  formatHumanReport,
  fromBase64Url,
  DEFAULT_PASSPORT_CONTRACT_ID,
  DEFAULT_ISSUER_NETWORK
} = require("./verify");

/** Public archival mainnet — retains tips older than ~1 day (pruned RPCs do not). */
const DEFAULT_ARCHIVAL_NEAR_RPC_URL = "https://archival-rpc.mainnet.near.org";

/** Passport contract for IdentyClaw mainnet (required for --rpc when issuer absent). */
const DEFAULT_NEAR_CONTRACT_ID_HINT = DEFAULT_PASSPORT_CONTRACT_ID;

function isPrunedNearRpcUrl(url) {
  const u = String(url || "").toLowerCase();
  if (!u) return false;
  if (u.includes("archival")) return false;
  // Short-retention public endpoints: UNKNOWN_BLOCK for tips older than ~1 day.
  return (
    u.includes("fastnear.com") ||
    u.includes("rpc.mainnet.near.org") ||
    u.includes("rpc.testnet.near.org")
  );
}

/**
 * Tip get-block must not fall through to a pruned node after archival 429.
 * Pruned UNKNOWN_BLOCK was previously reported as tipExists: false.
 */
function tipRpcFetchOptions() {
  const configured = process.env.NEAR_RPC_URL || DEFAULT_ARCHIVAL_NEAR_RPC_URL;
  if (isPrunedNearRpcUrl(configured)) {
    return {
      primaryRpcUrl: DEFAULT_ARCHIVAL_NEAR_RPC_URL,
      fallbackRpcUrl: null
    };
  }
  return {
    primaryRpcUrl: configured,
    fallbackRpcUrl: null
  };
}

/**
 * Resolve NEAR RPC + Passport contract.
 * Contract precedence: explicit nearContractId → existing env → signed envelope.issuer.
 */
function ensureNearEnv({ nearRpcUrl, nearContractId, envelope } = {}) {
  if (nearRpcUrl) process.env.NEAR_RPC_URL = nearRpcUrl;

  const issuerContract = envelope?.issuer?.passportContractId
    ? String(envelope.issuer.passportContractId).trim()
    : "";
  let contractSource = "env";
  if (nearContractId) {
    process.env.NEAR_CONTRACT_ID = nearContractId;
    contractSource = "explicit";
  } else if (!process.env.NEAR_CONTRACT_ID && issuerContract) {
    process.env.NEAR_CONTRACT_ID = issuerContract;
    contractSource = "issuer";
  }

  // Archival-first client default: tip checks need history; FastNear is pruned.
  if (!process.env.NEAR_RPC_URL) {
    process.env.NEAR_RPC_URL = DEFAULT_ARCHIVAL_NEAR_RPC_URL;
  }

  const rpc = process.env.NEAR_RPC_URL;
  const contract = process.env.NEAR_CONTRACT_ID;
  if (!rpc) {
    throw new Error(
      `NEAR_RPC_URL is required for --rpc verification (default ${DEFAULT_ARCHIVAL_NEAR_RPC_URL}; FastNear is pruned and cannot verify tips older than ~1 day)`
    );
  }
  if (!contract) {
    throw new Error(
      `NEAR_CONTRACT_ID is required for --rpc verification (set env/flag, or use a package with envelope.issuer.passportContractId; IdentyClaw mainnet: ${DEFAULT_NEAR_CONTRACT_ID_HINT})`
    );
  }
  return { rpc, contract, contractSource };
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

function jsonRpcErrorName(parsed) {
  const err = parsed?.error;
  if (!err) return null;
  if (typeof err.name === "string" && err.name) return err.name;
  if (typeof err.cause?.name === "string" && err.cause.name) return err.cause.name;
  if (typeof err.message === "string" && /UNKNOWN_BLOCK/i.test(err.message)) {
    return "UNKNOWN_BLOCK";
  }
  return typeof err.code === "number" ? `code_${err.code}` : "rpc_error";
}

async function resolveTip(blockHash, blockchainService = loadBlockchainService()) {
  const tipOpts = tipRpcFetchOptions();
  const response = await blockchainService.fetchNearRpc(
    {
      jsonrpc: "2.0",
      id: "verify-signature-tip",
      method: "block",
      params: { block_id: blockHash }
    },
    {
      operation: "verify_signature_tip",
      sourceId: "verify-signature.verify-rpc",
      primaryRpcUrl: tipOpts.primaryRpcUrl,
      fallbackRpcUrl: tipOpts.fallbackRpcUrl
    }
  );
  // Real fetchNearRpc returns a fetch Response; tests may return a parsed body.
  const parsed =
    response && typeof response.json === "function"
      ? await response.json()
      : response;
  if (response && typeof response.ok === "boolean" && !response.ok) {
    throw new Error(`NEAR get-block HTTP ${response.status}`);
  }
  const rpcError = jsonRpcErrorName(parsed);
  // On archival, UNKNOWN_BLOCK means the tip is absent. Do not map pruned
  // UNKNOWN_BLOCK here — tipRpcFetchOptions never falls back to pruned.
  if (rpcError === "UNKNOWN_BLOCK") {
    return { exists: false, hash: null, height: null };
  }
  if (rpcError) {
    throw new Error(
      `NEAR get-block RPC error ${rpcError} via ${tipOpts.primaryRpcUrl}`
    );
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
 * Local crypto verify, then bind Passport key at tip (key@time) when blockHash
 * is present; otherwise bind current owner key via NEAR RPC.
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

  const pkg = loadPackage(verifyOptions.sig);
  const envelopeEarly = pkg?.envelope;
  const nearEnv = ensureNearEnv({
    nearRpcUrl,
    nearContractId,
    envelope: envelopeEarly
  });

  const report = await verifyFile({ ...verifyOptions, sig: pkg, baseUrl });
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

  if (nearEnv.contractSource === "issuer") {
    report.reasons.push(
      "NEAR_CONTRACT_ID taken from signed envelope.issuer.passportContractId"
    );
  } else if (
    (nearEnv.contractSource === "explicit" || nearEnv.contractSource === "env") &&
    envelopeEarly?.issuer?.passportContractId &&
    String(process.env.NEAR_CONTRACT_ID).trim() !==
      String(envelopeEarly.issuer.passportContractId).trim()
  ) {
    report.reasons.push(
      `NEAR_CONTRACT_ID ${JSON.stringify(String(process.env.NEAR_CONTRACT_ID).trim())} differs from signed issuer.passportContractId ${JSON.stringify(String(envelopeEarly.issuer.passportContractId).trim())}`
    );
  }

  const issuerNetwork = envelopeEarly?.issuer?.network
    ? String(envelopeEarly.issuer.network).trim().toLowerCase()
    : null;
  if (issuerNetwork && issuerNetwork !== DEFAULT_ISSUER_NETWORK) {
    report.reasons.push(
      `signed issuer.network ${JSON.stringify(issuerNetwork)} is not ${DEFAULT_ISSUER_NETWORK}; RPC defaults assume mainnet`
    );
  }

  if (!report.verified) {
    report.human = formatHumanReport(report, envelopeEarly || null);
    return report;
  }

  const envelope = envelopeEarly;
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

    // Court-ready path: tip present → bind key that owned the Passport at tip,
    // not merely the current owner (historicTried must be exercised).
    if (envelope?.blockHash) {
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
          "package.publicKey does not match Passport key at tip (publickey API / key timeline)"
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
        `Passport key bound at tip via publickey (${sourceNote}${cacheNote})`
      );
      report.human = formatHumanReport(report, envelope);
      return report;
    }

    // No tip metadata → current owner key only (short-lived / legacy packages).
    const chainPk = await blockchainService.nearorg_rpc_fetchpublickeybytes(
      token.owner_id
    );
    const currentBound =
      chainPk &&
      packagePk &&
      chainPk.length === 32 &&
      packagePk.length === 32 &&
      publicKeysEqual(chainPk, packagePk);

    report.checks.passportKeyBound = Boolean(currentBound);
    report.passportKeyBound = Boolean(currentBound);
    report.passportKeySource = "near-rpc";

    if (!currentBound) {
      report.ok = false;
      report.verified = false;
      report.reasons.push(
        "package.publicKey does not match current Passport owner_id key; historic publickey skipped (no envelope.blockHash)"
      );
      report.human = formatHumanReport(report, envelope);
      return report;
    }

    report.reasons.push("Passport key bound via NEAR RPC (current owner_id)");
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
  publicKeysEqual,
  DEFAULT_ARCHIVAL_NEAR_RPC_URL,
  isPrunedNearRpcUrl,
  tipRpcFetchOptions
};
