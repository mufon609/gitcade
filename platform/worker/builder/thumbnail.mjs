// The picture a publisher supplies for wherever their game is listed. One shape for every game, so a list of
// them lines up: 16:9, 1280×720 or larger. Used by capture-media.mjs, which fails the build when it is wrong.

export const THUMBNAIL = { width: 1280, height: 720, maxBytes: 2_000_000 };

/** Why a supplied thumbnail cannot be used, as a sentence for the publisher, or null when it can. */
export function thumbnailProblem({ width, height, bytes }) {
  const { width: w, height: h, maxBytes } = THUMBNAIL;
  if (bytes > maxBytes) return `is ${(bytes / 1e6).toFixed(1)} MB. Keep it under ${maxBytes / 1e6} MB.`;
  // A rounding difference is not another shape: 1366×768 is 16:9 for this purpose.
  if (Math.abs(width / height - w / h) > 0.01) return `is ${width}×${height}, not 16:9. Make it ${w}×${h}, or larger in the same shape.`;
  if (width < w) return `is ${width}×${height}. Make it at least ${w}×${h}.`;
  return null;
}
