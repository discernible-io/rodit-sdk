"use strict";

const QRCode = require("qrcode");
const { PNG } = require("pngjs");

const DEFAULT_WIDTH = 360;
const DEFAULT_HEIGHT = 360;

/**
 * Scale a PNG buffer into a fixed-size RGBA Buffer (Node / LiveKit frames).
 */
function pngToRgba(pngBuffer, width, height) {
  const png = PNG.sync.read(pngBuffer);
  const out = Buffer.alloc(width * height * 4, 255);
  const sw = png.width;
  const sh = png.height;
  const scaleX = sw / width;
  const scaleY = sh / height;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const sx = Math.min(sw - 1, Math.floor(x * scaleX));
      const sy = Math.min(sh - 1, Math.floor(y * scaleY));
      const si = (sy * sw + sx) << 2;
      const di = (y * width + x) << 2;
      out[di] = png.data[si];
      out[di + 1] = png.data[si + 1];
      out[di + 2] = png.data[si + 2];
      out[di + 3] = png.data[si + 3];
    }
  }
  return out;
}

/**
 * Encode a QR payload string to a PNG Buffer.
 * @param {string} payload
 * @param {{ width?: number, margin?: number, errorCorrectionLevel?: string }} [options]
 * @returns {Promise<Buffer>}
 */
async function encodeQrPng(payload, options) {
  const opts = options || {};
  const width = opts.width || DEFAULT_WIDTH;
  return QRCode.toBuffer(String(payload || ""), {
    type: "png",
    width,
    margin: opts.margin != null ? opts.margin : 2,
    errorCorrectionLevel: opts.errorCorrectionLevel || "M",
  });
}

/**
 * Encode a QR payload to an RGBA Buffer suitable for LiveKit VideoFrame.
 * @param {string} payload
 * @param {{ width?: number, height?: number, margin?: number, errorCorrectionLevel?: string }} [options]
 * @returns {Promise<{ rgba: Buffer, width: number, height: number, png: Buffer }>}
 */
async function encodeQrRgba(payload, options) {
  const opts = options || {};
  const width = opts.width || DEFAULT_WIDTH;
  const height = opts.height || opts.width || DEFAULT_HEIGHT;
  const png = await encodeQrPng(payload, {
    width,
    margin: opts.margin,
    errorCorrectionLevel: opts.errorCorrectionLevel,
  });
  return {
    rgba: pngToRgba(png, width, height),
    width,
    height,
    png,
  };
}

module.exports = {
  DEFAULT_WIDTH,
  DEFAULT_HEIGHT,
  pngToRgba,
  encodeQrPng,
  encodeQrRgba,
};
