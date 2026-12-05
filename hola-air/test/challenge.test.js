"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const {
  createAirChallenge,
  parseAirChallenge,
  extractPeerAirChallenge,
  AIR_CHALLENGE_PREFIX,
  buildAirChallengePrefix,
} = require("../index.js");
const { computeHolaChecksum } = require("@rodit/hola-client");

describe("@rodit/hola-air", () => {
  it("creates and parses HEY wire with valid checksum", () => {
    const nonce = "0123456789ABCDEF0123456789ABCDEF";
    const { line, tokenId, challengeNonce } = createAirChallenge("abcdefghijkl", {
      noncetsHex: nonce,
    });
    assert.equal(tokenId, "abcdefghijkl");
    assert.equal(challengeNonce, nonce);
    assert.ok(line.startsWith(`${AIR_CHALLENGE_PREFIX}/`));
    const prefix = buildAirChallengePrefix(tokenId, nonce);
    assert.equal(line, `${prefix}${computeHolaChecksum(prefix)}`);

    const parsed = parseAirChallenge(line);
    assert.ok(parsed);
    assert.equal(parsed.tokenId, "abcdefghijkl");
    assert.equal(parsed.noncetsHex, nonce);
    assert.equal(extractPeerAirChallenge(`noise ${line} more`).line, line);
  });

  it("rejects bad checksum and shape", () => {
    const { line } = createAirChallenge("abcdefghijkl");
    const bad = line.slice(0, -1) + (line.endsWith("A") ? "B" : "A");
    assert.equal(parseAirChallenge(bad), null);
    assert.equal(parseAirChallenge("HEY/short/00/A"), null);
    assert.throws(() => createAirChallenge("nope"));
  });
});
