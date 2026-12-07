"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const nacl = require("tweetnacl");
const {
  FILESIGN_PROFILE,
  DEFAULT_ISSUER_NETWORK,
  DEFAULT_PASSPORT_CONTRACT_ID,
  buildEnvelope,
  buildIssuer,
  signEnvelope,
  verifyPackage,
  verifyFile,
  verifyApiChallenge,
  verifyApiHashChallenge,
  apiChallengeMessage,
  apiHashChallengeMessage,
  effectiveClaimType,
  resolveVerifyBaseUrl,
  normalizeMode,
  validateSha256Hex,
  canonicalize,
  parseCanonicalJson
} = require("../lib/report");

function tmpFile(name, contents, encoding = "utf8") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "verify-signature-"));
  const p = path.join(dir, name);
  fs.writeFileSync(p, contents, encoding);
  return p;
}

describe("jcs", () => {
  it("sorts object keys", () => {
    assert.equal(canonicalize({ b: 1, a: 2 }), '{"a":2,"b":1}');
  });

  it("rejects non-canonical JSON text", () => {
    assert.throws(() => parseCanonicalJson('{ "a": 1 }'), /Non-canonical/);
  });

  it("accepts canonical JSON text", () => {
    assert.deepEqual(parseCanonicalJson('{"a":1}'), { a: 1 });
  });
});

describe("validateSha256Hex / normalizeMode", () => {
  it("requires lowercase hex64", () => {
    assert.throws(() => validateSha256Hex("AA"), /64 lowercase/);
    const h = "a".repeat(64);
    assert.equal(validateSha256Hex(h.toUpperCase()), h);
  });

  it("defaults mode to raw", () => {
    assert.equal(normalizeMode(undefined), "raw");
  });
});

describe("round-trip sign/verify with mock watermark", () => {
  it("signs full envelope and verifies; tamper rejects", () => {
    const kp = nacl.sign.keyPair();
    const hash = crypto.createHash("sha256").update("payload").digest("hex");
    const envelope = buildEnvelope({
      roditId: "abcdefghijkl",
      addressee: "COUNTERPARTY",
      timestamp: "2026-11-28T12:00:00.000Z",
      blockHash: "FakeNearBlockHashTip111111111111111111111",
      noncetsHex: "A".repeat(32),
      hash,
      mode: "raw",
      soleControl: true
    });
    assert.equal(envelope.profile, FILESIGN_PROFILE);

    const signed = signEnvelope(envelope, kp.secretKey);
    const file = tmpFile("payload.bin", "payload");

    const ok = verifyPackage({
      package: signed,
      path: file
    });
    assert.equal(ok.verified, true);
    assert.equal(ok.who, "abcdefghijkl");
    assert.equal(ok.tip, envelope.blockHash);
    assert.match(ok.human, /PASS/);

    fs.writeFileSync(file, "payload!");
    const badFile = verifyPackage({ package: signed, path: file });
    assert.equal(badFile.verified, false);

    const tampered = {
      ...signed,
      envelope: { ...signed.envelope, roditId: "zzzzzzzzzzzz" }
    };
    const badEnv = verifyPackage({
      package: tampered,
      hash
    });
    assert.equal(badEnv.verified, false);
  });

  it("user prehash path validates digest", () => {
    const kp = nacl.sign.keyPair();
    const hash = "b".repeat(64);
    const envelope = buildEnvelope({
      roditId: "abcdefghijkl",
      addressee: "MUNDO",
      timestamp: "2026-11-28T12:00:00.000Z",
      blockHash: "TipHash",
      noncetsHex: "B".repeat(32),
      hash,
      mode: "prehash"
    });
    const signed = signEnvelope(envelope, kp.secretKey);
    const ok = verifyPackage({ package: signed, hash });
    assert.equal(ok.verified, true);
    assert.equal(ok.mode, "prehash");
  });
});

describe("claim and apiHashChallenge", () => {
  it("defaults claim to authorship when absent", () => {
    const agentKp = nacl.sign.keyPair();
    const hash = crypto.createHash("sha256").update("x").digest("hex");
    const envelope = buildEnvelope({
      roditId: "abcdefghijkl",
      addressee: "MUNDO",
      timestamp: "2026-11-28T12:00:00.000Z",
      noncetsHex: "D".repeat(32),
      hash,
      mode: "raw"
    });
    const signed = signEnvelope(envelope, agentKp.secretKey);
    const report = verifyPackage({ package: signed, hash });
    assert.equal(report.verified, true);
    assert.equal(report.claimType, "authorship");
    assert.equal(effectiveClaimType(signed.envelope), "authorship");
  });

  it("verifies apiHashChallenge message", () => {
    const apiKp = nacl.sign.keyPair();
    const hash = "ab".repeat(32);
    const timestamp = "2026-11-28T12:00:00.000Z";
    const blockHash = "Tip";
    const blockTime = "2026-11-28T12:00:00.400Z";
    const msg = new TextEncoder().encode(
      apiHashChallengeMessage({ blockHash, blockTime, timestamp, hash })
    );
    const sig = nacl.sign.detached(msg, apiKp.secretKey);
    const apiHashChallenge = Buffer.from(sig)
      .toString("base64")
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/g, "");
    const apiPublicKey = Buffer.from(apiKp.publicKey)
      .toString("base64")
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/g, "");
    const ch = verifyApiHashChallenge({
      apiHashChallenge,
      blockHash,
      blockTime,
      timestamp,
      hash,
      apiPublicKey
    });
    assert.equal(ch.valid, true);

    const agentKp = nacl.sign.keyPair();
    const envelope = buildEnvelope({
      roditId: "abcdefghijkl",
      addressee: "MUNDO",
      timestamp,
      blockHash,
      blockTime,
      noncetsHex: "E".repeat(32),
      apiHashChallenge,
      claim: { type: "witness" },
      hash,
      mode: "prehash"
    });
    const signed = signEnvelope(envelope, agentKp.secretKey);
    const report = verifyPackage({ package: signed, hash, apiPublicKey });
    assert.equal(report.verified, true);
    assert.equal(report.claimType, "witness");
    assert.equal(report.challengePath, "apiHashChallenge");
  });
});

describe("apiChallenge offline verify", () => {
  it("verifies apiChallenge over blockHash + LF + timestamp", () => {
    const apiKp = nacl.sign.keyPair();
    const blockHash = "NearTipBlockHashExample";
    const timestamp = "2026-11-28T12:00:00.000Z";
    const msg = new TextEncoder().encode(
      apiChallengeMessage(blockHash, timestamp)
    );
    assert.equal(Buffer.from(msg).toString("utf8"), `${blockHash}\n${timestamp}`);
    const sig = nacl.sign.detached(msg, apiKp.secretKey);
    const apiChallenge = Buffer.from(sig)
      .toString("base64")
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/g, "");
    const apiPublicKey = Buffer.from(apiKp.publicKey)
      .toString("base64")
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/g, "");

    const ch = verifyApiChallenge({
      apiChallenge,
      blockHash,
      timestamp,
      apiPublicKey
    });
    assert.equal(ch.checked, true);
    assert.equal(ch.valid, true);

    const agentKp = nacl.sign.keyPair();
    const hash = crypto.createHash("sha256").update("x").digest("hex");
    const envelope = buildEnvelope({
      roditId: "abcdefghijkl",
      addressee: "MUNDO",
      timestamp,
      blockHash,
      noncetsHex: "C".repeat(32),
      apiChallenge,
      hash,
      mode: "raw"
    });
    const signed = signEnvelope(envelope, agentKp.secretKey);
    const report = verifyPackage({
      package: signed,
      hash,
      apiPublicKey
    });
    assert.equal(report.verified, true);
    assert.equal(report.challengePath, "apiChallenge");
  });
});

describe("verify-rpc archival-first tip defaults", () => {
  const {
    ensureNearEnv,
    tipRpcFetchOptions,
    isPrunedNearRpcUrl,
    resolveTip,
    DEFAULT_ARCHIVAL_NEAR_RPC_URL
  } = require("../lib/verify-rpc");

  it("defaults NEAR_RPC_URL to archival when unset", () => {
    const prevRpc = process.env.NEAR_RPC_URL;
    const prevContract = process.env.NEAR_CONTRACT_ID;
    try {
      delete process.env.NEAR_RPC_URL;
      process.env.NEAR_CONTRACT_ID = "genaaaa-identyclaw-com.near";
      const { rpc } = ensureNearEnv();
      assert.equal(rpc, DEFAULT_ARCHIVAL_NEAR_RPC_URL);
      assert.equal(process.env.NEAR_RPC_URL, DEFAULT_ARCHIVAL_NEAR_RPC_URL);
    } finally {
      if (prevRpc === undefined) delete process.env.NEAR_RPC_URL;
      else process.env.NEAR_RPC_URL = prevRpc;
      if (prevContract === undefined) delete process.env.NEAR_CONTRACT_ID;
      else process.env.NEAR_CONTRACT_ID = prevContract;
    }
  });

  it("requires NEAR_CONTRACT_ID and documents genaaaa contract", () => {
    const prevContract = process.env.NEAR_CONTRACT_ID;
    try {
      delete process.env.NEAR_CONTRACT_ID;
      process.env.NEAR_RPC_URL = DEFAULT_ARCHIVAL_NEAR_RPC_URL;
      assert.throws(
        () => ensureNearEnv(),
        /NEAR_CONTRACT_ID is required.*genaaaa-identyclaw-com\.near/
      );
    } finally {
      if (prevContract === undefined) delete process.env.NEAR_CONTRACT_ID;
      else process.env.NEAR_CONTRACT_ID = prevContract;
    }
  });

  it("takes NEAR_CONTRACT_ID from signed envelope.issuer when unset", () => {
    const prevContract = process.env.NEAR_CONTRACT_ID;
    try {
      delete process.env.NEAR_CONTRACT_ID;
      process.env.NEAR_RPC_URL = DEFAULT_ARCHIVAL_NEAR_RPC_URL;
      const { contract, contractSource } = ensureNearEnv({
        envelope: {
          issuer: buildIssuer({ apiBaseUrl: "https://api.identyclaw.com" })
        }
      });
      assert.equal(contract, DEFAULT_PASSPORT_CONTRACT_ID);
      assert.equal(contractSource, "issuer");
    } finally {
      if (prevContract === undefined) delete process.env.NEAR_CONTRACT_ID;
      else process.env.NEAR_CONTRACT_ID = prevContract;
    }
  });

  it("forces archival primary and disables pruned fallback for tip", () => {
    assert.equal(isPrunedNearRpcUrl("https://rpc.mainnet.fastnear.com"), true);
    const prev = process.env.NEAR_RPC_URL;
    try {
      process.env.NEAR_RPC_URL = "https://rpc.mainnet.fastnear.com";
      assert.deepEqual(tipRpcFetchOptions(), {
        primaryRpcUrl: DEFAULT_ARCHIVAL_NEAR_RPC_URL,
        fallbackRpcUrl: null
      });
    } finally {
      if (prev === undefined) delete process.env.NEAR_RPC_URL;
      else process.env.NEAR_RPC_URL = prev;
    }
  });

  it("does not treat pruned UNKNOWN_BLOCK path: tip fetch uses archival + null fallback", async () => {
    const prev = process.env.NEAR_RPC_URL;
    process.env.NEAR_RPC_URL = "https://rpc.mainnet.fastnear.com";
    const calls = [];
    const fake = {
      async fetchNearRpc(_body, options) {
        calls.push(options);
        return {
          result: { header: { hash: "RealTip", height: 42 } }
        };
      }
    };
    try {
      const tip = await resolveTip("RealTip", fake);
      assert.equal(tip.exists, true);
      assert.equal(calls.length, 1);
      assert.equal(calls[0].primaryRpcUrl, DEFAULT_ARCHIVAL_NEAR_RPC_URL);
      assert.equal(calls[0].fallbackRpcUrl, null);
    } finally {
      if (prev === undefined) delete process.env.NEAR_RPC_URL;
      else process.env.NEAR_RPC_URL = prev;
    }
  });
});

describe("verifyFileViaRpc tip-first key@time", () => {
  const { verifyFileViaRpc } = require("../lib/verify-rpc");

  function signedPackage(agentSecretKey, { publicKeyBytes, blockHash = "TipHash" }) {
    const payload = "rpc-bind";
    const hash = crypto.createHash("sha256").update(payload).digest("hex");
    const envelope = buildEnvelope({
      roditId: "abcdefghijkl",
      addressee: "MUNDO",
      timestamp: "2026-11-28T12:00:00.000Z",
      blockHash,
      noncetsHex: "E".repeat(32),
      hash,
      mode: "raw"
    });
    const signed = signEnvelope(envelope, agentSecretKey);
    signed.publicKey = Buffer.from(publicKeyBytes)
      .toString("base64")
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/g, "");
    return { payload, hash, signed };
  }

  it("with blockHash binds via publickey key@time even when current key still matches", async () => {
    const kp = nacl.sign.keyPair();
    const { payload, signed } = signedPackage(kp.secretKey, {
      publicKeyBytes: kp.publicKey
    });
    const file = tmpFile("rpc-tip-first.bin", payload);
    const sigPath = tmpFile("rpc-tip-first.sig.json", JSON.stringify(signed));

    let historicCalls = 0;
    let currentKeyCalls = 0;
    const fake = {
      async fetchNearRpc() {
        return { result: { header: { hash: "TipHash", height: 99 } } };
      },
      async nearorg_rpc_tokenfromroditid() {
        return {
          token_id: "abcdefghijkl",
          owner_id: Buffer.from(kp.publicKey).toString("hex"),
          metadata: { not_after: "1970-01-01T00:00:00.000Z" }
        };
      },
      async nearorg_rpc_fetchpublickeybytes(ownerId) {
        currentKeyCalls += 1;
        return new Uint8Array(Buffer.from(ownerId, "hex"));
      },
      async api_fetchpublickeybytes(opts) {
        historicCalls += 1;
        assert.equal(opts.token_id, "abcdefghijkl");
        assert.equal(opts.block_id, 99);
        return {
          token_id: "abcdefghijkl",
          publicKey: null,
          owner_id: Buffer.from(kp.publicKey).toString("hex"),
          source: "identyclaw-sqlite",
          txHash: "txMint",
          blockHeight: 50,
          cacheMiss: null,
          publicKeyBytes: kp.publicKey,
          raw: {}
        };
      }
    };

    const report = await verifyFileViaRpc({
      path: file,
      sig: sigPath,
      skipHmacApi: true,
      nearRpcUrl: "https://rpc.example.test",
      nearContractId: "genaaaa-identyclaw-com.near",
      _testBlockchainService: fake
    });

    assert.equal(report.verified, true);
    assert.equal(report.checks.historicTried, true);
    assert.equal(historicCalls, 1);
    assert.equal(currentKeyCalls, 0);
    assert.equal(report.passportKeySource, "identyclaw-sqlite");
    assert.match(report.reasons.join("\n"), /bound at tip via publickey/);
  });

  it("after rotation: current owner differs but tip key still binds", async () => {
    const agentKp = nacl.sign.keyPair();
    const currentKp = nacl.sign.keyPair();
    const { payload, signed } = signedPackage(agentKp.secretKey, {
      publicKeyBytes: agentKp.publicKey,
      blockHash: "HistoricTip"
    });
    const file = tmpFile("rpc-historic.bin", payload);
    const sigPath = tmpFile("rpc-historic.sig.json", JSON.stringify(signed));

    let historicCalls = 0;
    let currentKeyCalls = 0;
    const fake = {
      async fetchNearRpc() {
        return { result: { header: { hash: "HistoricTip", height: 123 } } };
      },
      async nearorg_rpc_tokenfromroditid() {
        return {
          token_id: "abcdefghijkl",
          owner_id: Buffer.from(currentKp.publicKey).toString("hex"),
          metadata: { not_after: "1970-01-01T00:00:00.000Z" }
        };
      },
      async nearorg_rpc_fetchpublickeybytes(ownerId) {
        currentKeyCalls += 1;
        return new Uint8Array(Buffer.from(ownerId, "hex"));
      },
      async api_fetchpublickeybytes(opts) {
        historicCalls += 1;
        assert.equal(opts.token_id, "abcdefghijkl");
        assert.equal(opts.block_id, 123);
        return {
          token_id: "abcdefghijkl",
          publicKey: null,
          owner_id: null,
          source: "identyclaw-sqlite",
          txHash: "txABC",
          blockHeight: 123,
          cacheMiss: null,
          publicKeyBytes: agentKp.publicKey,
          raw: {}
        };
      }
    };

    const report = await verifyFileViaRpc({
      path: file,
      sig: sigPath,
      skipHmacApi: true,
      nearRpcUrl: "https://rpc.example.test",
      nearContractId: "genaaaa-identyclaw-com.near",
      _testBlockchainService: fake
    });

    assert.equal(historicCalls, 1);
    assert.equal(currentKeyCalls, 0);
    assert.equal(report.verified, true);
    assert.equal(report.checks.historicTried, true);
    assert.equal(report.passportKeySource, "identyclaw-sqlite");
    assert.match(report.reasons.join("\n"), /bound at tip via publickey/);
  });

  it("without blockHash binds current key only (historicTried stays false)", async () => {
    const agentKp = nacl.sign.keyPair();
    const payload = "rpc-no-tip";
    const hash = crypto.createHash("sha256").update(payload).digest("hex");
    const envelope = buildEnvelope({
      roditId: "abcdefghijkl",
      addressee: "MUNDO",
      timestamp: "2026-11-28T12:00:00.000Z",
      noncetsHex: "F".repeat(32),
      hash,
      mode: "raw"
    });
    const signed = signEnvelope(envelope, agentKp.secretKey);
    signed.publicKey = Buffer.from(agentKp.publicKey)
      .toString("base64")
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/g, "");
    const file = tmpFile("rpc-no-tip.bin", payload);
    const sigPath = tmpFile("rpc-no-tip.sig.json", JSON.stringify(signed));

    let historicCalls = 0;
    const fake = {
      async fetchNearRpc() {
        throw new Error("tip should not run");
      },
      async nearorg_rpc_tokenfromroditid() {
        return {
          token_id: "abcdefghijkl",
          owner_id: Buffer.from(agentKp.publicKey).toString("hex"),
          metadata: { not_after: "1970-01-01T00:00:00.000Z" }
        };
      },
      async nearorg_rpc_fetchpublickeybytes(ownerId) {
        return new Uint8Array(Buffer.from(ownerId, "hex"));
      },
      async api_fetchpublickeybytes() {
        historicCalls += 1;
        throw new Error("historic should not run");
      }
    };

    const report = await verifyFileViaRpc({
      path: file,
      sig: sigPath,
      skipHmacApi: true,
      nearRpcUrl: "https://rpc.example.test",
      nearContractId: "genaaaa-identyclaw-com.near",
      _testBlockchainService: fake
    });

    assert.equal(historicCalls, 0);
    assert.equal(report.verified, true);
    assert.equal(report.checks.historicTried, false);
    assert.equal(report.passportKeySource, "near-rpc");
  });

  it("without blockHash fails closed on current key mismatch", async () => {
    const agentKp = nacl.sign.keyPair();
    const currentKp = nacl.sign.keyPair();
    const payload = "rpc-no-tip-mismatch";
    const hash = crypto.createHash("sha256").update(payload).digest("hex");
    const envelope = buildEnvelope({
      roditId: "abcdefghijkl",
      addressee: "MUNDO",
      timestamp: "2026-11-28T12:00:00.000Z",
      noncetsHex: "F".repeat(32),
      hash,
      mode: "raw"
    });
    const signed = signEnvelope(envelope, agentKp.secretKey);
    signed.publicKey = Buffer.from(agentKp.publicKey)
      .toString("base64")
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/g, "");
    const file = tmpFile("rpc-no-tip-mismatch.bin", payload);
    const sigPath = tmpFile(
      "rpc-no-tip-mismatch.sig.json",
      JSON.stringify(signed)
    );

    let historicCalls = 0;
    const fake = {
      async fetchNearRpc() {
        throw new Error("tip should not run");
      },
      async nearorg_rpc_tokenfromroditid() {
        return {
          token_id: "abcdefghijkl",
          owner_id: Buffer.from(currentKp.publicKey).toString("hex"),
          metadata: { not_after: "1970-01-01T00:00:00.000Z" }
        };
      },
      async nearorg_rpc_fetchpublickeybytes(ownerId) {
        return new Uint8Array(Buffer.from(ownerId, "hex"));
      },
      async api_fetchpublickeybytes() {
        historicCalls += 1;
        throw new Error("historic should not run");
      }
    };

    const report = await verifyFileViaRpc({
      path: file,
      sig: sigPath,
      skipHmacApi: true,
      nearRpcUrl: "https://rpc.example.test",
      nearContractId: "genaaaa-identyclaw-com.near",
      _testBlockchainService: fake
    });

    assert.equal(historicCalls, 0);
    assert.equal(report.verified, false);
    assert.equal(report.checks.historicTried, false);
    assert.match(report.reasons.join("\n"), /no envelope\.blockHash/);
  });
});

describe("envelope.issuer discovery", () => {
  it("resolveVerifyBaseUrl prefers explicit then issuer then default", () => {
    const issuer = buildIssuer({ apiBaseUrl: "https://issuer.example/" });
    assert.equal(
      resolveVerifyBaseUrl("https://override.example/", { issuer }),
      "https://override.example"
    );
    assert.equal(resolveVerifyBaseUrl(null, { issuer }), "https://issuer.example");
    assert.equal(
      resolveVerifyBaseUrl(null, {}),
      String(process.env.IDENTYCLAW_BASE_URL || "https://api.identyclaw.com").replace(
        /\/$/,
        ""
      )
    );
  });

  it("verifyPackage records issuer and still verifies legacy packages", () => {
    const kp = nacl.sign.keyPair();
    const hash = crypto.createHash("sha256").update("issuer-pkg").digest("hex");
    const withIssuer = signEnvelope(
      buildEnvelope({
        roditId: "abcdefghijkl",
        addressee: "PEER",
        timestamp: "2026-11-28T12:00:00.000Z",
        blockHash: "Tip",
        noncetsHex: "E".repeat(32),
        hash,
        mode: "raw",
        issuer: buildIssuer({ apiBaseUrl: "https://api.identyclaw.com" })
      }),
      kp.secretKey
    );
    const ok = verifyPackage({ package: withIssuer, hash });
    assert.equal(ok.verified, true);
    assert.deepEqual(ok.issuer, {
      apiBaseUrl: "https://api.identyclaw.com",
      network: DEFAULT_ISSUER_NETWORK,
      passportContractId: DEFAULT_PASSPORT_CONTRACT_ID
    });
    assert.match(ok.human, /Issuer \(api\/network\/contract\)/);

    const legacy = signEnvelope(
      buildEnvelope({
        roditId: "abcdefghijkl",
        addressee: "PEER",
        timestamp: "2026-11-28T12:00:00.000Z",
        blockHash: "Tip",
        noncetsHex: "F".repeat(32),
        hash,
        mode: "raw"
      }),
      kp.secretKey
    );
    const legacyOk = verifyPackage({ package: legacy, hash });
    assert.equal(legacyOk.verified, true);
    assert.equal(legacyOk.issuer, null);
    assert.match(legacyOk.reasons.join("\n"), /no envelope\.issuer/);
  });

  it("verifyFile uses issuer.apiBaseUrl when baseUrl omitted", async () => {
    const kp = nacl.sign.keyPair();
    const hash = crypto.createHash("sha256").update("issuer-base").digest("hex");
    const signed = signEnvelope(
      buildEnvelope({
        roditId: "abcdefghijkl",
        addressee: "PEER",
        timestamp: "2026-11-28T12:00:00.000Z",
        blockHash: "Tip",
        noncetsHex: "A".repeat(32),
        hash,
        mode: "raw",
        issuer: buildIssuer({ apiBaseUrl: "https://from-issuer.example" })
      }),
      kp.secretKey
    );
    const report = await verifyFile({
      hash,
      sig: signed,
      skipHmacApi: true
    });
    assert.equal(report.verified, true);
    assert.equal(report.apiBaseUrl, "https://from-issuer.example");
    assert.match(report.reasons.join("\n"), /apiBaseUrl taken from signed envelope\.issuer/);
  });
});

describe("CLI smoke", () => {
  it("exits 0 on valid package via bin", async () => {
    const { spawnSync } = require("child_process");
    const kp = nacl.sign.keyPair();
    const payload = "cli-smoke";
    const hash = crypto.createHash("sha256").update(payload).digest("hex");
    const envelope = buildEnvelope({
      roditId: "abcdefghijkl",
      addressee: "MUNDO",
      timestamp: "2026-11-28T12:00:00.000Z",
      blockHash: "Tip",
      noncetsHex: "D".repeat(32),
      hash,
      mode: "raw"
    });
    const signed = signEnvelope(envelope, kp.secretKey);
    const file = tmpFile("cli.bin", payload);
    const sigPath = tmpFile("cli.sig.json", JSON.stringify(signed));
    const bin = path.join(__dirname, "../bin/verify-signature.js");
    const result = spawnSync(
      process.execPath,
      [
        bin,
        "verify",
        "--path",
        file,
        "--sig",
        sigPath,
        "--skip-hmac-api"
      ],
      { encoding: "utf8" }
    );
    assert.equal(result.status, 0, result.stderr || result.stdout);
    const parsed = JSON.parse(result.stdout);
    assert.equal(parsed.verified, true);
  });
});
