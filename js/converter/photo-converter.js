/**
 * Client-Side Portrait-Preserving Photo -> Clean Jewel Mosaic Converter (Lumiya v1.1)
 * - Grid presets: 20x20, 28x28, 36x36 | Colors: 8, 10, 12
 * - Supports interactive finger pan (cropX, cropY) + zoom framing
 * - Removes destructive 3x3 majority filter so eyes, brows, and facial contours remain recognizable
 * - Edge-aware contrast enhancement & perceptual OKLab k-means++ quantization
 */

function srgbToLinear(c) {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

function linearToSrgb(v) {
  const clamped = Math.max(0, Math.min(1, v));
  const s = clamped <= 0.0031308 ? 12.92 * clamped : 1.055 * Math.pow(clamped, 1 / 2.4) - 0.055;
  return Math.round(s * 255);
}

function rgbToOklab(r, g, b) {
  const lr = srgbToLinear(r);
  const lg = srgbToLinear(g);
  const lb = srgbToLinear(b);

  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);

  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s
  ];
}

function oklabToHex(L, a, b) {
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.291485548 * b;

  const l = l_ * l_ * l_;
  const m = m_ * m_ * m_;
  const s = s_ * s_ * s_;

  const r = linearToSrgb(+4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s);
  const g = linearToSrgb(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s);
  const bl = linearToSrgb(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s);

  return '#' + [r, g, bl].map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase();
}

function labDistSq(a, b) {
  const d0 = a[0] - b[0];
  const d1 = a[1] - b[1];
  const d2 = a[2] - b[2];
  return d0 * d0 + d1 * d1 + d2 * d2;
}

function clamp255(v) {
  return v < 0 ? 0 : v > 255 ? 255 : Math.round(v);
}

/**
 * Computes source crop rectangle from user pan/zoom state.
 * cropX, cropY in [-1, 1] represent pan shift relative to available slack;
 * zoom >= 1 zooms into the center/panned frame.
 */
export function computeCropRect(srcW, srcH, zoom = 1, panX = 0, panY = 0) {
  const safeZoom = Math.max(1, Math.min(3.5, zoom));
  const baseSide = Math.min(srcW, srcH);
  const cropSide = baseSide / safeZoom;

  const maxOffsetX = Math.max(0, (srcW - cropSide) / 2);
  const maxOffsetY = Math.max(0, (srcH - cropSide) / 2);

  const cx = srcW / 2 - panX * maxOffsetX;
  const cy = srcH / 2 - panY * maxOffsetY;

  const sx = Math.max(0, Math.min(srcW - cropSide, cx - cropSide / 2));
  const sy = Math.max(0, Math.min(srcH - cropSide, cy - cropSide / 2));

  return { sx, sy, side: cropSide };
}

/**
 * Converts an HTMLImageElement into a recognizable, edge-preserving jewel mosaic level.
 */
export function convertPhotoToLevel(
  img,
  { gridSize = 28, colorCount = 10, zoom = 1, panX = 0, panY = 0, title = 'Моя мозаика' } = {}
) {
  const srcW = img.naturalWidth || img.width;
  const srcH = img.naturalHeight || img.height;
  const { sx, sy, side } = computeCropRect(srcW, srcH, zoom, panX, panY);

  // Sample at 2x grid resolution for crisp feature preservation without over-blurring
  const sampleDim = gridSize * 2;
  const tmpCanvas = document.createElement('canvas');
  tmpCanvas.width = sampleDim;
  tmpCanvas.height = sampleDim;
  const ctx = tmpCanvas.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, sx, sy, side, side, 0, 0, sampleDim, sampleDim);
  const raw = ctx.getImageData(0, 0, sampleDim, sampleDim).data;

  // Step 1: Edge-preserving 2x2 cell resampling with gentle contrast & saturation boost
  const cellRgb = [];
  for (let gr = 0; gr < gridSize; gr++) {
    for (let gc = 0; gc < gridSize; gc++) {
      let sumR = 0;
      let sumG = 0;
      let sumB = 0;
      let minLum = 255;
      let maxLum = 0;
      let darkPx = [0, 0, 0];

      for (let dr = 0; dr < 2; dr++) {
        for (let dc = 0; dc < 2; dc++) {
          const py = gr * 2 + dr;
          const px = gc * 2 + dc;
          const off = (py * sampleDim + px) * 4;
          const r = raw[off];
          const g = raw[off + 1];
          const b = raw[off + 2];
          sumR += r;
          sumG += g;
          sumB += b;
          const lum = 0.299 * r + 0.587 * g + 0.114 * b;
          if (lum < minLum) {
            minLum = lum;
            darkPx = [r, g, b];
          }
          if (lum > maxLum) maxLum = lum;
        }
      }

      let r = sumR * 0.25;
      let g = sumG * 0.25;
      let b = sumB * 0.25;

      // Preserve sharp dark contours (eyes, lashes, hairlines) when a 2x2 cell straddles a strong edge
      if (maxLum - minLum > 62 && minLum < 95) {
        r = r * 0.45 + darkPx[0] * 0.55;
        g = g * 0.45 + darkPx[1] * 0.55;
        b = b * 0.45 + darkPx[2] * 0.55;
      }

      // Gentle contrast & vibrance lift so skin/hair/eyes don't wash into monochrome
      const avg = (r + g + b) / 3;
      const satBoost = 1.14;
      r = avg + (r - avg) * satBoost;
      g = avg + (g - avg) * satBoost;
      b = avg + (b - avg) * satBoost;

      const contrast = 1.1;
      r = clamp255((r - 128) * contrast + 128);
      g = clamp255((g - 128) * contrast + 128);
      b = clamp255((b - 128) * contrast + 128);

      cellRgb.push([r, g, b]);
    }
  }

  tmpCanvas.width = 0;
  tmpCanvas.height = 0;

  // Mild 3x3 unsharp mask on luminance to keep facial features crisp
  const cellLabs = [];
  for (let r = 0; r < gridSize; r++) {
    for (let c = 0; c < gridSize; c++) {
      const idx = r * gridSize + c;
      const cur = cellRgb[idx];
      let nR = 0;
      let nG = 0;
      let nB = 0;
      let nCnt = 0;
      for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
          const nr = r + dr;
          const nc = c + dc;
          if (nr < 0 || nr >= gridSize || nc < 0 || nc >= gridSize) continue;
          const nb = cellRgb[nr * gridSize + nc];
          nR += nb[0];
          nG += nb[1];
          nB += nb[2];
          nCnt++;
        }
      }
      const amt = 0.22;
      const sr = clamp255(cur[0] + (cur[0] - nR / nCnt) * amt);
      const sg = clamp255(cur[1] + (cur[1] - nG / nCnt) * amt);
      const sb = clamp255(cur[2] + (cur[2] - nB / nCnt) * amt);
      cellLabs.push(rgbToOklab(sr, sg, sb));
    }
  }

  // Step 2: Deterministic k-means++ in perceptual OKLab (8..12 colors)
  const K = Math.max(6, Math.min(12, colorCount));
  const N = cellLabs.length;
  // Seed first centroid with darkest high-signal pixel (preserves eyes/outlines)
  let darkestIdx = 0;
  let minL = 2;
  for (let i = 0; i < N; i++) {
    if (cellLabs[i][0] < minL) {
      minL = cellLabs[i][0];
      darkestIdx = i;
    }
  }
  const centroids = [cellLabs[darkestIdx].slice()];

  while (centroids.length < K) {
    let farthestIdx = 0;
    let maxDist = -1;
    for (let i = 0; i < N; i++) {
      let minD = Infinity;
      for (let c = 0; c < centroids.length; c++) {
        const d = labDistSq(cellLabs[i], centroids[c]);
        if (d < minD) minD = d;
      }
      if (minD > maxDist) {
        maxDist = minD;
        farthestIdx = i;
      }
    }
    centroids.push(cellLabs[farthestIdx].slice());
  }

  const assign = new Int32Array(N);
  for (let iter = 0; iter < 16; iter++) {
    const sums = Array.from({ length: K }, () => [0, 0, 0, 0]);
    for (let i = 0; i < N; i++) {
      let best = 0;
      let bestD = Infinity;
      for (let c = 0; c < K; c++) {
        const d = labDistSq(cellLabs[i], centroids[c]);
        if (d < bestD) {
          bestD = d;
          best = c;
        }
      }
      assign[i] = best;
      sums[best][0] += cellLabs[i][0];
      sums[best][1] += cellLabs[i][1];
      sums[best][2] += cellLabs[i][2];
      sums[best][3]++;
    }
    for (let c = 0; c < K; c++) {
      if (sums[c][3] > 0) {
        centroids[c][0] = sums[c][0] / sums[c][3];
        centroids[c][1] = sums[c][1] / sums[c][3];
        centroids[c][2] = sums[c][2] / sums[c][3];
      }
    }
  }

  // Step 3: Gentle merge only for nearly-identical centroids (deltaE < 0.062)
  const minDistSq = 0.062 * 0.062;
  for (let a = 0; a < K; a++) {
    for (let b = a + 1; b < K; b++) {
      if (labDistSq(centroids[a], centroids[b]) < minDistSq) {
        for (let i = 0; i < N; i++) {
          if (assign[i] === b) assign[i] = a;
        }
      }
    }
  }

  // Build 2D grid — NO destructive 3x3 majority blur!
  const grid = Array.from({ length: gridSize }, (_, r) =>
    Array.from({ length: gridSize }, (_, c) => assign[r * gridSize + c])
  );

  // Step 4: Contrast-aware single-pixel noise cleanup ONLY (preserves high-contrast eyes/pupils)
  const dirs = [
    [-1, 0],
    [1, 0],
    [0, -1],
    [0, 1]
  ];
  for (let r = 1; r < gridSize - 1; r++) {
    for (let c = 1; c < gridSize - 1; c++) {
      const col = grid[r][c];
      let sameNeighbor = false;
      const nCounts = new Map();
      for (const [dr, dc] of dirs) {
        const nc = grid[r + dr][c + dc];
        if (nc === col) {
          sameNeighbor = true;
          break;
        }
        nCounts.set(nc, (nCounts.get(nc) || 0) + 1);
      }
      if (sameNeighbor) continue;
      // Only remove an isolated 1px speckle if it's low-contrast against its dominant neighbor
      let domCol = col;
      let domCnt = 0;
      for (const [k, cnt] of nCounts.entries()) {
        if (cnt > domCnt) {
          domCnt = cnt;
          domCol = k;
        }
      }
      if (domCnt >= 3 && labDistSq(centroids[col], centroids[domCol]) < 0.14 * 0.14) {
        grid[r][c] = domCol;
      }
    }
  }

  // Compact used palette indices cleanly
  const usedMap = new Map();
  const palette = [];
  for (let r = 0; r < gridSize; r++) {
    for (let c = 0; c < gridSize; c++) {
      const oldIdx = grid[r][c];
      if (!usedMap.has(oldIdx)) {
        usedMap.set(oldIdx, palette.length);
        const [L, a, b] = centroids[oldIdx];
        palette.push(oklabToHex(L, a, b));
      }
      grid[r][c] = usedMap.get(oldIdx);
    }
  }

  return {
    id: `custom-${Date.now()}`,
    title,
    chapter: 0,
    width: gridSize,
    height: gridSize,
    palette,
    grid,
    isMilestone: false,
    isCustom: true
  };
}
