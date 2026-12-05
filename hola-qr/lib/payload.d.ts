export const OFFER_REDEEM_TOKEN_PATTERN: RegExp;
export const DESTINATARY_MAX_LENGTH: 12;

export function extractHolaFromDecodedText(text: string): string | null;
export function extractOfferRedeemToken(raw: string): string | null;
export function extractHolaFromQrPayload(raw: string): {
  hola: string;
  expectTokenId: string | null;
} | null;
export function holaLogPreview(hola: string): string;
export function normalizeRedeemToken(value: unknown): string;
export function parseOfferPath(pathname?: string): string;
export function normalizeDestinatary(value: unknown): string;

export function buildVerifyDeepLink(
  hola: string,
  publishedTokenId: string,
  options: { verifyOrigin: string; destinatary?: string }
): string;

export function buildDeepLink(
  verifyOrigin: string,
  hola: string,
  tokenId?: string,
  destinatary?: string
): string;

export function buildOfferUrl(redeemToken: string, verifyOrigin: string): string;

export function normalizeHolaInput(
  raw: string,
  options?: { verifyOrigin?: string }
): {
  hola: string;
  redeemToken: string;
  expect: string;
  destinatary: string;
  source: "offer" | "url" | "raw" | "empty";
};
