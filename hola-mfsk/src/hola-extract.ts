/**
 * Pull first plausible HOLA/… line from decoded text.
 * Match is case-insensitive; returned substring preserves the source casing.
 */
export function extractHolaFromDecodedText(text: string): string | null {
  const source = String(text || "");
  const match = source.match(
    /hola\/[a-z0-9.:\-+=]+(?:\/[a-z0-9.:\-+=]+){5,}/i
  );
  return match ? match[0] : null;
}
