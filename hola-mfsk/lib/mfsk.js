var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// src/mfsk.ts
var mfsk_exports = {};
__export(mfsk_exports, {
  FSK_BAUD: () => FSK_BAUD,
  FSK_BITS_PER_SYMBOL: () => FSK_BITS_PER_SYMBOL,
  FSK_SAMPLE_RATE: () => FSK_SAMPLE_RATE,
  FSK_TONES_HZ: () => FSK_TONES_HZ,
  decodePcmToFramedText: () => decodePcmToFramedText,
  decodePcmToHola: () => decodePcmToHola,
  deframeFramedText: () => deframeFramedText,
  deframeHolaBytes: () => deframeHolaBytes,
  encodeHolaToPcm: () => encodeHolaToPcm,
  estimateFskDurationMs: () => estimateFskDurationMs,
  estimatePlaceholderChallenge: () => estimatePlaceholderChallenge,
  estimatePlaceholderHola: () => estimatePlaceholderHola,
  findEofOffset: () => findEofOffset,
  findSofOffset: () => findSofOffset,
  frameHolaBytes: () => frameHolaBytes,
  isMfskBandBusy: () => isMfskBandBusy,
  markerSampleCount: () => markerSampleCount,
  maxDemodSamplesAfterPayload: () => maxDemodSamplesAfterPayload,
  payloadStartAfterSof: () => payloadStartAfterSof,
  scoreMfskBandBusy: () => scoreMfskBandBusy,
  sofConfirmSamples: () => sofConfirmSamples
});
module.exports = __toCommonJS(mfsk_exports);

// src/hola-extract.ts
function extractHolaFromDecodedText(text) {
  const source = String(text || "");
  const match = source.match(
    /hola\/[a-z0-9.:\-+=]+(?:\/[a-z0-9.:\-+=]+){5,}/i
  );
  return match ? match[0] : null;
}

// src/mfsk.ts
var FSK_SAMPLE_RATE = 16e3;
var FSK_TONES_HZ = [1800, 2100, 2400, 2700];
var FSK_BAUD = 100;
var FSK_BITS_PER_SYMBOL = 2;
var WARMUP_MS = 350;
var WARMUP_TONE_HZ = FSK_TONES_HZ[0];
var MARKER_MS = 120;
var SOF_TONE_PAIR = [0, 3];
var EOF_TONE_PAIR = [1, 2];
var PARTIAL_WEIGHTS = [1, 0.5, 0.25];
var MAX_PAYLOAD_BYTES = 65535;
function warmupSampleCount(sampleRate = FSK_SAMPLE_RATE) {
  const sps = samplesPerSymbol(sampleRate);
  return Math.max(sps, Math.round(WARMUP_MS / 1e3 * sampleRate / sps) * sps);
}
function markerSymbolCount(sampleRate = FSK_SAMPLE_RATE) {
  const sps = samplesPerSymbol(sampleRate);
  return Math.max(4, Math.round(MARKER_MS / 1e3 * sampleRate / sps));
}
function markerSampleCount(sampleRate = FSK_SAMPLE_RATE) {
  return markerSymbolCount(sampleRate) * samplesPerSymbol(sampleRate);
}
function sofConfirmSamples(sampleRate = FSK_SAMPLE_RATE) {
  return markerSampleCount(sampleRate) + Math.round(sampleRate * 0.75);
}
function markerTonePattern(pair, sampleRate) {
  const n = markerSymbolCount(sampleRate);
  const out = [];
  for (let i = 0; i < n; i += 1) out.push(pair[i % 2]);
  return out;
}
function samplesPerSymbol(sampleRate = FSK_SAMPLE_RATE) {
  return Math.max(1, Math.round(sampleRate / FSK_BAUD));
}
function crc16Ccitt(bytes) {
  let crc = 65535;
  for (let i = 0; i < bytes.length; i += 1) {
    crc ^= (bytes[i] & 255) << 8;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc & 32768) !== 0 ? (crc << 1 ^ 4129) & 65535 : crc << 1 & 65535;
    }
  }
  return crc & 65535;
}
function cobsEncode(src) {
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
      out[write] = src[i];
      write += 1;
      code += 1;
      if (code === 255) {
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
function cobsDecode(src) {
  if (src.length === 0) return null;
  for (let i = 0; i < src.length; i += 1) {
    if (src[i] === 0) return null;
  }
  const out = new Uint8Array(src.length);
  let write = 0;
  let read = 0;
  while (read < src.length) {
    const code = src[read];
    read += 1;
    if (code === 0 || read + (code - 1) > src.length) return null;
    for (let i = 1; i < code; i += 1) {
      out[write] = src[read];
      write += 1;
      read += 1;
    }
    if (code !== 255 && read < src.length) {
      out[write] = 0;
      write += 1;
    }
  }
  return out.subarray(0, write);
}
function tryDecodeCobsFrame(cobsBody) {
  const decoded = cobsDecode(cobsBody);
  if (!decoded || decoded.length < 3) return null;
  const payload = decoded.subarray(0, decoded.length - 2);
  const expect = (decoded[decoded.length - 2] & 255) << 8 | decoded[decoded.length - 1] & 255;
  if (crc16Ccitt(payload) !== expect) return null;
  return new TextDecoder("utf-8").decode(payload);
}
function bytesToBits(bytes) {
  const bits = [];
  for (let i = 0; i < bytes.length; i += 1) {
    const b = bytes[i];
    for (let bit = 7; bit >= 0; bit -= 1) {
      bits.push(b >> bit & 1);
    }
  }
  return bits;
}
function bitsToBytes(bits) {
  const n = Math.floor(bits.length / 8);
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) {
    let b = 0;
    for (let bit = 0; bit < 8; bit += 1) {
      b = b << 1 | bits[i * 8 + bit] & 1;
    }
    out[i] = b;
  }
  return out;
}
function bitsToSymbols(bits) {
  const symbols = [];
  for (let i = 0; i < bits.length; i += FSK_BITS_PER_SYMBOL) {
    const hi = bits[i] & 1;
    const lo = i + 1 < bits.length ? bits[i + 1] & 1 : 0;
    symbols.push(hi << 1 | lo);
  }
  return symbols;
}
function symbolsToBits(symbols) {
  const bits = [];
  for (let i = 0; i < symbols.length; i += 1) {
    const s = symbols[i] & 3;
    bits.push(s >> 1 & 1);
    bits.push(s & 1);
  }
  return bits;
}
function frameHolaBytes(text) {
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
  body[payload.length] = crc >> 8 & 255;
  body[payload.length + 1] = crc & 255;
  const stuffed = cobsEncode(body);
  const out = new Uint8Array(stuffed.length + 1);
  out.set(stuffed, 0);
  out[stuffed.length] = 0;
  return out;
}
function deframeFramedText(bits) {
  if (bits.length < 5 * 8) return null;
  for (let bitOff = 0; bitOff < 8; bitOff += 1) {
    const bytes = bitsToBytes(bitOff === 0 ? bits : bits.slice(bitOff));
    for (let end = 0; end < bytes.length; end += 1) {
      if (bytes[end] !== 0) continue;
      for (let start = 0; start < end; start += 1) {
        if (end - start < 4) continue;
        const text = tryDecodeCobsFrame(bytes.subarray(start, end));
        if (text != null) return text;
      }
    }
  }
  return null;
}
function deframeHolaBytes(bits) {
  const text = deframeFramedText(bits);
  if (!text) return null;
  const hola = extractHolaFromDecodedText(text);
  if (hola) return hola;
  if (/^hola\//i.test(text.trim())) return text.trim();
  return null;
}
function goertzelPower(frame, sampleRate, targetHz) {
  const n = frame.length;
  if (n < 8) return 0;
  const nyquist = sampleRate / 2;
  if (targetHz <= 0 || targetHz >= nyquist - 50) return 0;
  const k = Math.round(n * targetHz / sampleRate);
  if (k <= 0 || k >= n / 2) return 0;
  const w = 2 * Math.PI * k / n;
  const cosine = Math.cos(w);
  const coeff = 2 * cosine;
  let q0 = 0;
  let q1 = 0;
  let q2 = 0;
  for (let i = 0; i < n; i += 1) {
    q0 = coeff * q1 - q2 + frame[i];
    q2 = q1;
    q1 = q0;
  }
  const real = q1 - q2 * cosine;
  const imag = q2 * Math.sin(w);
  return real * real + imag * imag;
}
function toneScore(frame, sampleRate, baseHz) {
  const fundamental = goertzelPower(frame, sampleRate, baseHz);
  const second = goertzelPower(frame, sampleRate, baseHz * 2);
  return fundamental + 0.35 * second;
}
function bandEnergy(frame, sampleRate) {
  let sum = 0;
  for (let t = 0; t < FSK_TONES_HZ.length; t += 1) {
    sum += toneScore(frame, sampleRate, FSK_TONES_HZ[t]);
  }
  return sum;
}
var PHY_FRAME_MS = 20;
var PHY_MIN_ENERGY = 20;
var PHY_LOUD_ENERGY = 200;
var PHY_BUSY_RATIO = 6;
function scoreMfskBandBusy(pcm, sampleRate = FSK_SAMPLE_RATE) {
  const samples = toFloat32(pcm);
  const frameLen = Math.max(64, Math.round(sampleRate * PHY_FRAME_MS / 1e3));
  const hop = Math.max(32, Math.floor(frameLen / 2));
  if (samples.length < frameLen * 3) {
    return { busy: false, recent: 0, noise: 0, ratio: 0 };
  }
  const energies = [];
  for (let start = 0; start + frameLen <= samples.length; start += hop) {
    energies.push(bandEnergy(samples.subarray(start, start + frameLen), sampleRate));
  }
  const sorted = [...energies].sort((a, b) => a - b);
  const noise = sorted[Math.floor(sorted.length * 0.2)] ?? 0;
  const recentCount = Math.min(4, energies.length);
  let recent = 0;
  for (let i = energies.length - recentCount; i < energies.length; i += 1) {
    recent = Math.max(recent, energies[i]);
  }
  const ratio = noise > 1e-9 ? recent / noise : recent >= PHY_MIN_ENERGY ? Infinity : 0;
  const busy = recent >= PHY_LOUD_ENERGY || recent >= PHY_MIN_ENERGY && ratio >= PHY_BUSY_RATIO;
  return { busy, recent, noise, ratio };
}
function isMfskBandBusy(pcm, sampleRate = FSK_SAMPLE_RATE) {
  return scoreMfskBandBusy(pcm, sampleRate).busy;
}
function toFloat32(pcm) {
  if (pcm instanceof Float32Array) return pcm;
  const out = new Float32Array(pcm.length);
  for (let i = 0; i < pcm.length; i += 1) out[i] = pcm[i] / 32768;
  return out;
}
function findToneOnset(samples, sampleRate) {
  const sps = samplesPerSymbol(sampleRate);
  const window = Math.max(16, Math.floor(sps * 0.75));
  const hop = Math.max(8, Math.floor(window / 2));
  const energies = [];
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
    if (energies[i] >= threshold) {
      return Math.max(0, i * hop - Math.floor(sps / 4));
    }
  }
  return 0;
}
function harmonicSample(phase, baseHz, sampleRate) {
  const nyquist = sampleRate / 2 - 200;
  let value = 0;
  let weightSum = 0;
  for (let p = 0; p < PARTIAL_WEIGHTS.length; p += 1) {
    const freq = baseHz * (p + 1);
    if (freq >= nyquist) break;
    const w = PARTIAL_WEIGHTS[p];
    value += Math.sin(phase * (p + 1)) * w;
    weightSum += w;
  }
  return weightSum > 0 ? value / weightSum : 0;
}
function synthesizeWarmup(options) {
  const sampleRate = options?.sampleRate ?? FSK_SAMPLE_RATE;
  const total = warmupSampleCount(sampleRate);
  const samples = new Int16Array(total);
  const twoPiF = 2 * Math.PI * WARMUP_TONE_HZ / sampleRate;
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
function synthesizeToneSymbols(toneIndices, options) {
  const sampleRate = options?.sampleRate ?? FSK_SAMPLE_RATE;
  const sps = samplesPerSymbol(sampleRate);
  const total = toneIndices.length * sps;
  const samples = new Int16Array(total);
  let phase = options?.startPhase ?? 0;
  const envSamples = Math.min(12, Math.floor(sps / 5));
  for (let s = 0; s < toneIndices.length; s += 1) {
    const baseHz = FSK_TONES_HZ[toneIndices[s] & 3];
    const twoPiF = 2 * Math.PI * baseHz / sampleRate;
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
function symbolCore(frame, sps) {
  const pad = Math.floor(sps * 0.15);
  return pad * 2 < frame.length ? frame.subarray(pad, frame.length - pad) : frame;
}
function rankTones(core, sampleRate) {
  let bestIdx = 0;
  let bestPower = -Infinity;
  let secondPower = -Infinity;
  for (let t = 0; t < FSK_TONES_HZ.length; t += 1) {
    const power = toneScore(core, sampleRate, FSK_TONES_HZ[t]);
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
function scoreMarkerAt(samples, sampleRate, start, pattern) {
  const sps = samplesPerSymbol(sampleRate);
  if (start < 0 || start + pattern.length * sps > samples.length) return -Infinity;
  let score = 0;
  let matches = 0;
  for (let s = 0; s < pattern.length; s += 1) {
    const frame = samples.subarray(start + s * sps, start + (s + 1) * sps);
    const core = symbolCore(frame, sps);
    const expectedIdx = pattern[s] & 3;
    const { bestIdx, bestPower, secondPower } = rankTones(core, sampleRate);
    const expected = bestIdx === expectedIdx ? bestPower : toneScore(core, sampleRate, FSK_TONES_HZ[expectedIdx]);
    const bestOther = bestIdx === expectedIdx ? secondPower : bestPower;
    const margin = expected - Math.max(0, bestOther);
    score += margin;
    if (margin > 0) matches += 1;
  }
  if (matches < Math.ceil(pattern.length * 0.7)) return -Infinity;
  return score;
}
function findMarkerOffset(pcm, sampleRate, pattern, fromOffset = 0, toOffset) {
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
  const minScore = pattern.length * 5e-4;
  for (let start = Math.max(0, fromOffset); start + need <= end; start += hop) {
    const score = scoreMarkerAt(samples, sampleRate, start, pattern);
    if (score > bestScore) {
      bestScore = score;
      bestStart = start;
    }
  }
  if (bestStart < 0 || bestScore <= minScore) return null;
  return bestStart;
}
function findSofOffset(pcm, sampleRate = FSK_SAMPLE_RATE, fromOffset = 0, toOffset) {
  return findMarkerOffset(
    pcm,
    sampleRate,
    markerTonePattern(SOF_TONE_PAIR, sampleRate),
    fromOffset,
    toOffset
  );
}
function findEofOffset(pcm, sampleRate = FSK_SAMPLE_RATE, fromOffset = 0, toOffset) {
  return findMarkerOffset(
    pcm,
    sampleRate,
    markerTonePattern(EOF_TONE_PAIR, sampleRate),
    fromOffset,
    toOffset
  );
}
function payloadStartAfterSof(sofOffset, sampleRate = FSK_SAMPLE_RATE) {
  return sofOffset + markerSampleCount(sampleRate);
}
function demodulateAligned(samples, sampleRate, startOffset) {
  const sps = samplesPerSymbol(sampleRate);
  const symbols = [];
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
function estimatePlaceholderHola(holaCharEstimate = 280) {
  const body = Math.max(32, Math.floor(holaCharEstimate) - 80);
  return "HOLA/MUNDO/abcdefghijkl/2026-01-01T00:00:00.000Z/" + "A".repeat(Math.min(64, body)) + "/API.IDENTYCLAW.COM/SIG/" + "B".repeat(Math.max(8, body - 64));
}
function estimatePlaceholderChallenge(charEstimate = 52) {
  const n = Math.max(40, Math.floor(charEstimate));
  const nonceLen = Math.min(32, Math.max(8, n - 20));
  return "HEY/abcdefghijkl/" + "A".repeat(nonceLen) + "/X";
}
function maxDemodSamplesAfterPayload(sampleRate = FSK_SAMPLE_RATE) {
  const symbols = bitsToSymbols(
    bytesToBits(frameHolaBytes(estimatePlaceholderHola(280)))
  ).length;
  const sps = samplesPerSymbol(sampleRate);
  return symbols * sps + markerSampleCount(sampleRate) + Math.round(sampleRate * 0.5);
}
function demodulateFsk(pcm, sampleRate = FSK_SAMPLE_RATE, options) {
  const samples = toFloat32(pcm);
  const sps = samplesPerSymbol(sampleRate);
  if (samples.length < sps * 8) return [];
  let sliced;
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
  let bestBits = [];
  let bestScore = -Infinity;
  for (let offset = 0; offset < maxOffset; offset += step) {
    const { bits, score } = demodulateAligned(sliced, sampleRate, offset);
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
function estimateFskDurationMs(text, sampleRate = FSK_SAMPLE_RATE) {
  const symbols = bitsToSymbols(bytesToBits(frameHolaBytes(text))).length;
  const sps = samplesPerSymbol(sampleRate);
  const total = warmupSampleCount(sampleRate) + markerSampleCount(sampleRate) + symbols * sps + markerSampleCount(sampleRate);
  return Math.ceil(total * 1e3 / sampleRate);
}
function encodeHolaToPcm(text, options) {
  const sampleRate = options?.sampleRate ?? FSK_SAMPLE_RATE;
  const warmup = synthesizeWarmup({ sampleRate });
  const sof = synthesizeToneSymbols(
    markerTonePattern(SOF_TONE_PAIR, sampleRate),
    {
      sampleRate,
      startPhase: warmup.phase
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
      startPhase: payload.phase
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
    durationMs: Math.ceil(samples.length * 1e3 / sampleRate),
    layout: {
      warmupSamples: warmup.samples.length,
      sofSamples: sof.samples.length,
      payloadSamples: payload.samples.length,
      eofSamples: eof.samples.length,
      sofStart,
      payloadStart,
      eofStart
    }
  };
}
function bitsFromPcm(pcm, sampleRate, options) {
  const sof = options?.sofOffset != null ? options.sofOffset : findSofOffset(pcm, sampleRate);
  const startSample = sof != null ? payloadStartAfterSof(sof, sampleRate) : void 0;
  return demodulateFsk(pcm, sampleRate, { startSample });
}
function decodePcmToFramedText(pcm, sampleRate = FSK_SAMPLE_RATE, options) {
  return { text: deframeFramedText(bitsFromPcm(pcm, sampleRate, options)) };
}
function decodePcmToHola(pcm, sampleRate = FSK_SAMPLE_RATE, options) {
  const hola = deframeHolaBytes(bitsFromPcm(pcm, sampleRate, options));
  return { hola, text: hola || "" };
}
