#!/usr/bin/env node
"use strict";

/**
 * CLI for IdentyClaw air HOLA via @rodit/hola-mfsk PHY.
 * Replaces hand-rolled MFSK-32 / minimodem-class scripts for audit T4.
 *
 *   hola-mfsk encode <text|-> <out.wav> [--rate 16000|48000]
 *   hola-mfsk decode <in.wav> [--hola]
 *
 * PHY: 4-tone 1800/2100/2400/2700 Hz @ 100 baud, COBS‖CRC-16, default 16 kHz mono s16le.
 */

const fs = require("node:fs");
const path = require("node:path");
const {
  encodeHolaToPcm,
  decodePcmToFramedText,
  decodePcmToHola,
  FSK_SAMPLE_RATE,
  FSK_TONES_HZ,
  FSK_BAUD,
} = require("../index.js");

function usage(exitCode = 1) {
  const msg = `Usage:
  hola-mfsk encode <text|-> <out.wav> [--rate ${FSK_SAMPLE_RATE}|48000]
  hola-mfsk decode <in.wav> [--hola]

PHY: tones ${[...FSK_TONES_HZ].join("/")} Hz, ${FSK_BAUD} baud, mono s16le WAV.
Do not use MFSK-32 / 11025 Hz / base32-symbol codecs — they are not this PHY.
`;
  process.stderr.write(msg);
  process.exit(exitCode);
}

function readTextArg(arg) {
  if (arg === "-") {
    return fs.readFileSync(0, "utf8").replace(/\r?\n$/, "");
  }
  return arg;
}

function writeWavS16le(filePath, samples, sampleRate) {
  const dataBytes = samples.length * 2;
  const buf = Buffer.alloc(44 + dataBytes);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write("WAVE", 8);
  buf.write("fmt ", 12);
  buf.writeUInt32LE(16, 16); // PCM chunk size
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(1, 22); // mono
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28); // byte rate
  buf.writeUInt16LE(2, 32); // block align
  buf.writeUInt16LE(16, 34); // bits
  buf.write("data", 36);
  buf.writeUInt32LE(dataBytes, 40);
  for (let i = 0; i < samples.length; i += 1) {
    buf.writeInt16LE(samples[i], 44 + i * 2);
  }
  fs.writeFileSync(filePath, buf);
}

function readWavS16le(filePath) {
  const buf = fs.readFileSync(filePath);
  if (buf.length < 44 || buf.toString("ascii", 0, 4) !== "RIFF") {
    throw new Error("not a RIFF WAV");
  }
  if (buf.toString("ascii", 8, 12) !== "WAVE") {
    throw new Error("not a WAVE file");
  }

  let offset = 12;
  let sampleRate = null;
  let channels = null;
  let bits = null;
  let dataOffset = null;
  let dataBytes = null;

  while (offset + 8 <= buf.length) {
    const id = buf.toString("ascii", offset, offset + 4);
    const size = buf.readUInt32LE(offset + 4);
    const body = offset + 8;
    if (id === "fmt ") {
      const format = buf.readUInt16LE(body);
      channels = buf.readUInt16LE(body + 2);
      sampleRate = buf.readUInt32LE(body + 4);
      bits = buf.readUInt16LE(body + 14);
      if (format !== 1) throw new Error("only PCM WAV supported");
    } else if (id === "data") {
      dataOffset = body;
      dataBytes = size;
      break;
    }
    offset = body + size + (size % 2);
  }

  if (sampleRate == null || dataOffset == null || bits == null || channels == null) {
    throw new Error("missing fmt/data chunk");
  }
  if (bits !== 16) throw new Error("only 16-bit PCM supported");
  if (channels !== 1) throw new Error("only mono WAV supported");

  const n = Math.floor(dataBytes / 2);
  const samples = new Int16Array(n);
  for (let i = 0; i < n; i += 1) {
    samples[i] = buf.readInt16LE(dataOffset + i * 2);
  }
  return { samples, sampleRate };
}

function parseRate(argv) {
  const i = argv.indexOf("--rate");
  if (i < 0) return FSK_SAMPLE_RATE;
  const v = Number(argv[i + 1]);
  if (![16000, 48000].includes(v)) {
    throw new Error("--rate must be 16000 or 48000");
  }
  return v;
}

function main(argv) {
  const cmd = argv[0];
  if (!cmd || cmd === "-h" || cmd === "--help") usage(cmd ? 0 : 1);

  if (cmd === "encode") {
    const textArg = argv[1];
    const outPath = argv[2];
    if (!textArg || !outPath) usage(1);
    const sampleRate = parseRate(argv);
    const text = readTextArg(textArg);
    if (!text) {
      process.stderr.write("empty payload\n");
      process.exit(1);
    }
    const { samples, durationMs } = encodeHolaToPcm(text, { sampleRate });
    writeWavS16le(path.resolve(outPath), samples, sampleRate);
    process.stdout.write(
      JSON.stringify({
        ok: true,
        path: path.resolve(outPath),
        sampleRate,
        durationMs,
        samples: samples.length,
        tonesHz: [...FSK_TONES_HZ],
        baud: FSK_BAUD,
      }) + "\n"
    );
    return;
  }

  if (cmd === "decode") {
    const inPath = argv[1];
    if (!inPath) usage(1);
    const holaOnly = argv.includes("--hola");
    const { samples, sampleRate } = readWavS16le(path.resolve(inPath));
    if (holaOnly) {
      const { hola } = decodePcmToHola(samples, sampleRate);
      if (!hola) {
        process.stderr.write("decode failed (no HOLA line)\n");
        process.exit(2);
      }
      process.stdout.write(hola + "\n");
      return;
    }
    const { text } = decodePcmToFramedText(samples, sampleRate);
    if (text == null) {
      process.stderr.write("decode failed (CRC/frame)\n");
      process.exit(2);
    }
    process.stdout.write(text + "\n");
    return;
  }

  usage(1);
}

try {
  main(process.argv.slice(2));
} catch (err) {
  process.stderr.write(String(err && err.message ? err.message : err) + "\n");
  process.exit(1);
}
