/**
 * Harmonic 4-tone MFSK for audible HOLA transport over voice-call / air path.
 * Tones 1800/2100/2400/2700 Hz with voiced partials — speech-formant band so
 * Mac Voice Isolation is less likely to gate the proof than pure 700/1100 FSK.
 *
 * Air packet: AGC warmup → SOF chirp → HOLA frame (COBS(payload‖CRC-16)‖0x00) → EOF chirp.
 */

import { extractHolaFromDecodedText } from "./hola-extract";

export const FSK_SAMPLE_RATE = 16000;
/** Base frequencies (2 bits/symbol). Keep identical in mintclient-idc. */
export const FSK_TONES_HZ = [1800, 2100, 2400, 2700] as const;
/** ~100 baud × 2 bits ≈ 200 bps; ~8–9 s for a ~200-char framed HOLA. */
export const FSK_BAUD = 100;
export const FSK_BITS_PER_SYMBOL = 2;

/** Continuous carrier before SOF so call AGC / Voice Isolation can settle. */
const WARMUP_MS = 350;
const WARMUP_TONE_HZ = FSK_TONES_HZ[0];
/** Start-of-transmission / end-of-transmission chirp length. */
const MARKER_MS = 120;
/** SOF: tones 0,3,0,3… — distinct from steady warmup. */
const SOF_TONE_PAIR = [0, 3] as const;
/** EOF: tones 1,2,1,2… — distinct from SOF and data-looking runs. */
const EOF_TONE_PAIR = [1, 2] as const;
const PARTIAL_WEIGHTS = [1, 0.5, 0.25] as const;
/** Max UTF-8 payload bytes (same cap as the old 16-bit length field). */
const MAX_PAYLOAD_BYTES = 0xffff;

function warmupSampleCount(sampleRate: number = FSK_SAMPLE_RATE): number {
  const sps = samplesPerSymbol(sampleRate);
  // Keep an integer symbol count so demod symbol phase stays aligned into the frame.
  return Math.max(sps, Math.round(((WARMUP_MS / 1000) * sampleRate) / sps) * sps);
}

function markerSymbolCount(sampleRate: number = FSK_SAMPLE_RATE): number {
  const sps = samplesPerSymbol(sampleRate);
  return Math.max(4, Math.round(((MARKER_MS / 1000) * sampleRate) / sps));
}

export function markerSampleCount(sampleRate: number = FSK_SAMPLE_RATE): number {
  return markerSymbolCount(sampleRate) * samplesPerSymbol(sampleRate);
}

/**
 * Samples of payload needed after a candidate SOF before we commit to it.
 * Guards against locking on a trailing partial match at the buffer edge.
 */
export function sofConfirmSamples(sampleRate: number = FSK_SAMPLE_RATE): number {
  return markerSampleCount(sampleRate) + Math.round(sampleRate * 0.75);
}

function markerTonePattern(
  pair: readonly [number, number],
  sampleRate: number
): number[] {
  const n = markerSymbolCount(sampleRate);
  const out: number[] = [];
  for (let i = 0; i < n; i += 1) out.push(pair[i % 2]!);
  return out;
}

function samplesPerSymbol(sampleRate: number = FSK_SAMPLE_RATE): number {
  return Math.max(1, Math.round(sampleRate / FSK_BAUD));
}

/** CRC-16/CCITT-FALSE: poly 0x1021, init 0xFFFF, xorout 0. */
function crc16Ccitt(bytes: Uint8Array): number {
  let crc = 0xffff;
  for (let i = 0; i < bytes.length; i += 1) {
    crc ^= (bytes[i]! & 0xff) << 8;
    for (let bit = 0; bit < 8; bit += 1) {
      crc =
        (crc & 0x8000) !== 0
          ? ((crc << 1) ^ 0x1021) & 0xffff
          : (crc << 1) & 0xffff;
    }
  }
  return crc & 0xffff;
}

/**
 * Consistent Overhead Byte Stuffing — output never contains 0x00.
 * Overhead ≤ 1 + ⌈n/254⌉ bytes for an n-byte input.
 */
function cobsEncode(src: Uint8Array): Uint8Array {
  const out = new Uint8Array(src.length + 1 + Math.floor(src.length / 254));
  let write = 1;
  let codeIndex = 0;
  let code = 1;
  for (let i = 0; i < src.length; i += 1) {
    if (src[i] === 0) {
      out[codeIndex] = code;
      codeIndex = write;
      write += 1;
      code = 1;
    } else {
      out[write] = src[i]!;
      write += 1;
      code += 1;
      if (code === 0xff) {
        out[codeIndex] = code;
        codeIndex = write;
        write += 1;
        code = 1;
      }
    }
  }
  out[codeIndex] = code;
  return out.subarray(0, write);
}

/** Inverse of cobsEncode. Returns null if the block is malformed. */
function cobsDecode(src: Uint8Array): Uint8Array | null {
  if (src.length === 0) return null;
  for (let i = 0; i < src.length; i += 1) {
    if (src[i] === 0) return null;
  }
  const out = new Uint8Array(src.length);
  let write = 0;
  let read = 0;
  while (read < src.length) {
    const code = src[read]!;
    read += 1;
    if (code === 0 || read + (code - 1) > src.length) return null;
    for (let i = 1; i < code; i += 1) {
      out[write] = src[read]!;
      write += 1;
      read += 1;
    }
    if (code !== 0xff && read < src.length) {
      out[write] = 0;
      write += 1;
    }
  }
  return out.subarray(0, write);
}

function tryDecodeCobsFrame(cobsBody: Uint8Array): string | null {
  const decoded = cobsDecode(cobsBody);
  // Need ≥1 payload byte + 2-byte CRC.
  if (!decoded || decoded.length < 3) return null;
  const payload = decoded.subarray(0, decoded.length - 2);
  const expect =
    ((decoded[decoded.length - 2]! & 0xff) << 8) |
    (decoded[decoded.length - 1]! & 0xff);
  if (crc16Ccitt(payload) !== expect) return null;
  return new TextDecoder("utf-8").decode(payload);
}

function bytesToBits(bytes: Uint8Array): number[] {
  const bits: number[] = [];
  for (let i = 0; i < bytes.length; i += 1) {
    const b = bytes[i]!;
    for (let bit = 7; bit >= 0; bit -= 1) {
      bits.push((b >> bit) & 1);
    }
  }
  return bits;
}

function bitsToBytes(bits: number[]): Uint8Array {
  const n = Math.floor(bits.length / 8);
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) {
    let b = 0;
    for (let bit = 0; bit < 8; bit += 1) {
      b = (b << 1) | (bits[i * 8 + bit]! & 1);
    }
    out[i] = b;
  }
  return out;
}

/** Pack bits into 2-bit symbol indices (pad final nibble with 0). */
function bitsToSymbols(bits: number[]): number[] {
  const symbols: number[] = [];
  for (let i = 0; i < bits.length; i += FSK_BITS_PER_SYMBOL) {
    const hi = bits[i]! & 1;
    const lo = i + 1 < bits.length ? bits[i + 1]! & 1 : 0;
    symbols.push((hi << 1) | lo);
  }
  return symbols;
}

function symbolsToBits(symbols: number[]): number[] {
  const bits: number[] = [];
  for (let i = 0; i < symbols.length; i += 1) {
    const s = symbols[i]! & 3;
    bits.push((s >> 1) & 1);
    bits.push(s & 1);
  }
  return bits;
}

/**
 * Frame text as COBS(payload ‖ CRC-16) ‖ 0x00.
 * 0x00 never appears inside the COBS body, so frame ends are self-delimiting.
 */
export function frameHolaBytes(text: string): Uint8Array {
  const payload = new TextEncoder().encode(String(text || ""));
  if (payload.length === 0) {
    throw new Error("HOLA payload empty");
  }
  if (payload.length > MAX_PAYLOAD_BYTES) {
    throw new Error("HOLA payload too large for FSK frame");
  }
  const crc = crc16Ccitt(payload);
  const body = new Uint8Array(payload.length + 2);
  body.set(payload, 0);
  body[payload.length] = (crc >> 8) & 0xff;
  body[payload.length + 1] = crc & 0xff;
  const stuffed = cobsEncode(body);
  const out = new Uint8Array(stuffed.length + 1);
  out.set(stuffed, 0);
  out[stuffed.length] = 0x00;
  return out;
}

/**
 * Scan a bit stream for COBS‖0x00 frames; accept the first with a valid CRC-16.
 * Tries bit offsets 0..7 and every byte start before each delimiter so a
 * mid-stream lock (or junk prefix) can still recover the frame.
 * Returns the UTF-8 payload for any valid frame (HOLA or transport test).
 */
export function deframeFramedText(bits: number[]): string | null {
  // Smallest frame: COBS(1 payload + 2 CRC) + delimiter ≥ 5 bytes.
  if (bits.length < 5 * 8) return null;

  for (let bitOff = 0; bitOff < 8; bitOff += 1) {
    const bytes = bitsToBytes(bitOff === 0 ? bits : bits.slice(bitOff));
    for (let end = 0; end < bytes.length; end += 1) {
      if (bytes[end] !== 0) continue;
      // Any start before this delimiter may be the COBS body (skip junk prefix).
      for (let start = 0; start < end; start += 1) {
        if (end - start < 4) continue;
        const text = tryDecodeCobsFrame(bytes.subarray(start, end));
        if (text != null) return text;
      }
    }
  }
  return null;
}

/**
 * Scan bit stream for sync word, then deframe a HOLA payload.
 * Returns null if no valid HOLA frame found.
 */
export function deframeHolaBytes(bits: number[]): string | null {
  const text = deframeFramedText(bits);
  if (!text) return null;
  const hola = extractHolaFromDecodedText(text);
  if (hola) return hola;
  if (/^hola\//i.test(text.trim())) return text.trim();
  return null;
}

function goertzelPower(
  frame: Float32Array,
  sampleRate: number,
  targetHz: number
): number {
  const n = frame.length;
  if (n < 8) return 0;
  const nyquist = sampleRate / 2;
  if (targetHz <= 0 || targetHz >= nyquist - 50) return 0;
  const k = Math.round((n * targetHz) / sampleRate);
  if (k <= 0 || k >= n / 2) return 0;
  const w = (2 * Math.PI * k) / n;
  const cosine = Math.cos(w);
  const coeff = 2 * cosine;
  let q0 = 0;
  let q1 = 0;
  let q2 = 0;
  for (let i = 0; i < n; i += 1) {
    q0 = coeff * q1 - q2 + frame[i]!;
    q2 = q1;
    q1 = q0;
  }
  const real = q1 - q2 * cosine;
  const imag = q2 * Math.sin(w);
  return real * real + imag * imag;
}

/** Score a candidate base tone using fundamental (+ 2nd harmonic when in-band). */
function toneScore(
  frame: Float32Array,
  sampleRate: number,
  baseHz: number
): number {
  const fundamental = goertzelPower(frame, sampleRate, baseHz);
  const second = goertzelPower(frame, sampleRate, baseHz * 2);
  return fundamental + 0.35 * second;
}

function bandEnergy(frame: Float32Array, sampleRate: number): number {
  let sum = 0;
  for (let t = 0; t < FSK_TONES_HZ.length; t += 1) {
    sum += toneScore(frame, sampleRate, FSK_TONES_HZ[t]!);
  }
  return sum;
}

/**
 * PHY carrier sense — MFSK-band energy only (no SOF / framing).
 * Warmup or data tones light this in tens of ms; decode is a separate layer.
 *
 * Calibrated vs 20 ms frames @ 16 kHz: silence≈0, mic hiss≈0.1, our tones≈1400+.
 * Thresholds stay well below real carriers but above cafe/room noise in-band.
 */
const PHY_FRAME_MS = 20;
/** Reject quiet mic / light ambient as "busy". */
const PHY_MIN_ENERGY = 20;
/** Absolute "definitely our carrier" even if the whole buffer is loud. */
const PHY_LOUD_ENERGY = 200;
/** Recent window vs quieter floor in the same buffer. */
const PHY_BUSY_RATIO = 6;

export type MfskBandBusyScore = {
  busy: boolean;
  recent: number;
  noise: number;
  ratio: number;
};

/**
 * True when the MFSK tone band is loud relative to local noise — or
 * unmistakably loud in absolute terms (joined mid-transmission).
 */
export function scoreMfskBandBusy(
  pcm: Float32Array | Int16Array,
  sampleRate: number = FSK_SAMPLE_RATE
): MfskBandBusyScore {
  const samples = toFloat32(pcm);
  const frameLen = Math.max(64, Math.round((sampleRate * PHY_FRAME_MS) / 1000));
  const hop = Math.max(32, Math.floor(frameLen / 2));
  if (samples.length < frameLen * 3) {
    return { busy: false, recent: 0, noise: 0, ratio: 0 };
  }

  const energies: number[] = [];
  for (let start = 0; start + frameLen <= samples.length; start += hop) {
    energies.push(bandEnergy(samples.subarray(start, start + frameLen), sampleRate));
  }

  const sorted = [...energies].sort((a, b) => a - b);
  const noise = sorted[Math.floor(sorted.length * 0.2)] ?? 0;
  const recentCount = Math.min(4, energies.length);
  let recent = 0;
  for (let i = energies.length - recentCount; i < energies.length; i += 1) {
    recent = Math.max(recent, energies[i]!);
  }
  const ratio = noise > 1e-9 ? recent / noise : recent >= PHY_MIN_ENERGY ? Infinity : 0;
  const busy =
    recent >= PHY_LOUD_ENERGY ||
    (recent >= PHY_MIN_ENERGY && ratio >= PHY_BUSY_RATIO);
  return { busy, recent, noise, ratio };
}

/** PHY: channel busy in the MFSK band (energy only). */
export function isMfskBandBusy(
  pcm: Float32Array | Int16Array,
  sampleRate: number = FSK_SAMPLE_RATE
): boolean {
  return scoreMfskBandBusy(pcm, sampleRate).busy;
}

function toFloat32(pcm: Float32Array | Int16Array): Float32Array {
  if (pcm instanceof Float32Array) return pcm;
  const out = new Float32Array(pcm.length);
  for (let i = 0; i < pcm.length; i += 1) out[i] = pcm[i]! / 32768;
  return out;
}

/** Find first sample where MFSK band energy rises above noise (skip lead silence). */
function findToneOnset(
  samples: Float32Array,
  sampleRate: number
): number {
  const sps = samplesPerSymbol(sampleRate);
  const window = Math.max(16, Math.floor(sps * 0.75));
  const hop = Math.max(8, Math.floor(window / 2));
  const energies: number[] = [];
  for (let start = 0; start + window <= samples.length; start += hop) {
    const frame = samples.subarray(start, start + window);
    energies.push(bandEnergy(frame, sampleRate));
  }
  if (energies.length < 4) return 0;
  const sorted = [...energies].sort((a, b) => a - b);
  const noise = sorted[Math.floor(sorted.length * 0.15)] ?? 0;
  const peak = sorted[Math.floor(sorted.length * 0.9)] ?? 0;
  const threshold = noise + (peak - noise) * 0.25;
  for (let i = 0; i < energies.length; i += 1) {
    if (energies[i]! >= threshold) {
      return Math.max(0, i * hop - Math.floor(sps / 4));
    }
  }
  return 0;
}

function harmonicSample(
  phase: number,
  baseHz: number,
  sampleRate: number
): number {
  const nyquist = sampleRate / 2 - 200;
  let value = 0;
  let weightSum = 0;
  for (let p = 0; p < PARTIAL_WEIGHTS.length; p += 1) {
    const freq = baseHz * (p + 1);
    if (freq >= nyquist) break;
    const w = PARTIAL_WEIGHTS[p]!;
    value += Math.sin(phase * (p + 1)) * w;
    weightSum += w;
  }
  return weightSum > 0 ? value / weightSum : 0;
}

/**
 * Continuous harmonic carrier (no per-symbol envelope) for AGC warmup.
 * Returns PCM plus ending phase so SOF / framed payload can continue seamlessly.
 */
function synthesizeWarmup(options?: {
  sampleRate?: number;
}): { samples: Int16Array; phase: number } {
  const sampleRate = options?.sampleRate ?? FSK_SAMPLE_RATE;
  const total = warmupSampleCount(sampleRate);
  const samples = new Int16Array(total);
  const twoPiF = (2 * Math.PI * WARMUP_TONE_HZ) / sampleRate;
  const fade = Math.min(Math.floor(sampleRate * 0.01), Math.floor(total / 4));
  let phase = 0;
  for (let i = 0; i < total; i += 1) {
    let env = 1;
    if (i < fade) env = i / fade;
    const value = harmonicSample(phase, WARMUP_TONE_HZ, sampleRate) * 0.55 * env;
    samples[i] = Math.max(-32767, Math.min(32767, Math.round(value * 32767)));
    phase += twoPiF;
  }
  return { samples, phase: phase % (2 * Math.PI) };
}

/** Continuous-phase tone-index sequence (SOF/EOF/data). */
function synthesizeToneSymbols(
  toneIndices: number[],
  options?: { sampleRate?: number; startPhase?: number }
): { samples: Int16Array; phase: number } {
  const sampleRate = options?.sampleRate ?? FSK_SAMPLE_RATE;
  const sps = samplesPerSymbol(sampleRate);
  const total = toneIndices.length * sps;
  const samples = new Int16Array(total);
  let phase = options?.startPhase ?? 0;
  const envSamples = Math.min(12, Math.floor(sps / 5));

  for (let s = 0; s < toneIndices.length; s += 1) {
    const baseHz = FSK_TONES_HZ[toneIndices[s]! & 3]!;
    const twoPiF = (2 * Math.PI * baseHz) / sampleRate;
    const offset = s * sps;
    for (let i = 0; i < sps; i += 1) {
      let env = 1;
      if (i < envSamples) env = i / envSamples;
      else if (i >= sps - envSamples) env = Math.max(0, (sps - i) / envSamples);
      const value = harmonicSample(phase, baseHz, sampleRate) * 0.55 * env;
      samples[offset + i] = Math.max(
        -32767,
        Math.min(32767, Math.round(value * 32767))
      );
      phase += twoPiF;
    }
    phase = phase % (2 * Math.PI);
  }
  return { samples, phase };
}

function symbolCore(frame: Float32Array, sps: number): Float32Array {
  const pad = Math.floor(sps * 0.15);
  return pad * 2 < frame.length
    ? frame.subarray(pad, frame.length - pad)
    : frame;
}

function rankTones(
  core: Float32Array,
  sampleRate: number
): { bestIdx: number; bestPower: number; secondPower: number } {
  let bestIdx = 0;
  let bestPower = -Infinity;
  let secondPower = -Infinity;
  for (let t = 0; t < FSK_TONES_HZ.length; t += 1) {
    const power = toneScore(core, sampleRate, FSK_TONES_HZ[t]!);
    if (power > bestPower) {
      secondPower = bestPower;
      bestPower = power;
      bestIdx = t;
    } else if (power > secondPower) {
      secondPower = power;
    }
  }
  return { bestIdx, bestPower, secondPower };
}

function scoreMarkerAt(
  samples: Float32Array,
  sampleRate: number,
  start: number,
  pattern: number[]
): number {
  const sps = samplesPerSymbol(sampleRate);
  if (start < 0 || start + pattern.length * sps > samples.length) return -Infinity;
  let score = 0;
  let matches = 0;
  for (let s = 0; s < pattern.length; s += 1) {
    const frame = samples.subarray(start + s * sps, start + (s + 1) * sps);
    const core = symbolCore(frame, sps);
    const expectedIdx = pattern[s]! & 3;
    const { bestIdx, bestPower, secondPower } = rankTones(core, sampleRate);
    const expected =
      bestIdx === expectedIdx
        ? bestPower
        : toneScore(core, sampleRate, FSK_TONES_HZ[expectedIdx]!);
    const bestOther =
      bestIdx === expectedIdx ? secondPower : bestPower;
    const margin = expected - Math.max(0, bestOther);
    score += margin;
    if (margin > 0) matches += 1;
  }
  if (matches < Math.ceil(pattern.length * 0.7)) return -Infinity;
  return score;
}

function findMarkerOffset(
  pcm: Float32Array | Int16Array,
  sampleRate: number,
  pattern: number[],
  fromOffset = 0,
  toOffset?: number
): number | null {
  const samples = toFloat32(pcm);
  const sps = samplesPerSymbol(sampleRate);
  const need = pattern.length * sps;
  const end = Math.min(
    samples.length,
    toOffset != null ? Math.max(fromOffset, toOffset) : samples.length
  );
  if (end - fromOffset < need) return null;

  const hop = Math.max(1, Math.floor(sps / 4));
  let bestStart = -1;
  let bestScore = 0;
  // Reject weak noise matches (old 1e-6 bar caused false SOF/EOF mid-listen).
  const minScore = pattern.length * 5e-4;

  for (
    let start = Math.max(0, fromOffset);
    start + need <= end;
    start += hop
  ) {
    const score = scoreMarkerAt(samples, sampleRate, start, pattern);
    if (score > bestScore) {
      bestScore = score;
      bestStart = start;
    }
  }
  if (bestStart < 0 || bestScore <= minScore) return null;
  return bestStart;
}

/** Sample index where SOF chirp begins, or null if not found. */
export function findSofOffset(
  pcm: Float32Array | Int16Array,
  sampleRate: number = FSK_SAMPLE_RATE,
  fromOffset = 0,
  toOffset?: number
): number | null {
  return findMarkerOffset(
    pcm,
    sampleRate,
    markerTonePattern(SOF_TONE_PAIR, sampleRate),
    fromOffset,
    toOffset
  );
}

/** Sample index where EOF chirp begins, or null if not found. */
export function findEofOffset(
  pcm: Float32Array | Int16Array,
  sampleRate: number = FSK_SAMPLE_RATE,
  fromOffset = 0,
  toOffset?: number
): number | null {
  return findMarkerOffset(
    pcm,
    sampleRate,
    markerTonePattern(EOF_TONE_PAIR, sampleRate),
    fromOffset,
    toOffset
  );
}

/** Sample index of first payload symbol after a detected SOF start. */
export function payloadStartAfterSof(
  sofOffset: number,
  sampleRate: number = FSK_SAMPLE_RATE
): number {
  return sofOffset + markerSampleCount(sampleRate);
}

function demodulateAligned(
  samples: Float32Array,
  sampleRate: number,
  startOffset: number
): { bits: number[]; score: number } {
  const sps = samplesPerSymbol(sampleRate);
  const symbols: number[] = [];
  let score = 0;
  for (let start = startOffset; start + sps <= samples.length; start += sps) {
    const frame = samples.subarray(start, start + sps);
    const { bestIdx, bestPower, secondPower } = rankTones(
      symbolCore(frame, sps),
      sampleRate
    );
    symbols.push(bestIdx);
    score += bestPower - Math.max(0, secondPower);
  }
  return { bits: symbolsToBits(symbols), score };
}

/**
 * Synthetic HOLA used only for airtime / demod-window estimates (not on the wire).
 * Keep one shape so listen budgets and demod caps stay aligned.
 */
/** Budget for a long hard-auth HOLA (~Passport×2 + ms timestamp + base32 sig). */
export function estimatePlaceholderHola(holaCharEstimate = 280): string {
  const body = Math.max(32, Math.floor(holaCharEstimate) - 80);
  return (
    "HOLA/MUNDO/abcdefghijkl/2026-01-01T00:00:00.000Z/" +
    "A".repeat(Math.min(64, body)) +
    "/API.IDENTYCLAW.COM/SIG/" +
    "B".repeat(Math.max(8, body - 64))
  );
}

/** Budget for a short HEY/id/nonce air-challenge (~50 chars). */
export function estimatePlaceholderChallenge(charEstimate = 52): string {
  const n = Math.max(40, Math.floor(charEstimate));
  const nonceLen = Math.min(32, Math.max(8, n - 20));
  return (
    "HEY/abcdefghijkl/" +
    "A".repeat(nonceLen) +
    "/X"
  );
}

/**
 * Max samples to demod after payload start (typical long HOLA + EOF + slack).
 * Caps work when the mic keeps recording long after the airburst.
 */
export function maxDemodSamplesAfterPayload(
  sampleRate: number = FSK_SAMPLE_RATE
): number {
  const symbols = bitsToSymbols(
    bytesToBits(frameHolaBytes(estimatePlaceholderHola(280)))
  ).length;
  const sps = samplesPerSymbol(sampleRate);
  return (
    symbols * sps +
    markerSampleCount(sampleRate) +
    Math.round(sampleRate * 0.5)
  );
}

/**
 * Demodulate harmonic MFSK PCM to bits (4-tone Goertzel per symbol).
 * Prefer start after SOF; fall back to tone-onset hunt.
 * Cap the demod window so long post-air silence does not explode CPU —
 * keep a full one-symbol phase search (air path needs it; a tighter
 * window caused false "EOF without frame" misses on device).
 */
function demodulateFsk(
  pcm: Float32Array | Int16Array,
  sampleRate: number = FSK_SAMPLE_RATE,
  options?: { startSample?: number }
): number[] {
  const samples = toFloat32(pcm);
  const sps = samplesPerSymbol(sampleRate);
  if (samples.length < sps * 8) return [];

  let sliced: Float32Array;
  if (options?.startSample != null) {
    sliced = samples.subarray(Math.max(0, options.startSample));
  } else {
    const sof = findSofOffset(samples, sampleRate);
    if (sof != null) {
      sliced = samples.subarray(payloadStartAfterSof(sof, sampleRate));
    } else {
      sliced = samples.subarray(findToneOnset(samples, sampleRate));
    }
  }
  const cap = maxDemodSamplesAfterPayload(sampleRate);
  if (sliced.length > cap) {
    sliced = sliced.subarray(0, cap);
  }
  if (sliced.length < sps * 8) return [];

  const maxOffset = sps;
  const step = Math.max(1, Math.floor(sps / 10));
  let bestBits: number[] = [];
  let bestScore = -Infinity;

  for (let offset = 0; offset < maxOffset; offset += step) {
    const { bits, score } = demodulateAligned(sliced, sampleRate, offset);
    // Accept any valid framed payload so transport tests are not HOLA-only.
    if (deframeFramedText(bits)) {
      return bits;
    }
    if (score > bestScore) {
      bestScore = score;
      bestBits = bits;
    }
  }
  return bestBits;
}

export function estimateFskDurationMs(
  text: string,
  sampleRate: number = FSK_SAMPLE_RATE
): number {
  const symbols = bitsToSymbols(bytesToBits(frameHolaBytes(text))).length;
  const sps = samplesPerSymbol(sampleRate);
  const total =
    warmupSampleCount(sampleRate) +
    markerSampleCount(sampleRate) +
    symbols * sps +
    markerSampleCount(sampleRate);
  return Math.ceil((total * 1000) / sampleRate);
}

export type EncodedHolaPcm = {
  samples: Int16Array;
  sampleRate: number;
  durationMs: number;
  /** Sample offsets for tests / listen arming. */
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
): EncodedHolaPcm {
  const sampleRate = options?.sampleRate ?? FSK_SAMPLE_RATE;
  const warmup = synthesizeWarmup({ sampleRate });
  const sof = synthesizeToneSymbols(
    markerTonePattern(SOF_TONE_PAIR, sampleRate),
    {
      sampleRate,
      startPhase: warmup.phase,
    }
  );
  const payload = synthesizeToneSymbols(
    bitsToSymbols(bytesToBits(frameHolaBytes(text))),
    { sampleRate, startPhase: sof.phase }
  );
  const eof = synthesizeToneSymbols(
    markerTonePattern(EOF_TONE_PAIR, sampleRate),
    {
      sampleRate,
      startPhase: payload.phase,
    }
  );

  const sofStart = warmup.samples.length;
  const payloadStart = sofStart + sof.samples.length;
  const eofStart = payloadStart + payload.samples.length;
  const samples = new Int16Array(eofStart + eof.samples.length);
  samples.set(warmup.samples, 0);
  samples.set(sof.samples, sofStart);
  samples.set(payload.samples, payloadStart);
  samples.set(eof.samples, eofStart);

  return {
    samples,
    sampleRate,
    durationMs: Math.ceil((samples.length * 1000) / sampleRate),
    layout: {
      warmupSamples: warmup.samples.length,
      sofSamples: sof.samples.length,
      payloadSamples: payload.samples.length,
      eofSamples: eof.samples.length,
      sofStart,
      payloadStart,
      eofStart,
    },
  };
}

export type DecodePcmOptions = {
  /**
   * Absolute sample index where SOF begins. Skips SOF re-scan (critical when
   * the listen buffer keeps growing after the airburst).
   */
  sofOffset?: number;
};

function bitsFromPcm(
  pcm: Float32Array | Int16Array,
  sampleRate: number,
  options?: DecodePcmOptions
): number[] {
  const sof =
    options?.sofOffset != null
      ? options.sofOffset
      : findSofOffset(pcm, sampleRate);
  const startSample =
    sof != null ? payloadStartAfterSof(sof, sampleRate) : undefined;
  return demodulateFsk(pcm, sampleRate, { startSample });
}

export function decodePcmToFramedText(
  pcm: Float32Array | Int16Array,
  sampleRate: number = FSK_SAMPLE_RATE,
  options?: DecodePcmOptions
): { text: string | null } {
  return { text: deframeFramedText(bitsFromPcm(pcm, sampleRate, options)) };
}

export function decodePcmToHola(
  pcm: Float32Array | Int16Array,
  sampleRate: number = FSK_SAMPLE_RATE,
  options?: DecodePcmOptions
): { hola: string | null; text: string } {
  const hola = deframeHolaBytes(bitsFromPcm(pcm, sampleRate, options));
  return { hola, text: hola || "" };
}
