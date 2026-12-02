'use strict';
/**
 * Image helpers. `sharp` is an optional dependency: when it is available we make small cover
 * thumbnails and compute perceptual hashes (to compare a local cover against ComicVine covers);
 * without it we keep the original cover image and matching relies on text and dates only.
 */

let sharp = null;
try {
  sharp = require('sharp');
  sharp.cache(false);
} catch {
  sharp = null;
}

const available = () => Boolean(sharp);

/** Returns { buffer, ext } — a ~480px wide JPEG when sharp is present, otherwise the input. */
async function makeThumbnail(buffer, originalExt, width = 480) {
  if (!sharp) return { buffer, ext: originalExt };
  try {
    const out = await sharp(buffer, { failOn: 'none' })
      .resize({ width, withoutEnlargement: true })
      .jpeg({ quality: 82, mozjpeg: true })
      .toBuffer();
    return { buffer: out, ext: 'jpg' };
  } catch {
    return { buffer, ext: originalExt };
  }
}

/** 64-bit difference hash as a 16-char hex string, or null. */
async function dHash(buffer) {
  if (!sharp || !buffer) return null;
  try {
    const px = await sharp(buffer, { failOn: 'none' })
      .grayscale()
      .resize(9, 8, { fit: 'fill' })
      .raw()
      .toBuffer();
    let bits = 0n;
    for (let y = 0; y < 8; y++) {
      for (let x = 0; x < 8; x++) {
        bits = (bits << 1n) | (px[y * 9 + x] > px[y * 9 + x + 1] ? 1n : 0n);
      }
    }
    return bits.toString(16).padStart(16, '0');
  } catch {
    return null;
  }
}

function hammingDistance(a, b) {
  let x = BigInt('0x' + a) ^ BigInt('0x' + b);
  let n = 0;
  while (x) {
    n += Number(x & 1n);
    x >>= 1n;
  }
  return n;
}

/** Cover similarity in [0,1] (1 = identical), or null when it can't be computed. */
function coverSimilarity(hashA, hashB) {
  if (!hashA || !hashB) return null;
  const d = hammingDistance(hashA, hashB);
  // ≤6 bits differ: almost certainly the same art; ≥26: unrelated.
  return Math.max(0, Math.min(1, 1 - (d - 6) / 20));
}

async function imageSize(buffer) {
  if (!sharp) return null;
  try {
    const m = await sharp(buffer).metadata();
    return { width: m.width, height: m.height };
  } catch {
    return null;
  }
}

module.exports = { available, makeThumbnail, dHash, hammingDistance, coverSimilarity, imageSize };
