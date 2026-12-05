"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const {
  extractHolaFromDecodedText,
  extractOfferRedeemToken,
  extractHolaFromQrPayload,
  buildVerifyDeepLink,
  buildOfferUrl,
  normalizeHolaInput,
  normalizeRedeemToken,
} = require("../index.js");

const hola =
  "HOLA/MUNDO/abcdefghijkl/2026-01-01T00:00:00.000Z/0123456789ABCDEF0123456789ABCDEF/API.IDENTYCLAW.COM/SIGTEST/A";

describe("@rodit/hola-qr payload", () => {
  it("extracts HOLA from text and QR deep links", () => {
    assert.equal(extractHolaFromDecodedText(`xx ${hola} yy`), hola);
    const fromQr = extractHolaFromQrPayload(
      `https://verify.identyclaw.com/?hola=${encodeURIComponent(hola)}&expect=abcdefghijkl`
    );
    assert.equal(fromQr.hola, hola);
    assert.equal(fromQr.expectTokenId, "abcdefghijkl");
    assert.equal(extractHolaFromQrPayload(hola).hola, hola);
  });

  it("parses /o/{26} offer tokens", () => {
    const token = "0123456789ABCDEFGHJKMNPQRS";
    assert.equal(
      extractOfferRedeemToken(`https://verify.identyclaw.com/o/${token}`),
      token
    );
    assert.equal(normalizeRedeemToken(token.toLowerCase()), token);
    assert.equal(extractOfferRedeemToken(hola), null);
  });

  it("builds verify deep links and offer URLs", () => {
    const href = buildVerifyDeepLink(hola, "abcdefghijkl", {
      verifyOrigin: "https://verify.identyclaw.com",
      destinatary: "MUNDO",
    });
    assert.match(href, /hola=/);
    assert.match(href, /expect=abcdefghijkl/);
    assert.match(href, /destinatary=MUNDO/);
    assert.equal(
      buildOfferUrl("0123456789ABCDEFGHJKMNPQRS", "https://verify.identyclaw.com"),
      "https://verify.identyclaw.com/o/0123456789ABCDEFGHJKMNPQRS"
    );
  });

  it("normalizeHolaInput classifies offer vs raw", () => {
    const offer = normalizeHolaInput(
      "https://verify.identyclaw.com/o/0123456789ABCDEFGHJKMNPQRS",
      { verifyOrigin: "https://verify.identyclaw.com" }
    );
    assert.equal(offer.source, "offer");
    assert.equal(offer.redeemToken, "0123456789ABCDEFGHJKMNPQRS");
    const raw = normalizeHolaInput(hola);
    assert.equal(raw.source, "raw");
    assert.equal(raw.hola, hola);
  });
});
