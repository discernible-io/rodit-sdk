export const DEFAULT_WIDTH: 360;
export const DEFAULT_HEIGHT: 360;

export function pngToRgba(
  pngBuffer: Buffer,
  width: number,
  height: number
): Buffer;

export function encodeQrPng(
  payload: string,
  options?: {
    width?: number;
    margin?: number;
    errorCorrectionLevel?: string;
  }
): Promise<Buffer>;

export function encodeQrRgba(
  payload: string,
  options?: {
    width?: number;
    height?: number;
    margin?: number;
    errorCorrectionLevel?: string;
  }
): Promise<{ rgba: Buffer; width: number; height: number; png: Buffer }>;
