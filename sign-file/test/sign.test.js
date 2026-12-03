"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const nacl = require("tweetnacl");
const {
  canonicalize,
  parseCanonicalJson,
  hashFile,
  buildEnvelope,
  buildIssuer,
  signEnvelope,
  signFile,
  normalizeMode,
  validateSha256Hex,
  FILESIGN_PROFILE,
  DEFAULT_ISSUER_NETWORK,
  DEFAULT_PASSPORT_CONTRACT_ID,
  effectiveClaimType,
  normalizeClaim
} = require("../lib/sign");

function tmpFile(name, contents, encoding = "utf8") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sign-file-"));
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
});

describe("hashFile", () => {
  it("hashes empty file", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sign-file-"));
    const p = path.join(dir, "empty.bin");
    fs.writeFileSync(p, Buffer.alloc(0));
    const r = await hashFile(p, { mode: "raw" });
    assert.equal(
      r.hash,
      "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
    );
  });

  it("rejects unknown mode", async () => {
    const p = tmpFile("x.bin", "x");
    await assert.rejects(() => hashFile(p, { mode: "nope" }), /Unknown mode/);
  });
});

describe("claim", () => {
  it("absence means authorship", () => {
    assert.equal(effectiveClaimType({}), "authorship");
    assert.equal(normalizeClaim(undefined), undefined);
  });

  it("accepts witness and embeds optional quorum fields", () => {
    const envelope = buildEnvelope({
      roditId: "abcdefghijkl",
      addressee: "MUNDO",
      timestamp: "2026-01-01T00:00:00.000Z",
      noncetsHex: "AA".repeat(16),
      blockHash: "tipHash",
      blockTime: "2026-01-01T00:00:00.400Z",
      quorum: ["ntp_a", "near"],
      likely_time_difference_ms: 40,
      apiHashChallenge: "sig",
      claim: { type: "witness" },
      hash: "ab".repeat(32),
      mode: "prehash",
      issuer: buildIssuer({ apiBaseUrl: "https://api.identyclaw.com" })
    });
    assert.equal(envelope.claim.type, "witness");
    assert.deepEqual(envelope.quorum, ["ntp_a", "near"]);
    assert.equal(effectiveClaimType(envelope), "witness");
  });

  it("rejects unknown claim.type", () => {
    assert.throws(() => normalizeClaim({ type: "nope" }), /claim.type/);
  });
});

describe("signEnvelope", () => {
  it("round-trips with a random key", () => {
    const kp = nacl.sign.keyPair();
    const envelope = buildEnvelope({
      roditId: "abcdefghijkl",
      addressee: "MUNDO",
      timestamp: "2026-01-01T00:00:00.000Z",
      noncetsHex: "AA".repeat(16),
      blockHash: "bb".repeat(32),
      hash: "ab".repeat(32),
      mode: "raw",
      issuer: buildIssuer({ apiBaseUrl: "https://api.identyclaw.com" })
    });
    const signed = signEnvelope(envelope, kp.secretKey);
    assert.equal(signed.envelope.profile, FILESIGN_PROFILE);
    assert.equal(effectiveClaimType(signed.envelope), "authorship");
    assert.deepEqual(signed.envelope.issuer, {
      apiBaseUrl: "https://api.identyclaw.com",
      network: DEFAULT_ISSUER_NETWORK,
      passportContractId: DEFAULT_PASSPORT_CONTRACT_ID
    });
    assert.match(signed.agentSig, /^[A-Za-z0-9_-]+$/);
    assert.equal(normalizeMode("RAW"), "raw");
    assert.equal(validateSha256Hex("ab".repeat(32)), "ab".repeat(32));
  });
});

describe("signFile issuer", () => {
  it("embeds signed issuer from baseUrl defaults", async () => {
    const bs58 = require(require.resolve("bs58", {
      paths: [require.resolve("@rodit/hola-client")]
    }));
    const kp = nacl.sign.keyPair();
    const nearPrivateKey = `ed25519:${bs58.encode(Buffer.from(kp.secretKey))}`;
    const file = tmpFile("issuer.bin", "hello-issuer");
    const result = await signFile({
      path: file,
      addressee: "PEERTOKEN12",
      nearPrivateKey,
      roditId: "abcdefghijkl",
      jwt: "unused-when-watermark-supplied",
      baseUrl: "https://api.example.test/",
      watermark: {
        timestamp: "2026-01-01T00:00:00.000Z",
        noncetsHex: "AA".repeat(16),
        blockHash: "bb".repeat(32),
        apiChallenge: "x"
      }
    });
    assert.deepEqual(result.package.envelope.issuer, {
      apiBaseUrl: "https://api.example.test",
      network: DEFAULT_ISSUER_NETWORK,
      passportContractId: DEFAULT_PASSPORT_CONTRACT_ID
    });
  });
});
