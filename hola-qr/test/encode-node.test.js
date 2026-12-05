"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { PNG } = require("pngjs");
const { encodeQrPng, encodeQrRgba, pngToRgba } = require("../lib/encode-node.js");

describe("@rodit/hola-qr encode-node", () => {
  it("encodes PNG and RGBA frames", async () => {
    const png = await encodeQrPng("https://verify.identyclaw.com/?hola=HOLA/test", {
      width: 128,
    });
    assert.ok(Buffer.isBuffer(png));
    assert.ok(png.length > 100);
    const parsed = PNG.sync.read(png);
    assert.ok(parsed.width >= 64);

    const { rgba, width, height } = await encodeQrRgba("HEY/abcdefghijkl/AA/ A", {
      width: 64,
      height: 64,
    });
    assert.equal(width, 64);
    assert.equal(height, 64);
    assert.equal(rgba.length, 64 * 64 * 4);
    assert.equal(pngToRgba(png, 32, 32).length, 32 * 32 * 4);
  });
});
