"use strict";

/** Crockford base32, 26 chars: uppercase, no I, L, O, or U. */
const OFFER_REDEEM_TOKEN = /^[0-9A-HJKMNP-TV-Z]{26}$/;
const OFFER_REDEEM_TOKEN_PATTERN = OFFER_REDEEM_TOKEN;
const OFFER_PATH_PATTERN = /^\/o\/([0-9A-HJKMNP-TV-Za-hjkmnp-tv-z]{26})\/?$/;
const DESTINATARY_MAX_LENGTH = 12;

/**
 * Pull first plausible HOLA/… line from decoded text.
 * Match is case-insensitive; returned substring preserves the source casing.
 */
function extractHolaFromDecodedText(text) {
  const source = String(text || "");
  const match = source.match(
    /hola\/[a-z0-9.:\-+=]+(?:\/[a-z0-9.:\-+=]+){5,}/i
  );
  return match ? match[0] : null;
}

function stripTrailingSlash(value) {
  return String(value || "").replace(/\/$/, "");
}

function normalizeDestinatary(value) {
  const letters = String(value || "")
    .toUpperCase()
    .match(/[A-Z]/g);
  if (!letters) return "";
  return letters.join("").slice(0, DESTINATARY_MAX_LENGTH);
}

function normalizeRedeemToken(value) {
  const token = String(value || "")
    .trim()
    .toUpperCase();
  return OFFER_REDEEM_TOKEN_PATTERN.test(token) ? token : "";
}

/**
 * Redeem token from pathname `/o/{26}` (OpenAPI offer redeemToken).
 */
function parseOfferPath(pathname) {
  const match = String(pathname || "").match(OFFER_PATH_PATTERN);
  return match ? normalizeRedeemToken(match[1]) : "";
}

/**
 * Redeem token from a short offer QR (`https://verify…/o/<token>`).
 * A raw `HOLA/` line and a `?hola=` link are not offers.
 */
function extractOfferRedeemToken(raw) {
  const text = String(raw || "").trim();
  if (!text || /^HOLA\//i.test(text)) return null;

  const fromPath = (pathname) => {
    const parts = pathname.split("/").filter(Boolean);
    if (parts.length < 2) return null;
    if (parts[parts.length - 2].toLowerCase() !== "o") return null;
    const token = parts[parts.length - 1].toUpperCase();
    return OFFER_REDEEM_TOKEN.test(token) ? token : null;
  };

  try {
    return fromPath(new URL(text).pathname);
  } catch {
    const embedded = text.match(
      /(?:^|\/)o\/([0-9a-hjkmnp-tv-z]{26})(?=$|[/?#])/i
    );
    if (!embedded) return null;
    const token = embedded[1].toUpperCase();
    return OFFER_REDEEM_TOKEN.test(token) ? token : null;
  }
}

/**
 * HOLA from a camera QR: raw line, or verify-site deep link (`?hola=`).
 * Optional `expect` pins the signer Passport ID from the same URL.
 * Short offer URLs (`/o/<token>`) are not HOLA lines — use
 * `extractOfferRedeemToken` and `POST /api/hola/offer/take`.
 */
function extractHolaFromQrPayload(raw) {
  const text = String(raw || "").trim();
  if (/^HOLA\//i.test(text)) {
    return { hola: text, expectTokenId: null };
  }
  try {
    const url = new URL(text);
    const fromQuery = url.searchParams.get("hola");
    if (fromQuery && /^HOLA\//i.test(fromQuery.trim())) {
      const expect = String(url.searchParams.get("expect") || "")
        .trim()
        .toLowerCase();
      return {
        hola: fromQuery.trim(),
        expectTokenId: expect || null,
      };
    }
  } catch {
    // not a URL
  }
  const embedded = extractHolaFromDecodedText(text);
  if (embedded) return { hola: embedded, expectTokenId: null };
  return null;
}

/**
 * Log-safe HOLA preview: recipient + tokenId + timestamp only (no nonce/sig).
 */
function holaLogPreview(hola) {
  const parts = String(hola || "")
    .trim()
    .split("/")
    .filter(Boolean);
  if (parts.length === 0) return "—";
  const head = parts.slice(0, Math.min(4, parts.length)).join("/");
  return parts.length > 4 ? `${head}/…` : head;
}

/**
 * Build verify SPA deep link that encodes a HOLA in a QR payload.
 * `verifyOrigin` is required (e.g. https://verify.identyclaw.com).
 */
function buildVerifyDeepLink(hola, publishedTokenId, options) {
  const opts = options || {};
  const origin = stripTrailingSlash(opts.verifyOrigin || "");
  if (!origin) {
    throw new Error("verifyOrigin is required to build verify deep links");
  }
  const url = new URL(`${origin}/`);
  url.searchParams.set("hola", String(hola || "").trim());
  const expect = String(publishedTokenId || "")
    .trim()
    .toLowerCase();
  if (expect) url.searchParams.set("expect", expect);
  const pin = normalizeDestinatary(opts.destinatary);
  if (pin) url.searchParams.set("destinatary", pin);
  return url.toString();
}

/** Alias used by LiveKit worker deeplink helper. */
function buildDeepLink(verifyOrigin, hola, tokenId, destinatary) {
  return buildVerifyDeepLink(hola, tokenId, { verifyOrigin, destinatary });
}

/**
 * Build absolute offer URL `https://verify…/o/{26}`.
 */
function buildOfferUrl(redeemToken, verifyOrigin) {
  const origin = stripTrailingSlash(verifyOrigin || "");
  const token = normalizeRedeemToken(redeemToken);
  if (!origin) throw new Error("verifyOrigin is required to build offer URLs");
  if (!token) throw new Error("redeemToken must be Crockford-26");
  return `${origin}/o/${token}`;
}

function isHttpUrl(value) {
  try {
    const url = new URL(String(value || "").trim());
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

function sameVerifyOrigin(url, verifyOrigin) {
  if (!verifyOrigin) return false;
  try {
    return (
      url.origin.toLowerCase() === new URL(verifyOrigin).origin.toLowerCase()
    );
  } catch {
    return false;
  }
}

function isHolaQueryVerifyUrl(url, verifyOrigin) {
  if (!sameVerifyOrigin(url, verifyOrigin)) return false;
  const path = (url.pathname || "/").replace(/\/$/, "") || "/";
  return path === "/" || path === "/verify";
}

function emptyNormalized() {
  return {
    hola: "",
    redeemToken: "",
    expect: "",
    destinatary: "",
    source: "empty",
  };
}

/**
 * Normalize pasted/scanned input into HOLA, offer token, or empty.
 * Hosts that need env-based defaults should pass `verifyOrigin` explicitly.
 */
function normalizeHolaInput(raw, options) {
  const verifyOrigin = stripTrailingSlash((options && options.verifyOrigin) || "");
  const trimmed = String(raw || "").trim();
  if (!trimmed) return emptyNormalized();

  const bareToken = normalizeRedeemToken(trimmed);
  if (bareToken && !trimmed.includes("/")) {
    return {
      hola: "",
      redeemToken: bareToken,
      expect: "",
      destinatary: "",
      source: "offer",
    };
  }

  if (isHttpUrl(trimmed)) {
    try {
      const url = new URL(trimmed);
      const offerToken = sameVerifyOrigin(url, verifyOrigin)
        ? parseOfferPath(url.pathname)
        : "";
      if (offerToken) {
        return {
          hola: "",
          redeemToken: offerToken,
          expect: String(url.searchParams.get("expect") || "")
            .trim()
            .toLowerCase(),
          destinatary: normalizeDestinatary(
            url.searchParams.get("destinatary") || url.searchParams.get("to")
          ),
          source: "offer",
        };
      }
      // Also accept /o/{26} without origin pin when path matches.
      const anyOffer = extractOfferRedeemToken(trimmed);
      if (anyOffer && parseOfferPath(url.pathname)) {
        return {
          hola: "",
          redeemToken: anyOffer,
          expect: String(url.searchParams.get("expect") || "")
            .trim()
            .toLowerCase(),
          destinatary: normalizeDestinatary(
            url.searchParams.get("destinatary") || url.searchParams.get("to")
          ),
          source: "offer",
        };
      }
      if (isHolaQueryVerifyUrl(url, verifyOrigin) || url.searchParams.get("hola")) {
        const hola = String(url.searchParams.get("hola") || "").trim();
        if (hola) {
          return {
            hola,
            redeemToken: "",
            expect: String(url.searchParams.get("expect") || "")
              .trim()
              .toLowerCase(),
            destinatary: normalizeDestinatary(
              url.searchParams.get("destinatary") || url.searchParams.get("to")
            ),
            source: "url",
          };
        }
      }
    } catch {
      // fall through
    }
  }

  return {
    hola: trimmed,
    redeemToken: "",
    expect: "",
    destinatary: "",
    source: "raw",
  };
}

module.exports = {
  OFFER_REDEEM_TOKEN_PATTERN,
  DESTINATARY_MAX_LENGTH,
  extractHolaFromDecodedText,
  extractOfferRedeemToken,
  extractHolaFromQrPayload,
  holaLogPreview,
  normalizeRedeemToken,
  parseOfferPath,
  normalizeDestinatary,
  buildVerifyDeepLink,
  buildDeepLink,
  buildOfferUrl,
  normalizeHolaInput,
};
