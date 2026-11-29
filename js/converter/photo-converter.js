/**
 * Client-Side Photo -> Clean Pixel Art Converter
 * Pipeline:
 * 1. Dominant-color cell resampling (no blurry bilinear averaging)
 * 2. Perceptual OKLab k-means++ quantization (6-10 colors, zero dithering)
 * 3. Minimum pairwise OKLab contrast merge (deltaE >= 0.08) so shades stay distinct
 * 4. 3x3 majority filter + small connected-component island despeckling (zero confetti!)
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

/**
 * Converts an HTMLImageElement / ImageBitmap into a clean, cluster-ready Lumiya level.
 */
export function convertPhotoToLevel(img, { gridSize = 18, colorCount = 7, title = 'Моя мозаика' } = {}) {
  // Center-crop square from source image
  const srcW = img.naturalWidth || img.width;
  const srcH = img.naturalHeight || img.height;
  const side = Math.min(srcW, srcH);
  const sx = Math.floor((srcW - side) / 2);
  const sy = Math.floor((srcH - side) / 2);

  // Sample at 4x target grid resolution for dominant-color cell resampling
  const sampleDim = gridSize * 4;
  const tmpCanvas = document.createElement('canvas');
  tmpCanvas.width = sampleDim;
  tmpCanvas.height = sampleDim;
  const ctx = tmpCanvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, sx, sy, side, side, 0, 0, sampleDim, sampleDim);
  const imgData = ctx.getImageData(0, 0, sampleDim, sampleDim).data;

  // Step 1: Dominant-color cell resampling (mode of 4x4 block in coarse 5-bit RGB buckets)
  const cellLabs = [];
  for (let gr = 0; gr < gridSize; gr++) {
    for (let gc = 0; gc < gridSize; gc++) {
      const buckets = new Map();
      let bestKey = 0;
      let bestCount = -1;
      for (let dr = 0; dr < 4; dr++) {
        for (let dc = 0; dc < 4; dc++) {
          const py = gr * 4 + dr;
          const px = gc * 4 + dc;
          const off = (py * sampleDim + px) * 4;
          const r = imgData[off];
          const g = imgData[off + 1];
          const b = imgData[off + 2];
          const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
          let entry = buckets.get(key);
          if (!entry) {
            entry = { count: 0, r: 0, g: 0, b: 0 };
            buckets.set(key, entry);
          }
          entry.count++;
          entry.r += r;
          entry.g += g;
          entry.b += b;
          if (entry.count > bestCount) {
            bestCount = entry.count;
            bestKey = key;
          }
        }
      }
      const win = buckets.get(bestKey);
      cellLabs.push(rgbToOklab(win.r / win.count, win.g / win.count, win.b / win.count));
    }
  }

  // Free temporary canvas
  tmpCanvas.width = 0;
  tmpCanvas.height = 0;

  // Step 2: Deterministic k-means++ in OKLab
  const K = Math.max(4, Math.min(10, colorCount));
  const N = cellLabs.length;
  const centroids = [cellLabs[Math.floor(N / 2)].slice()];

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
  for (let iter = 0; iter < 14; iter++) {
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

  // Step 3: Merge centroids closer than OKLab deltaE 0.08 so shades never look identical
  const minDistSq = 0.08 * 0.08;
  for (let a = 0; a < K; a++) {
    for (let b = a + 1; b < K; b++) {
      if (labDistSq(centroids[a], centroids[b]) < minDistSq) {
        for (let i = 0; i < N; i++) {
          if (assign[i] === b) assign[i] = a;
        }
      }
    }
  }

  // Build 2D grid
  let grid = Array.from({ length: gridSize }, (_, r) =>
    Array.from({ length: gridSize }, (_, c) => assign[r * gridSize + c])
  );

  // Step 4: 3x3 Majority smoothing pass (eliminates pixel confetti)
  const nextGrid = grid.map((row) => row.slice());
  for (let r = 0; r < gridSize; r++) {
    for (let c = 0; c < gridSize; c++) {
      const counts = new Map();
      let modeCol = grid[r][c];
      let modeCnt = 0;
      for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
          const nr = r + dr;
          const nc = c + dc;
          if (nr < 0 || nr >= gridSize || nc < 0 || nc >= gridSize) continue;
          const col = grid[nr][nc];
          const cnt = (counts.get(col) || 0) + 1;
          counts.set(col, cnt);
          if (cnt > modeCnt) {
            modeCnt = cnt;
            modeCol = col;
          }
        }
      }
      if (modeCnt >= 5) nextGrid[r][c] = modeCol;
    }
  }
  grid = nextGrid;

  // Step 5: Connected-component despeckling (merge tiny islands < 3 cells into dominant neighbor)
  const minIsland = gridSize >= 20 ? 3 : 2;
  const visited = Array.from({ length: gridSize }, () => new Uint8Array(gridSize));
  const dirs = [
    [-1, 0],
    [1, 0],
    [0, -1],
    [0, 1]
  ];

  for (let r = 0; r < gridSize; r++) {
    for (let c = 0; c < gridSize; c++) {
      if (visited[r][c]) continue;
      const col = grid[r][c];
      const comp = [];
      const neighborCounts = new Map();
      const q = [[r, c]];
      visited[r][c] = 1;

      while (q.length > 0) {
        const [cr, cc] = q.shift();
        comp.push([cr, cc]);
        for (const [dr, dc] of dirs) {
          const nr = cr + dr;
          const nc = cc + dc;
          if (nr < 0 || nr >= gridSize || nc < 0 || nc >= gridSize) continue;
          const nCol = grid[nr][nc];
          if (nCol === col && !visited[nr][nc]) {
            visited[nr][nc] = 1;
            q.push([nr, nc]);
          } else if (nCol !== col) {
            neighborCounts.set(nCol, (neighborCounts.get(nCol) || 0) + 1);
          }
        }
      }

      if (comp.length < minIsland && neighborCounts.size > 0) {
        let bestNeighbor = col;
        let bestNCount = -1;
        for (const [nCol, cnt] of neighborCounts.entries()) {
          if (cnt > bestNCount) {
            bestNCount = cnt;
            bestNeighbor = nCol;
          }
        }
        for (const [cr, cc] of comp) grid[cr][cc] = bestNeighbor;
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
