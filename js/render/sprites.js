/**
 * High-Craft Procedural Jewel Sprite Cache for Lumiya v1.1 «Живой кристалл»
 * - 95% cell-fill Glossy Cushion Jewels (cabochon) & Faceted Diamond Jewels (crystal)
 * - Crisp dark rim & subtle faceted X-glint on removable ('covered') gems
 * - Luminous pearlescent shine & sparkle glint on 'locked' gems
 * - Unmistakable color-coded recessed target sockets ('open')
 */

function hexToRgb(hex) {
  const clean = hex.replace('#', '');
  const n = parseInt(clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function mixRgb(rgb, target, t) {
  return [
    Math.round(rgb[0] + (target[0] - rgb[0]) * t),
    Math.round(rgb[1] + (target[1] - rgb[1]) * t),
    Math.round(rgb[2] + (target[2] - rgb[2]) * t)
  ];
}

function rgbStr(rgb, a = 1) {
  return a < 1 ? `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${a})` : `rgb(${rgb[0]},${rgb[1]},${rgb[2]})`;
}

export class SpriteCache {
  constructor() {
    this.cache = new Map();
    this.sizePx = 0;
    this.gemCut = 'cabochon';
    this.isDark = false;
  }

  clear() {
    for (const canvas of this.cache.values()) {
      canvas.width = 0;
      canvas.height = 0;
    }
    this.cache.clear();
  }

  configure(sizePx, gemCut, isDark) {
    const rounded = Math.max(12, Math.round(sizePx));
    if (this.sizePx === rounded && this.gemCut === gemCut && this.isDark === isDark) {
      return;
    }
    this.clear();
    this.sizePx = rounded;
    this.gemCut = gemCut;
    this.isDark = isDark;
  }

  getSprite(hexColor, state) {
    // state: 'open' | 'covered' | 'locked'
    const key = `${hexColor}|${state}`;
    let sprite = this.cache.get(key);
    if (sprite) return sprite;

    sprite = document.createElement('canvas');
    sprite.width = this.sizePx;
    sprite.height = this.sizePx;
    const ctx = sprite.getContext('2d');

    if (state === 'open') {
      this._drawRecessedSocket(ctx, this.sizePx, hexColor);
    } else if (this.gemCut === 'crystal') {
      this._drawFacetedDiamond(ctx, this.sizePx, hexColor, state === 'locked');
    } else {
      this._drawGlossyCushion(ctx, this.sizePx, hexColor, state === 'locked');
    }

    this.cache.set(key, sprite);
    return sprite;
  }

  _drawRecessedSocket(ctx, s, hex) {
    const rgb = hexToRgb(hex);
    const pad = s * 0.055;
    const w = s - pad * 2;
    const r = this.gemCut === 'crystal' ? w * 0.2 : w * 0.28;

    const wellColor = this.isDark
      ? mixRgb(rgb, [20, 15, 32], 0.56)
      : mixRgb(rgb, [246, 240, 232], 0.52);

    ctx.save();
    ctx.beginPath();
    ctx.roundRect(pad, pad, w, w, r);
    ctx.fillStyle = rgbStr(wellColor);
    ctx.fill();

    // Recessed inner bevel shadow
    ctx.clip();
    const innerGrad = ctx.createLinearGradient(pad, pad, pad + w, pad + w);
    innerGrad.addColorStop(0, this.isDark ? 'rgba(0,0,0,0.55)' : 'rgba(42,26,18,0.28)');
    innerGrad.addColorStop(0.42, 'rgba(0,0,0,0)');
    innerGrad.addColorStop(1, this.isDark ? 'rgba(255,255,255,0.14)' : 'rgba(255,255,255,0.62)');
    ctx.fillStyle = innerGrad;
    ctx.fillRect(pad, pad, w, w);

    // Clear target color jewel-cue in the center
    const cueSize = w * 0.36;
    const cueOff = (s - cueSize) * 0.5;
    ctx.beginPath();
    ctx.roundRect(cueOff, cueOff, cueSize, cueSize, cueSize * 0.32);
    ctx.fillStyle = rgbStr(rgb, this.isDark ? 0.88 : 0.84);
    ctx.fill();
    ctx.restore();

    // Crisp colored rim border
    ctx.beginPath();
    ctx.roundRect(pad + 0.5, pad + 0.5, w - 1, w - 1, r);
    ctx.strokeStyle = rgbStr(rgb, this.isDark ? 0.65 : 0.72);
    ctx.lineWidth = Math.max(1.2, s * 0.055);
    ctx.stroke();
  }

  /**
   * Plump 95% cell-fill Glossy Cushion Jewel:
   * - Tight rounded-square footprint (pad = 2.5%) so the mosaic reads as a cohesive jewel picture
   * - Deep bevel body + specular crescent + subsurface rim glow
   * - Removable ('covered'): crisp dark rim + subtle faceted X-glint
   * - Placed ('locked'): luminous pearlescent sheen + bright star glint
   */
  _drawGlossyCushion(ctx, s, hex, isLocked) {
    const rgb = hexToRgb(hex);
    const pad = isLocked ? s * 0.02 : s * 0.032;
    const w = s - pad * 2;
    const r = w * 0.28;
    const x0 = pad;
    const y0 = pad;
    const cx = s * 0.5;
    const cy = s * 0.5;

    const highlight = mixRgb(rgb, [255, 255, 255], isLocked ? 0.62 : 0.44);
    const mid = isLocked ? mixRgb(rgb, [255, 255, 255], 0.1) : rgb;
    const shade = mixRgb(rgb, [24, 16, 26], isLocked ? 0.28 : 0.38);
    const rimDark = mixRgb(rgb, [14, 10, 18], 0.62);

    ctx.save();
    // 1. Base cushion body with deep radial dome shading
    const dome = ctx.createRadialGradient(
      cx - w * 0.22,
      cy - w * 0.24,
      w * 0.05,
      cx,
      cy,
      w * 0.72
    );
    dome.addColorStop(0, rgbStr(highlight));
    dome.addColorStop(0.38, rgbStr(mid));
    dome.addColorStop(0.84, rgbStr(shade));
    dome.addColorStop(1, rgbStr(rimDark));

    ctx.beginPath();
    ctx.roundRect(x0, y0, w, w, r);
    ctx.fillStyle = dome;
    ctx.fill();

    // 2. Inner cushion bevel + subtle top-edge gloss
    ctx.clip();
    const topGloss = ctx.createLinearGradient(x0, y0, x0, y0 + w * 0.52);
    topGloss.addColorStop(0, isLocked ? 'rgba(255,255,255,0.58)' : 'rgba(255,255,255,0.38)');
    topGloss.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = topGloss;
    ctx.beginPath();
    ctx.roundRect(x0 + w * 0.08, y0 + w * 0.05, w * 0.84, w * 0.44, r * 0.72);
    ctx.fill();

    // 3. Bottom-right pearlescent bounce light
    const bounce = ctx.createRadialGradient(
      x0 + w * 0.78,
      y0 + w * 0.82,
      w * 0.04,
      x0 + w * 0.78,
      y0 + w * 0.82,
      w * 0.42
    );
    bounce.addColorStop(0, rgbStr(highlight, isLocked ? 0.55 : 0.3));
    bounce.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = bounce;
    ctx.fillRect(x0, y0, w, w);

    // 4. Removable ('covered') gems get a subtle diagonal X-facet sheen so they read as liftable
    if (!isLocked) {
      ctx.strokeStyle = 'rgba(255,255,255,0.22)';
      ctx.lineWidth = Math.max(1, s * 0.04);
      ctx.beginPath();
      ctx.moveTo(x0 + w * 0.14, y0 + w * 0.14);
      ctx.lineTo(x0 + w * 0.86, y0 + w * 0.86);
      ctx.moveTo(x0 + w * 0.86, y0 + w * 0.14);
      ctx.lineTo(x0 + w * 0.14, y0 + w * 0.86);
      ctx.stroke();
    }

    // 5. Crisp specular jewel pill top-left
    ctx.save();
    ctx.translate(x0 + w * 0.28, y0 + w * 0.25);
    ctx.rotate(-0.55);
    ctx.beginPath();
    ctx.ellipse(0, 0, w * 0.17, w * 0.085, 0, 0, Math.PI * 2);
    ctx.fillStyle = isLocked ? 'rgba(255,255,255,0.88)' : 'rgba(255,255,255,0.68)';
    ctx.fill();
    ctx.restore();

    // 6. Locked pearlescent 4-point star glint
    if (isLocked) {
      const sx = x0 + w * 0.74;
      const sy = y0 + w * 0.26;
      const sr = w * 0.16;
      ctx.fillStyle = 'rgba(255,255,255,0.94)';
      ctx.beginPath();
      ctx.moveTo(sx, sy - sr);
      ctx.quadraticCurveTo(sx, sy, sx + sr, sy);
      ctx.quadraticCurveTo(sx, sy, sx, sy + sr);
      ctx.quadraticCurveTo(sx, sy, sx - sr, sy);
      ctx.quadraticCurveTo(sx, sy, sx, sy - sr);
      ctx.fill();
    }
    ctx.restore();

    // 7. Outer precision contour
    ctx.beginPath();
    ctx.roundRect(x0 + 0.5, y0 + 0.5, w - 1, w - 1, r);
    ctx.lineWidth = Math.max(1, s * (isLocked ? 0.032 : 0.055));
    ctx.strokeStyle = isLocked
      ? rgbStr(highlight, 0.45)
      : this.isDark
        ? 'rgba(8, 6, 16, 0.82)'
        : 'rgba(36, 22, 16, 0.46)';
    ctx.stroke();
  }

  /**
   * Plump 95% cell-fill Faceted Diamond Jewel:
   * - Crisp 8-sided cut with high-contrast crown facets and radiant center table
   */
  _drawFacetedDiamond(ctx, s, hex, isLocked) {
    const rgb = hexToRgb(hex);
    const pad = isLocked ? s * 0.02 : s * 0.034;
    const w = s - pad * 2;
    const cut = w * 0.2;
    const x0 = pad;
    const y0 = pad;
    const x1 = pad + w;
    const y1 = pad + w;
    const cx = s * 0.5;
    const cy = s * 0.5;

    const bright = mixRgb(rgb, [255, 255, 255], isLocked ? 0.66 : 0.48);
    const light = mixRgb(rgb, [255, 255, 255], 0.26);
    const dark = mixRgb(rgb, [18, 12, 24], 0.36);
    const deep = mixRgb(rgb, [10, 8, 16], 0.56);

    const outer = new Path2D();
    outer.moveTo(x0 + cut, y0);
    outer.lineTo(x1 - cut, y0);
    outer.lineTo(x1, y0 + cut);
    outer.lineTo(x1, y1 - cut);
    outer.lineTo(x1 - cut, y1);
    outer.lineTo(x0 + cut, y1);
    outer.lineTo(x0, y1 - cut);
    outer.lineTo(x0, y0 + cut);
    outer.closePath();

    ctx.fillStyle = rgbStr(rgb);
    ctx.fill(outer);

    const inset = w * 0.22;
    const tx0 = x0 + inset;
    const ty0 = y0 + inset;
    const tx1 = x1 - inset;
    const ty1 = y1 - inset;

    // Top crown facet
    ctx.beginPath();
    ctx.moveTo(x0 + cut, y0);
    ctx.lineTo(x1 - cut, y0);
    ctx.lineTo(tx1, ty0);
    ctx.lineTo(tx0, ty0);
    ctx.closePath();
    ctx.fillStyle = rgbStr(bright);
    ctx.fill();

    // Left facet
    ctx.beginPath();
    ctx.moveTo(x0, y0 + cut);
    ctx.lineTo(x0 + cut, y0);
    ctx.lineTo(tx0, ty0);
    ctx.lineTo(tx0, ty1);
    ctx.lineTo(x0, y1 - cut);
    ctx.closePath();
    ctx.fillStyle = rgbStr(light);
    ctx.fill();

    // Right facet
    ctx.beginPath();
    ctx.moveTo(x1 - cut, y0);
    ctx.lineTo(x1, y0 + cut);
    ctx.lineTo(x1, y1 - cut);
    ctx.lineTo(tx1, ty1);
    ctx.lineTo(tx1, ty0);
    ctx.closePath();
    ctx.fillStyle = rgbStr(dark);
    ctx.fill();

    // Bottom facet
    ctx.beginPath();
    ctx.moveTo(tx0, ty1);
    ctx.lineTo(tx1, ty1);
    ctx.lineTo(x1 - cut, y1);
    ctx.lineTo(x0 + cut, y1);
    ctx.closePath();
    ctx.fillStyle = rgbStr(deep);
    ctx.fill();

    // Center table
    const tableGrad = ctx.createLinearGradient(tx0, ty0, tx1, ty1);
    tableGrad.addColorStop(0, rgbStr(isLocked ? bright : light));
    tableGrad.addColorStop(1, rgbStr(rgb));
    ctx.fillStyle = tableGrad;
    ctx.fillRect(tx0, ty0, tx1 - tx0, ty1 - ty0);

    // Removable X-facet lines vs locked pearlescent glint
    if (!isLocked) {
      ctx.strokeStyle = 'rgba(255,255,255,0.28)';
      ctx.lineWidth = Math.max(1, s * 0.035);
      ctx.beginPath();
      ctx.moveTo(tx0, ty0);
      ctx.lineTo(tx1, ty1);
      ctx.moveTo(tx1, ty0);
      ctx.lineTo(tx0, ty1);
      ctx.stroke();
    } else {
      const sr = w * 0.17;
      ctx.fillStyle = 'rgba(255,255,255,0.95)';
      ctx.beginPath();
      ctx.moveTo(cx, cy - sr);
      ctx.quadraticCurveTo(cx, cy, cx + sr, cy);
      ctx.quadraticCurveTo(cx, cy, cx, cy + sr);
      ctx.quadraticCurveTo(cx, cy, cx - sr, cy);
      ctx.quadraticCurveTo(cx, cy, cx, cy - sr);
      ctx.fill();
    }

    ctx.lineWidth = Math.max(1, s * (isLocked ? 0.032 : 0.055));
    ctx.strokeStyle = isLocked
      ? rgbStr(bright, 0.55)
      : this.isDark
        ? 'rgba(8, 6, 16, 0.85)'
        : 'rgba(36, 22, 16, 0.5)';
    ctx.stroke(outer);
  }
}
