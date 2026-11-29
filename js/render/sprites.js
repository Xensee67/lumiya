/**
 * Procedural Offscreen Sprite Cache for Lumiya
 * Pre-renders glossy ceramic cabochons, faceted crystals, and recessed sockets
 * at exact physical pixels (dpr <= 2) with explicit WebKit memory cleanup.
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
    // Explicit zeroing frees iOS WebKit backing buffers immediately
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
      this._drawFacetedCrystal(ctx, this.sizePx, hexColor, state === 'locked');
    } else {
      this._drawCeramicCabochon(ctx, this.sizePx, hexColor, state === 'locked');
    }

    this.cache.set(key, sprite);
    return sprite;
  }

  _drawRecessedSocket(ctx, s, hex) {
    const rgb = hexToRgb(hex);
    const pad = s * 0.1;
    const w = s - pad * 2;
    const r = this.gemCut === 'crystal' ? s * 0.22 : s * 0.42;

    // Soft tinted well
    const wellColor = this.isDark
      ? mixRgb(rgb, [24, 20, 36], 0.62)
      : mixRgb(rgb, [250, 245, 236], 0.58);

    ctx.save();
    ctx.beginPath();
    ctx.roundRect(pad, pad, w, w, r);
    ctx.fillStyle = rgbStr(wellColor);
    ctx.fill();

    // Inner top-left shadow (inverted lighting for recessed depth)
    ctx.clip();
    const innerGrad = ctx.createLinearGradient(pad, pad, pad + w, pad + w);
    innerGrad.addColorStop(0, this.isDark ? 'rgba(0,0,0,0.48)' : 'rgba(65,42,25,0.22)');
    innerGrad.addColorStop(0.45, 'rgba(0,0,0,0)');
    innerGrad.addColorStop(1, this.isDark ? 'rgba(255,255,255,0.12)' : 'rgba(255,255,255,0.55)');
    ctx.fillStyle = innerGrad;
    ctx.fillRect(pad, pad, w, w);

    // Center color cue dot so target color is unmistakably readable
    const dotRgb = this.isDark ? mixRgb(rgb, [255, 255, 255], 0.25) : mixRgb(rgb, [60, 40, 30], 0.1);
    ctx.beginPath();
    ctx.arc(s * 0.5, s * 0.5, s * 0.14, 0, Math.PI * 2);
    ctx.fillStyle = rgbStr(dotRgb, 0.72);
    ctx.fill();
    ctx.restore();

    // Subtle rim border
    ctx.beginPath();
    ctx.roundRect(pad + 0.5, pad + 0.5, w - 1, w - 1, r);
    ctx.strokeStyle = rgbStr(rgb, this.isDark ? 0.42 : 0.48);
    ctx.lineWidth = Math.max(1, s * 0.04);
    ctx.stroke();
  }

  _drawCeramicCabochon(ctx, s, hex, isLocked) {
    const rgb = hexToRgb(hex);
    const cx = s * 0.5;
    const cy = s * 0.5;
    const rad = isLocked ? s * 0.45 : s * 0.42;

    // 1. Baked contact shadow (raised unsolved beads cast slightly deeper shadow)
    const shadowGrad = ctx.createRadialGradient(
      cx + s * 0.04,
      cy + s * 0.07,
      rad * 0.25,
      cx + s * 0.04,
      cy + s * 0.07,
      rad * 1.12
    );
    shadowGrad.addColorStop(0, isLocked ? 'rgba(35,22,12,0.22)' : 'rgba(35,22,12,0.36)');
    shadowGrad.addColorStop(1, 'rgba(35,22,12,0)');
    ctx.fillStyle = shadowGrad;
    ctx.beginPath();
    ctx.arc(cx + s * 0.04, cy + s * 0.07, rad * 1.12, 0, Math.PI * 2);
    ctx.fill();

    // 2. Ceramic dome radial shading
    const light = mixRgb(rgb, [255, 255, 255], isLocked ? 0.58 : 0.42);
    const mid = isLocked ? mixRgb(rgb, [255, 255, 255], 0.08) : rgb;
    const deep = mixRgb(rgb, [28, 18, 22], isLocked ? 0.3 : 0.42);

    const dome = ctx.createRadialGradient(
      cx - rad * 0.28,
      cy - rad * 0.3,
      rad * 0.06,
      cx,
      cy,
      rad
    );
    dome.addColorStop(0, rgbStr(light));
    dome.addColorStop(0.42, rgbStr(mid));
    dome.addColorStop(1, rgbStr(deep));

    ctx.beginPath();
    ctx.arc(cx, cy, rad, 0, Math.PI * 2);
    ctx.fillStyle = dome;
    ctx.fill();

    // 3. Rim contrast for unsolved (removable) vs luminous flush for locked
    ctx.lineWidth = Math.max(1, s * (isLocked ? 0.03 : 0.055));
    ctx.strokeStyle = isLocked
      ? rgbStr(light, 0.55)
      : this.isDark
        ? 'rgba(12, 10, 20, 0.65)'
        : 'rgba(56, 36, 22, 0.38)';
    ctx.stroke();

    // 4. Subsurface bounce rim along bottom-right
    ctx.beginPath();
    ctx.arc(cx, cy, rad * 0.84, 0.15 * Math.PI, 0.58 * Math.PI);
    ctx.strokeStyle = rgbStr(light, isLocked ? 0.52 : 0.32);
    ctx.lineWidth = Math.max(1, s * 0.055);
    ctx.lineCap = 'round';
    ctx.stroke();

    // 5. Crisp porcelain specular highlight top-left
    ctx.save();
    ctx.translate(cx - rad * 0.28, cy - rad * 0.28);
    ctx.rotate(-0.65);
    ctx.beginPath();
    ctx.ellipse(0, 0, rad * 0.26, rad * 0.14, 0, 0, Math.PI * 2);
    ctx.fillStyle = isLocked ? 'rgba(255,255,255,0.82)' : 'rgba(255,255,255,0.62)';
    ctx.fill();
    ctx.restore();

    // 6. Tiny sparkle dot on locked gems so solved regions visibly gleam
    if (isLocked) {
      const sx = cx + rad * 0.32;
      const sy = cy - rad * 0.32;
      const sr = rad * 0.18;
      ctx.fillStyle = 'rgba(255,255,255,0.92)';
      ctx.beginPath();
      ctx.moveTo(sx, sy - sr);
      ctx.quadraticCurveTo(sx, sy, sx + sr, sy);
      ctx.quadraticCurveTo(sx, sy, sx, sy + sr);
      ctx.quadraticCurveTo(sx, sy, sx - sr, sy);
      ctx.quadraticCurveTo(sx, sy, sx, sy - sr);
      ctx.fill();
    }
  }

  _drawFacetedCrystal(ctx, s, hex, isLocked) {
    const rgb = hexToRgb(hex);
    const pad = isLocked ? s * 0.05 : s * 0.08;
    const w = s - pad * 2;
    const cut = w * 0.22;
    const x0 = pad;
    const y0 = pad;
    const x1 = pad + w;
    const y1 = pad + w;
    const cx = s * 0.5;
    const cy = s * 0.5;

    const bright = mixRgb(rgb, [255, 255, 255], isLocked ? 0.6 : 0.45);
    const light = mixRgb(rgb, [255, 255, 255], 0.24);
    const dark = mixRgb(rgb, [20, 14, 24], 0.35);
    const deep = mixRgb(rgb, [14, 10, 18], 0.52);

    // Outer octagon path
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

    // Base fill
    ctx.fillStyle = rgbStr(rgb);
    ctx.fill(outer);

    // 4 directional crown facets
    const inset = w * 0.24;
    const tx0 = x0 + inset;
    const ty0 = y0 + inset;
    const tx1 = x1 - inset;
    const ty1 = y1 - inset;

    // Top facet (brightest)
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

    // Center table facet
    const tableGrad = ctx.createLinearGradient(tx0, ty0, tx1, ty1);
    tableGrad.addColorStop(0, rgbStr(isLocked ? bright : light));
    tableGrad.addColorStop(1, rgbStr(rgb));
    ctx.fillStyle = tableGrad;
    ctx.fillRect(tx0, ty0, tx1 - tx0, ty1 - ty0);

    // Outer outline
    ctx.lineWidth = Math.max(1, s * (isLocked ? 0.03 : 0.055));
    ctx.strokeStyle = isLocked
      ? rgbStr(bright, 0.7)
      : this.isDark
        ? 'rgba(10, 8, 18, 0.72)'
        : 'rgba(50, 34, 24, 0.42)';
    ctx.stroke(outer);

    // Locked sparkle glint
    if (isLocked) {
      const sr = w * 0.16;
      ctx.fillStyle = 'rgba(255,255,255,0.92)';
      ctx.beginPath();
      ctx.moveTo(cx, cy - sr);
      ctx.quadraticCurveTo(cx, cy, cx + sr, cy);
      ctx.quadraticCurveTo(cx, cy, cx, cy + sr);
      ctx.quadraticCurveTo(cx, cy, cx - sr, cy);
      ctx.quadraticCurveTo(cx, cy, cx, cy - sr);
      ctx.fill();
    }
  }
}
