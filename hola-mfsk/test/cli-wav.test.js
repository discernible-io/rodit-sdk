"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const cli = path.join(__dirname, "..", "bin", "hola-mfsk.js");

const long =
  "HOLA/MUNDO/CDCJCFBKSFBD/2026-10-14T08:53:40.891Z/00FD1C3C9C7768AC389804FFBB5CEEB0/API.IDENTYCLAW.COM/IRISYDZZ7TEZZSH2RKWQBNW7OIMUFXINUXY2KTK54TXQOMMP3C6R56D4DVCMKWUWOWYM6PUEXVHZ4S72CIEJRICSYWRLFYDCCOC7SBI/W";

describe("hola-mfsk CLI WAV", () => {
  it("round-trips a HOLA line bit-exact", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hola-mfsk-"));
    const wav = path.join(dir, "proof.wav");
    try {
      const enc = spawnSync(process.execPath, [cli, "encode", long, wav], {
        encoding: "utf8",
      });
      assert.equal(enc.status, 0, enc.stderr);
      const meta = JSON.parse(enc.stdout);
      assert.equal(meta.sampleRate, 16000);
      assert.deepEqual(meta.tonesHz, [1800, 2100, 2400, 2700]);

      const dec = spawnSync(
        process.execPath,
        [cli, "decode", wav, "--hola"],
        { encoding: "utf8" }
      );
      assert.equal(dec.status, 0, dec.stderr);
      assert.equal(dec.stdout.trim(), long);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
