"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const {
  decodePcmToFramedText,
  decodePcmToHola,
  encodeHolaToPcm,
  estimateFskDurationMs,
  findEofOffset,
  findSofOffset,
  frameHolaBytes,
  deframeFramedText,
  deframeHolaBytes,
  FSK_BAUD,
  FSK_BITS_PER_SYMBOL,
  FSK_SAMPLE_RATE,
  FSK_TONES_HZ,
  isMfskBandBusy,
  maxDemodSamplesAfterPayload,
  scoreMfskBandBusy,
  sofConfirmSamples,
} = require("../index.js");

const FSK_TEST_CASES = [
  {
    id: "short",
    payload: "FSKTEST/SHORT/ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789",
  },
  {
    id: "punct",
    payload: "FSKTEST/PUNCT/2026-10-16T15:00:00.000Z/00FD:1C3C-9C77+8AC=",
  },
  {
    id: "mixed",
    payload: "FSKTEST/MiXeD/abCdEfGhIjKl/Hello.World_Test-String",
  },
  {
    id: "long-hola",
    payload:
      "HOLA/MUNDO/CDCJCFBKSFBD/2026-10-14T08:53:40.891Z/00FD1C3C9C7768AC389804FFBB5CEEB0/API.IDENTYCLAW.COM/IRISYDZZ7TEZZSH2RKWQBNW7OIMUFXINUXY2KTK54TXQOMMP3C6R56D4DVCMKWUWOWYM6PUEXVHZ4S72CIEJRICSYWRLFYDCCOC7SBI/W",
  },
];

const short =
  "HOLA/MUNDO/abcdefghijkl/2026-01-01T00:00:00.000Z/0123456789ABCDEF0123456789ABCDEF/API.IDENTYCLAW.COM/SIGTEST/A";

const long =
  "HOLA/MUNDO/CDCJCFBKSFBD/2026-10-14T08:53:40.891Z/00FD1C3C9C7768AC389804FFBB5CEEB0/API.IDENTYCLAW.COM/IRISYDZZ7TEZZSH2RKWQBNW7OIMUFXINUXY2KTK54TXQOMMP3C6R56D4DVCMKWUWOWYM6PUEXVHZ4S72CIEJRICSYWRLFYDCCOC7SBI/W";

function bitsFromBytes(bytes) {
  const bits = [];
  for (let i = 0; i < bytes.length; i += 1) {
    const b = bytes[i];
    for (let bit = 7; bit >= 0; bit -= 1) bits.push((b >> bit) & 1);
  }
  return bits;
}

describe("@rodit/hola-mfsk", () => {
  it("preserves PHY constants", () => {
    assert.deepEqual([...FSK_TONES_HZ], [1800, 2100, 2400, 2700]);
    assert.equal(FSK_BAUD, 100);
    assert.equal(FSK_BITS_PER_SYMBOL, 2);
  });

  it("frames and deframes HOLA without audio", () => {
    assert.equal(deframeHolaBytes(bitsFromBytes(frameHolaBytes(short))), short);
    assert.equal(deframeHolaBytes(bitsFromBytes(frameHolaBytes(long))), long);
  });

  it("COBS: payload may contain 0x00; wire body before delimiter must not", () => {
    const withNul = "pre\u0000post/HOLA-ish";
    const framed = frameHolaBytes(withNul);
    assert.equal(framed[framed.length - 1], 0x00);
    assert.ok(!framed.subarray(0, framed.length - 1).includes(0));
    assert.equal(deframeFramedText(bitsFromBytes(framed)), withNul);
  });

  it("recovers through garbage prefix + bit slip", () => {
    const framed = frameHolaBytes(short);
    const junk = new Uint8Array([0x11, 0x22, 0x00, 0x33, ...framed, 0x44]);
    assert.equal(deframeFramedText(bitsFromBytes(junk)), short);
    const bits = bitsFromBytes(framed);
    assert.equal(deframeFramedText([0, 1, 1, ...bits]), short);
  });

  it("CRC-16 rejects a flipped payload byte", () => {
    const framed = frameHolaBytes(short);
    framed[Math.floor(framed.length / 2)] ^= 0x01;
    assert.equal(deframeFramedText(bitsFromBytes(framed)), null);
  });

  it("clean PCM round-trip (warmup + SOF + payload + EOF)", () => {
    for (const sample of [short, long]) {
      const encoded = encodeHolaToPcm(sample);
      const float = Float32Array.from(encoded.samples, (v) => v / 32768);
      const decoded = decodePcmToHola(float, encoded.sampleRate);
      assert.equal(decoded.hola, sample);
      assert.equal(encoded.durationMs, estimateFskDurationMs(sample));

      const sof = findSofOffset(float, encoded.sampleRate);
      assert.ok(sof != null);
      assert.ok(
        Math.abs(sof - encoded.layout.sofStart) <= encoded.sampleRate / FSK_BAUD
      );

      const eof = findEofOffset(
        float,
        encoded.sampleRate,
        encoded.layout.payloadStart
      );
      assert.ok(eof != null);
      assert.ok(
        Math.abs(eof - encoded.layout.eofStart) <= encoded.sampleRate / FSK_BAUD
      );
    }
  });

  it("decodes 48 kHz synth", () => {
    const { samples, sampleRate, layout } = encodeHolaToPcm(long, {
      sampleRate: 48000,
    });
    const float = Float32Array.from(samples, (v) => v / 32768);
    assert.equal(decodePcmToHola(float, sampleRate).hola, long);
    assert.ok(findSofOffset(float, sampleRate) != null);
    assert.ok(findEofOffset(float, sampleRate, layout.payloadStart) != null);
  });

  it("keeps long HOLA under 12s at 100 baud", () => {
    assert.ok(FSK_BAUD >= 80);
    assert.ok(estimateFskDurationMs(long) < 12000);
  });

  it("known-SOF decode stays fast with long trailing silence", () => {
    const encoded = encodeHolaToPcm(long);
    const float = Float32Array.from(encoded.samples, (v) => v / 32768);
    const trailing = new Float32Array(encoded.sampleRate * 40);
    const padded = new Float32Array(float.length + trailing.length);
    padded.set(float, 0);
    padded.set(trailing, float.length);
    const t0 = Date.now();
    const decoded = decodePcmToHola(padded, encoded.sampleRate, {
      sofOffset: encoded.layout.sofStart,
    });
    const elapsed = Date.now() - t0;
    assert.equal(decoded.hola, long);
    assert.ok(elapsed < 1500, `got ${elapsed}ms`);
    assert.ok(maxDemodSamplesAfterPayload(encoded.sampleRate) < encoded.sampleRate * 15);
    assert.ok(
      sofConfirmSamples(encoded.sampleRate) >
        (encoded.sampleRate / FSK_BAUD) * 4
    );
  });

  it("PHY carrier sense: energy only — no SOF required", () => {
    const silence = new Float32Array(FSK_SAMPLE_RATE);
    assert.equal(isMfskBandBusy(silence, FSK_SAMPLE_RATE), false);

    const hiss = Float32Array.from(
      { length: FSK_SAMPLE_RATE },
      () => (Math.random() * 2 - 1) * 0.01
    );
    assert.equal(isMfskBandBusy(hiss, FSK_SAMPLE_RATE), false);

    const encoded = encodeHolaToPcm(short);
    const float = Float32Array.from(encoded.samples, (v) => v / 32768);
    const warmupOnly = float.subarray(0, encoded.layout.sofStart);
    assert.ok(warmupOnly.length > FSK_SAMPLE_RATE * 0.1);
    assert.equal(isMfskBandBusy(warmupOnly, encoded.sampleRate), true);

    const padded = new Float32Array(FSK_SAMPLE_RATE * 0.2 + warmupOnly.length);
    padded.set(warmupOnly, Math.floor(FSK_SAMPLE_RATE * 0.2));
    const score = scoreMfskBandBusy(padded, encoded.sampleRate);
    assert.equal(score.busy, true);
    assert.ok(score.ratio >= 6 || score.recent >= 200);
  });

  it("transport test cases round-trip (not HOLA-only)", () => {
    for (const testCase of FSK_TEST_CASES) {
      assert.equal(
        deframeFramedText(bitsFromBytes(frameHolaBytes(testCase.payload))),
        testCase.payload,
        testCase.id
      );
      const encoded = encodeHolaToPcm(testCase.payload);
      const float = Float32Array.from(encoded.samples, (v) => v / 32768);
      const decoded = decodePcmToFramedText(float, encoded.sampleRate);
      assert.equal(decoded.text, testCase.payload, testCase.id);
    }
  });
});
