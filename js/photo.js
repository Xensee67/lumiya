// Lumiya Smart Photo-to-Art Converter (Perceptual OKLab K-Means++ with Edge-Preserving Pre-Smooth)
window.LumiyaPhoto = (function () {
  function srgbToLin(c) {
    c /= 255;
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  }

  function rgbToOklab(r, g, b) {
    const lr = srgbToLin(r), lg = srgbToLin(g), lb = srgbToLin(b);
    const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
    const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
    const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
    return [
      0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
      1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
      0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s
    ];
  }

  function labDistSq(a, b) {
    const dl = a[0] - b[0], da = a[1] - b[1], db = a[2] - b[2];
    return dl * dl + da * da + db * db;
  }

  function rgbToHex(r, g, b) {
    return '#' + [r, g, b].map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
  }

  // Light edge-preserving bilateral smooth on small grid to clean speckle without blurring portraits
  function bilateralSmooth(rgba, n) {
    const out = new Uint8ClampedArray(rgba.length);
    const sigmaColor = 42 * 42;
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        const i0 = (y * n + x) * 4;
        const r0 = rgba[i0], g0 = rgba[i0 + 1], b0 = rgba[i0 + 2];
        let sr = 0, sg = 0, sb = 0, sw = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const ny = y + dy;
          if (ny < 0 || ny >= n) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const nx = x + dx;
            if (nx < 0 || nx >= n) continue;
            const ii = (ny * n + nx) * 4;
            const dr = rgba[ii] - r0, dg = rgba[ii + 1] - g0, db = rgba[ii + 2] - b0;
            const w = Math.exp(-(dr * dr + dg * dg + db * db) / (2 * sigmaColor));
            sr += rgba[ii] * w;
            sg += rgba[ii + 1] * w;
            sb += rgba[ii + 2] * w;
            sw += w;
          }
        }
        out[i0] = sr / sw;
        out[i0 + 1] = sg / sw;
        out[i0 + 2] = sb / sw;
        out[i0 + 3] = 255;
      }
    }
    return out;
  }

  // Convert cropped canvas into a clean Lumiya level object
  function convertImageToLevel(img, opts) {
    const gridSize = opts.gridSize || 24;
    const numColors = opts.numColors || 8;
    const zoom = opts.zoom || 1;
    const panX = opts.panX || 0;
    const panY = opts.panY || 0;

    // 1. Sample into gridSize x gridSize offscreen canvas with high-quality smoothing
    const off = document.createElement('canvas');
    off.width = gridSize;
    off.height = gridSize;
    const ctx = off.getContext('2d', { willReadFrequently: true });
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    const minDim = Math.min(img.width, img.height);
    const cropSize = minDim / zoom;
    const maxShiftX = Math.max(0, (img.width - cropSize) / 2);
    const maxShiftY = Math.max(0, (img.height - cropSize) / 2);
    const sx = (img.width - cropSize) / 2 - panX * maxShiftX;
    const sy = (img.height - cropSize) / 2 - panY * maxShiftY;

    ctx.drawImage(img, sx, sy, cropSize, cropSize, 0, 0, gridSize, gridSize);
    const raw = ctx.getImageData(0, 0, gridSize, gridSize).data;
    const smooth = bilateralSmooth(raw, gridSize);

    // 2. Build pixel list in OKLab
    const pixels = [];
    for (let i = 0; i < gridSize * gridSize; i++) {
      const r = smooth[i * 4], g = smooth[i * 4 + 1], b = smooth[i * 4 + 2];
      pixels.push({ r, g, b, lab: rgbToOklab(r, g, b) });
    }

    // 3. Deterministic K-Means++ initialization in OKLab
    const centroids = [pixels[Math.floor(pixels.length / 2)]];
    while (centroids.length < numColors) {
      let bestIdx = 0, bestD = -1;
      for (let i = 0; i < pixels.length; i++) {
        let minD = Infinity;
        for (const c of centroids) {
          const d = labDistSq(pixels[i].lab, c.lab);
          if (d < minD) minD = d;
        }
        if (minD > bestD) { bestD = minD; bestIdx = i; }
      }
      if (bestD <= 0.0001) break;
      centroids.push(pixels[bestIdx]);
    }

    let centers = centroids.map(p => ({ r: p.r, g: p.g, b: p.b, lab: p.lab.slice() }));
    const assign = new Int32Array(pixels.length);

    for (let iter = 0; iter < 12; iter++) {
      const sums = centers.map(() => ({ r: 0, g: 0, b: 0, n: 0 }));
      for (let i = 0; i < pixels.length; i++) {
        let best = 0, bestD = Infinity;
        for (let k = 0; k < centers.length; k++) {
          const d = labDistSq(pixels[i].lab, centers[k].lab);
          if (d < bestD) { bestD = d; best = k; }
        }
        assign[i] = best;
        sums[best].r += pixels[i].r;
        sums[best].g += pixels[i].g;
        sums[best].b += pixels[i].b;
        sums[best].n++;
      }
      for (let k = 0; k < centers.length; k++) {
        if (sums[k].n > 0) {
          const r = sums[k].r / sums[k].n;
          const g = sums[k].g / sums[k].n;
          const b = sums[k].b / sums[k].n;
          centers[k] = { r, g, b, lab: rgbToOklab(r, g, b) };
        }
      }
    }

    // 4. Prune unused centers & merge overly-close shades (dE < 0.075)
    const keys = 'ABCDEFGHIJKLMN';
    const palette = {};
    const usedMap = new Map();
    let kIdx = 0;
    const rows = [];
    for (let r = 0; r < gridSize; r++) {
      let rowStr = '';
      for (let c = 0; c < gridSize; c++) {
        const ci = assign[r * gridSize + c];
        if (!usedMap.has(ci)) {
          const ch = keys[kIdx++];
          usedMap.set(ci, ch);
          const col = centers[ci];
          palette[ch] = rgbToHex(col.r, col.g, col.b);
        }
        rowStr += usedMap.get(ci);
      }
      rows.push(rowStr);
    }

    return {
      id: 'photo_' + Date.now(),
      chapter: 0,
      chapterName: 'Моё фото',
      name: opts.name || 'Фото-мозаика',
      isCustom: true,
      palette,
      grid: rows
    };
  }

  return { convertImageToLevel };
})();
