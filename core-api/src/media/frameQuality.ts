import sharp from "sharp";

/**
 * Image measurements for one live frame (module 6.15).
 *
 * Measured on the server rather than trusted from the browser. Every frame is
 * shrunk to the same width first, because sharpness depends on image size.
 */

const ANALYSIS_WIDTH = 320;
const MAX_INPUT_PIXELS = 4096 * 4096;

export interface FrameMeasurements {
  /** Mean brightness, 0 (black) to 255 (white). */
  brightness: number;
  /** Standard deviation of brightness; near 0 means a flat or covered image. */
  contrast: number;
  /** Variance of the Laplacian; low means blurred. */
  sharpness: number;
}

/** Throws if the bytes are not a readable image. */
export async function measureFrame(frame: Buffer): Promise<FrameMeasurements> {
  const { data, info } = await sharp(frame, { limitInputPixels: MAX_INPUT_PIXELS })
    .resize({ width: ANALYSIS_WIDTH })
    .flatten()
    .toColourspace("b-w")
    .raw()
    .toBuffer({ resolveWithObject: true });

  const { width, height, channels } = info;
  const pixel = (x: number, y: number) => data[(y * width + x) * channels]!;

  let sum = 0;
  let sumSq = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const v = pixel(x, y);
      sum += v;
      sumSq += v * v;
    }
  }
  const n = width * height;
  const brightness = sum / n;
  const contrast = Math.sqrt(Math.max(0, sumSq / n - brightness * brightness));

  let lapSum = 0;
  let lapSumSq = 0;
  let lapCount = 0;
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const lap =
        pixel(x - 1, y) + pixel(x + 1, y) + pixel(x, y - 1) + pixel(x, y + 1) - 4 * pixel(x, y);
      lapSum += lap;
      lapSumSq += lap * lap;
      lapCount++;
    }
  }
  const lapMean = lapCount ? lapSum / lapCount : 0;
  const sharpness = lapCount ? lapSumSq / lapCount - lapMean * lapMean : 0;

  const round = (v: number) => Math.round(v * 10) / 10;
  return { brightness: round(brightness), contrast: round(contrast), sharpness: round(sharpness) };
}
