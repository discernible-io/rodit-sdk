export const AIR_CHALLENGE_PREFIX: "HEY";
export const AIR_CHALLENGE_CHAR_ESTIMATE: 52;
export const PASSPORT_ID_PATTERN: RegExp;

export type AirChallenge = {
  /** Wire line: HEY/<id>/<noncetsHex>/<checksum> */
  line: string;
  tokenId: string;
  /** Uppercase 32-hex challenge nonce. */
  challengeNonce: string;
};

export function normalizePassportId(value: unknown): string;
export function randomNoncetsHex(): string;
export function buildAirChallengePrefix(
  tokenId: string,
  noncetsHex: string
): string;
export function createAirChallenge(
  tokenId: string,
  options?: { noncetsHex?: string }
): AirChallenge;
export function parseAirChallenge(raw: unknown): {
  tokenId: string;
  noncetsHex: string;
  line: string;
} | null;
export function extractPeerAirChallenge(raw: unknown): {
  tokenId: string;
  noncetsHex: string;
  line: string;
} | null;
