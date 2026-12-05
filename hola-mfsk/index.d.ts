/** Harmonic 4-tone MFSK for audible HOLA transport (isomorphic PHY). */

export const FSK_SAMPLE_RATE: 16000;
/** Base frequencies (2 bits/symbol). */
export const FSK_TONES_HZ: readonly [1800, 2100, 2400, 2700];
/** ~100 baud × 2 bits ≈ 200 bps. */
export const FSK_BAUD: 100;
export const FSK_BITS_PER_SYMBOL: 2;

export function markerSampleCount(sampleRate?: number): number;
export function sofConfirmSamples(sampleRate?: number): number;

/** Frame text as COBS(payload ‖ CRC-16) ‖ 0x00. */
export function frameHolaBytes(text: string): Uint8Array;
/** Scan bit stream for COBS‖0x00 frames; first valid CRC-16 UTF-8 payload. */
export function deframeFramedText(bits: number[]): string | null;
/** Deframe then extract a HOLA/… line (or raw hola/ prefix). */
export function deframeHolaBytes(bits: number[]): string | null;

export type MfskBandBusyScore = {
  busy: boolean;
  recent: number;
  noise: number;
  ratio: number;
};

/** PHY carrier sense — MFSK-band energy only (no SOF / framing). */
export function scoreMfskBandBusy(
  pcm: Float32Array | Int16Array,
  sampleRate?: number
): MfskBandBusyScore;

export function isMfskBandBusy(
  pcm: Float32Array | Int16Array,
  sampleRate?: number
): boolean;

export function findSofOffset(
  pcm: Float32Array | Int16Array,
  sampleRate?: number,
  fromOffset?: number,
  toOffset?: number
): number | null;

export function findEofOffset(
  pcm: Float32Array | Int16Array,
  sampleRate?: number,
  fromOffset?: number,
  toOffset?: number
): number | null;

export function payloadStartAfterSof(
  sofOffset: number,
  sampleRate?: number
): number;

export function estimatePlaceholderHola(holaCharEstimate?: number): string;
export function estimatePlaceholderChallenge(charEstimate?: number): string;
export function maxDemodSamplesAfterPayload(sampleRate?: number): number;
export function estimateFskDurationMs(text: string, sampleRate?: number): number;

export type EncodedHolaPcm = {
  samples: Int16Array;
  sampleRate: number;
  durationMs: number;
  layout: {
    warmupSamples: number;
    sofSamples: number;
    payloadSamples: number;
    eofSamples: number;
    sofStart: number;
    payloadStart: number;
    eofStart: number;
  };
};

export function encodeHolaToPcm(
  text: string,
  options?: { sampleRate?: number }
): EncodedHolaPcm;

export type DecodePcmOptions = {
  /** Absolute sample index where SOF begins. */
  sofOffset?: number;
};

export function decodePcmToFramedText(
  pcm: Float32Array | Int16Array,
  sampleRate?: number,
  options?: DecodePcmOptions
): { text: string | null };

export function decodePcmToHola(
  pcm: Float32Array | Int16Array,
  sampleRate?: number,
  options?: DecodePcmOptions
): { hola: string | null; text: string };
