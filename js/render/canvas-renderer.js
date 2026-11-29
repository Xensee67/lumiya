import { SpriteCache } from './sprites.js';

/**
 * Two-Layer Canvas 2D Renderer for Lumiya
 * - Bottom static canvas (alpha: false): board frame, recessed sockets, settled gems, tray wells
 * - Top dynamic FX canvas: Bezier flying cascades (36ms stagger), landing squash & stretch,
 *   hint pulse, ready-tray halo, shimmer win sweep, and zero-GC pooled particles.
 */

function easeOutCubic(t) {
  return 1 - Math.pow(1 - t, 3);
}

function easeOutBack(t) {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
}

export class CanvasRenderer {
  constructor(staticCanvas, fxCanvas, callbacks) {
    this.staticCanvas = staticCanvas;
    this.fxCanvas = fxCanvas;
    this.staticCtx = staticCanvas.getContext('2d', { alpha: false });
    this.fxCtx = fxCanvas.getContext('2d');
    this.callbacks = callbacks || {};

    this.board = null;
    this.theme = null;
    this.gemCut = 'cabochon';
    this.reducedMotion = false;

    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.cssW = 0;
    this.cssH = 0;

    // Layout metrics in logical CSS px
    this.layout = {
      boardX: 0,
      boardY: 0,
      boardW: 0,
      boardH: 0,
      cellSize: 20,
      trayX: 0,
      trayY: 0,
      trayW: 0,
      trayH: 0,
      trayCols: 15,
      trayRows: 3,
      traySlotSize: 18,
      trayGap: 2
    };

    this.boardSprites = new SpriteCache();
    this.traySprites = new SpriteCache();

    // Presentation-layer state (decoupled from authoritative board)
    this.flights = []; // Active Bezier flying gems
    this.landingPops = []; // { r, c, t, duration }
    this.hiddenBoardCells = new Set(); // Cells awaiting flying gem landing
    this.activeHint = null; // { type: 'cluster'|'tray', clusterId?, color?, startedAt }
    this.winSweepT = -1;
    this.trayShakeT = 0;

    // Zero-GC pooled particle array
    this.particlePool = [];
    for (let i = 0; i < 140; i++) {
      this.particlePool.push({
        active: false,
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        life: 0,
        maxLife: 1,
        size: 3,
        color: '#fff'
      });
    }
    this.activeParticles = [];

    this.staticDirty = true;
    this.rafId = null;
    this.lastTime = 0;

    this._bindPointer();
  }

  setConfig({ theme, gemCut, reducedMotion }) {
    if (theme) this.theme = theme;
    if (gemCut) this.gemCut = gemCut;
    if (typeof reducedMotion === 'boolean') this.reducedMotion = reducedMotion;
    this._rebuildSprites();
    this.staticDirty = true;
  }

  setBoard(board) {
    this.board = board;
    this.flights.length = 0;
    this.landingPops.length = 0;
    this.hiddenBoardCells.clear();
    this.activeHint = null;
    this.winSweepT = -1;
    this.trayShakeT = 0;
    this._clearParticles();
    this._computeLayout();
    this._rebuildSprites();
    this.staticDirty = true;
  }

  resize(cssWidth, cssHeight) {
    if (cssWidth <= 0 || cssHeight <= 0) return;
    this.cssW = cssWidth;
    this.cssH = cssHeight;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);

    const physW = Math.round(cssWidth * this.dpr);
    const physH = Math.round(cssHeight * this.dpr);

    this.staticCanvas.width = physW;
    this.staticCanvas.height = physH;
    this.fxCanvas.width = physW;
    this.fxCanvas.height = physH;

    this.staticCtx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.fxCtx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    this._computeLayout();
    this._rebuildSprites();
    this.staticDirty = true;
  }

  _computeLayout() {
    if (!this.board || this.cssW <= 0 || this.cssH <= 0) return;

    const padX = 14;
    const topPad = 8;
    const bottomPad = 10;
    const gapBetween = 14;

    const trayCols = 15;
    const trayRows = this.board.trayCapacity > 45 ? 4 : 3;
    const maxTrayW = Math.min(this.cssW - padX * 2, 420);
    const trayInnerPad = 10;
    const trayGap = 3;
    const traySlotSize = Math.floor((maxTrayW - trayInnerPad * 2 - trayGap * (trayCols - 1)) / trayCols);
    const trayW = traySlotSize * trayCols + trayGap * (trayCols - 1) + trayInnerPad * 2;
    const trayH = traySlotSize * trayRows + trayGap * (trayRows - 1) + trayInnerPad * 2;
    const trayX = Math.floor((this.cssW - trayW) / 2);
    const trayY = Math.floor(this.cssH - bottomPad - trayH);

    // Remaining space for the pixel-art board
    const availBoardW = Math.min(this.cssW - padX * 2, 440);
    const availBoardH = Math.max(120, trayY - gapBetween - topPad);
    const framePad = 14;

    const cellW = Math.floor((availBoardW - framePad * 2) / this.board.width);
    const cellH = Math.floor((availBoardH - framePad * 2) / this.board.height);
    const cellSize = Math.max(10, Math.min(cellW, cellH, 34));

    const boardW = cellSize * this.board.width;
    const boardH = cellSize * this.board.height;
    const boardX = Math.floor((this.cssW - boardW) / 2);
    const boardY = Math.floor(topPad + (availBoardH - boardH) / 2);

    this.layout = {
      boardX,
      boardY,
      boardW,
      boardH,
      cellSize,
      framePad,
      trayX,
      trayY,
      trayW,
      trayH,
      trayCols,
      trayRows,
      traySlotSize,
      trayGap,
      trayInnerPad
    };
  }

  _rebuildSprites() {
    if (!this.theme || !this.board) return;
    this.boardSprites.configure(this.layout.cellSize * this.dpr, this.gemCut, this.theme.isDark);
    this.traySprites.configure(this.layout.traySlotSize * this.dpr, this.gemCut, this.theme.isDark);
  }

  _boardCellCenter(r, c) {
    return {
      x: this.layout.boardX + (c + 0.5) * this.layout.cellSize,
      y: this.layout.boardY + (r + 0.5) * this.layout.cellSize
    };
  }

  _traySlotCenter(slotIndex) {
    const { trayX, trayY, trayInnerPad, traySlotSize, trayGap, trayCols } = this.layout;
    const r = Math.floor(slotIndex / trayCols);
    const c = slotIndex % trayCols;
    return {
      x: trayX + trayInnerPad + c * (traySlotSize + trayGap) + traySlotSize * 0.5,
      y: trayY + trayInnerPad + r * (traySlotSize + trayGap) + traySlotSize * 0.5
    };
  }

  _findTrayColorCenter(color) {
    const slots = this.board.getTraySlots();
    const indices = [];
    for (let i = 0; i < slots.length; i++) {
      if (slots[i] === color) indices.push(i);
    }
    if (indices.length === 0) {
      return this._traySlotCenter(Math.min(slots.length, this.board.trayCapacity - 1));
    }
    const mid = indices[Math.floor(indices.length / 2)];
    return this._traySlotCenter(mid);
  }

  triggerMoveAnimation(result) {
    this.activeHint = null;
    if (!result || !result.ok) {
      if (result && result.reason === 'tray-full') {
        this.trayShakeT = 0.36;
      }
      return;
    }

    if (result.action === 'undo' || result.action === 'extra-row') {
      this.flights.length = 0;
      this.hiddenBoardCells.clear();
      this._computeLayout();
      this._rebuildSprites();
      this.staticDirty = true;
      return;
    }

    const flights = result.flights || [];
    if (this.reducedMotion || flights.length === 0) {
      this.staticDirty = true;
      if (result.completed) {
        this.winSweepT = 0;
        if (this.callbacks.onWinVisualComplete) this.callbacks.onWinVisualComplete();
      }
      return;
    }

    const now = performance.now();
    const staggerMs = flights.length > 16 ? 26 : 36;
    const baseDuration = 320;
    const traySlots = this.board.getTraySlots();
    let trayCursor = Math.max(0, traySlots.length - flights.length);

    flights.forEach((f, idx) => {
      const startPos =
        f.from.type === 'board'
          ? this._boardCellCenter(f.from.r, f.from.c)
          : this._findTrayColorCenter(f.from.color);

      let endPos;
      let targetKey = null;
      if (f.to.type === 'board') {
        endPos = this._boardCellCenter(f.to.r, f.to.c);
        targetKey = `${f.to.r},${f.to.c}`;
        this.hiddenBoardCells.add(targetKey);
      } else {
        const slotIdx = Math.min(this.board.trayCapacity - 1, trayCursor++);
        endPos = this._traySlotCenter(slotIdx);
      }

      // Gentle outward Bezier arc control point
      const midX = (startPos.x + endPos.x) * 0.5;
      const midY = (startPos.y + endPos.y) * 0.5;
      const dx = endPos.x - startPos.x;
      const arcSign = idx % 2 === 0 ? -1 : 1;
      const ctrlX = midX + arcSign * Math.min(48, Math.abs(dx) * 0.25 + 18);
      const ctrlY = Math.min(startPos.y, endPos.y) - 26;

      this.flights.push({
        color: f.color,
        hex: this.board.palette[f.color],
        startX: startPos.x,
        startY: startPos.y,
        ctrlX,
        ctrlY,
        endX: endPos.x,
        endY: endPos.y,
        startTime: now + idx * staggerMs,
        duration: baseDuration,
        locks: f.locks,
        targetKey,
        targetR: f.to.type === 'board' ? f.to.r : -1,
        targetC: f.to.type === 'board' ? f.to.c : -1,
        stepIndex: idx,
        soundFired: false,
        triggersWin: result.completed && idx === flights.length - 1
      });
    });

    this.staticDirty = true;
  }

  setHint(hint) {
    this.activeHint = hint ? { ...hint, startedAt: performance.now() } : null;
  }

  _spawnSparkles(x, y, hex, count = 6) {
    if (this.reducedMotion) return;
    for (let i = 0; i < count; i++) {
      const p = this.particlePool.find((item) => !item.active);
      if (!p) break;
      const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.5;
      const speed = 28 + Math.random() * 52;
      p.active = true;
      p.x = x;
      p.y = y;
      p.vx = Math.cos(angle) * speed;
      p.vy = Math.sin(angle) * speed - 12;
      p.life = 0;
      p.maxLife = 0.28 + Math.random() * 0.22;
      p.size = 2 + Math.random() * 2.4;
      p.color = i % 2 === 0 ? '#FFFFFF' : hex;
      this.activeParticles.push(p);
    }
  }

  _clearParticles() {
    for (let i = 0; i < this.activeParticles.length; i++) {
      this.activeParticles[i].active = false;
    }
    this.activeParticles.length = 0;
  }

  _bindPointer() {
    this.fxCanvas.addEventListener('pointerdown', (ev) => {
      ev.preventDefault();
      if (!this.board) return;

      const rect = this.fxCanvas.getBoundingClientRect();
      const x = ev.clientX - rect.left;
      const y = ev.clientY - rect.top;

      // 1. Check board hit
      const { boardX, boardY, boardW, boardH, cellSize } = this.layout;
      if (x >= boardX && x < boardX + boardW && y >= boardY && y < boardY + boardH) {
        const c = Math.floor((x - boardX) / cellSize);
        const r = Math.floor((y - boardY) / cellSize);
        if (this.callbacks.onBoardTap) {
          this.callbacks.onBoardTap(r, c);
        }
        return;
      }

      // 2. Check tray hit
      const { trayX, trayY, trayW, trayH, trayInnerPad, traySlotSize, trayGap, trayCols } = this.layout;
      if (x >= trayX && x < trayX + trayW && y >= trayY && y < trayY + trayH) {
        const relX = x - (trayX + trayInnerPad);
        const relY = y - (trayY + trayInnerPad);
        if (relX < 0 || relY < 0) return;
        const col = Math.floor(relX / (traySlotSize + trayGap));
        const row = Math.floor(relY / (traySlotSize + trayGap));
        if (col < 0 || col >= trayCols || row < 0 || row >= this.layout.trayRows) return;
        const slotIdx = row * trayCols + col;
        const slots = this.board.getTraySlots();
        if (slotIdx < slots.length && this.callbacks.onTrayTap) {
          this.callbacks.onTrayTap(slots[slotIdx]);
        }
      }
    });
  }

  start() {
    if (this.rafId) return;
    this.lastTime = performance.now();
    const loop = (now) => {
      const dt = Math.min(0.05, (now - this.lastTime) / 1000);
      this.lastTime = now;
      this._update(now, dt);
      this._render(now);
      this.rafId = requestAnimationFrame(loop);
    };
    this.rafId = requestAnimationFrame(loop);
  }

  stop() {
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  _update(now, dt) {
    if (this.trayShakeT > 0) {
      this.trayShakeT = Math.max(0, this.trayShakeT - dt);
    }

    // Update flying gems
    for (let i = this.flights.length - 1; i >= 0; i--) {
      const f = this.flights[i];
      if (now < f.startTime) continue;

      const t = (now - f.startTime) / f.duration;
      if (!f.soundFired) {
        f.soundFired = true;
        if (this.callbacks.onBeadSound) {
          this.callbacks.onBeadSound(f.stepIndex, f.locks);
        }
      }

      if (t >= 1) {
        if (f.targetKey) {
          this.hiddenBoardCells.delete(f.targetKey);
          this.landingPops.push({ r: f.targetR, c: f.targetC, t: 0, duration: 0.24 });
          this._spawnSparkles(f.endX, f.endY, f.hex, 5);
        }
        if (f.triggersWin) {
          this.winSweepT = 0;
          if (this.callbacks.onWinVisualComplete) {
            setTimeout(() => this.callbacks.onWinVisualComplete(), 450);
          }
        }
        this.flights.splice(i, 1);
        this.staticDirty = true;
      }
    }

    // Update landing squash-and-stretch pops
    for (let i = this.landingPops.length - 1; i >= 0; i--) {
      this.landingPops[i].t += dt;
      if (this.landingPops[i].t >= this.landingPops[i].duration) {
        this.landingPops.splice(i, 1);
        this.staticDirty = true;
      }
    }

    // Update win shimmer sweep
    if (this.winSweepT >= 0) {
      this.winSweepT += dt * 1.15;
      if (this.winSweepT > 1.5) this.winSweepT = -1;
    }

    // Update pooled particles (backward swap-remove for zero GC)
    for (let i = this.activeParticles.length - 1; i >= 0; i--) {
      const p = this.activeParticles[i];
      p.life += dt;
      if (p.life >= p.maxLife) {
        p.active = false;
        const last = this.activeParticles.pop();
        if (i < this.activeParticles.length) this.activeParticles[i] = last;
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 120 * dt;
    }
  }

  _render(now) {
    if (!this.board || !this.theme) return;
    if (this.staticDirty) {
      this._renderStatic();
      this.staticDirty = false;
    }
    this._renderFx(now);
  }

  _renderStatic() {
    const ctx = this.staticCtx;
    const th = this.theme;
    const {
      boardX,
      boardY,
      boardW,
      boardH,
      cellSize,
      framePad,
      trayX,
      trayY,
      trayW,
      trayH,
      trayInnerPad,
      traySlotSize,
      trayGap,
      trayCols,
      trayRows
    } = this.layout;

    // Fill background
    ctx.fillStyle = th.bg;
    ctx.fillRect(0, 0, this.cssW, this.cssH);

    // Draw wooden/glass/velvet board card
    const fx = boardX - framePad;
    const fy = boardY - framePad;
    const fw = boardW + framePad * 2;
    const fh = boardH + framePad * 2;

    ctx.save();
    ctx.beginPath();
    ctx.roundRect(fx, fy, fw, fh, 20);
    ctx.fillStyle = th.boardFrame;
    ctx.fill();

    ctx.beginPath();
    ctx.roundRect(fx + 4, fy + 4, fw - 8, fh - 8, 16);
    ctx.fillStyle = th.boardBg;
    ctx.fill();
    ctx.restore();

    // Draw board cells
    for (let r = 0; r < this.board.height; r++) {
      for (let c = 0; c < this.board.width; c++) {
        const cell = this.board.cells[r][c];
        if (cell.state === 'empty-bg') continue;

        const px = Math.round(boardX + c * cellSize);
        const py = Math.round(boardY + r * cellSize);
        const key = `${r},${c}`;

        if (cell.state === 'open' || this.hiddenBoardCells.has(key)) {
          const sp = this.boardSprites.getSprite(this.board.palette[cell.targetColor], 'open');
          ctx.drawImage(sp, px, py, cellSize, cellSize);
        } else if (cell.state === 'covered') {
          const sp = this.boardSprites.getSprite(this.board.palette[cell.coverColor], 'covered');
          ctx.drawImage(sp, px, py, cellSize, cellSize);
        } else if (cell.state === 'locked') {
          const sp = this.boardSprites.getSprite(this.board.palette[cell.targetColor], 'locked');
          ctx.drawImage(sp, px, py, cellSize, cellSize);
        }
      }
    }

    // Draw bottom wooden/glass tray
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(trayX, trayY, trayW, trayH, 16);
    ctx.fillStyle = th.trayBg;
    ctx.fill();

    ctx.beginPath();
    ctx.roundRect(trayX + 3, trayY + 3, trayW - 6, trayH - 6, 13);
    ctx.fillStyle = th.trayWell;
    ctx.fill();
    ctx.restore();

    // Draw tray sockets + stored gems
    const slots = this.board.getTraySlots();
    const totalSlots = trayCols * trayRows;
    for (let i = 0; i < totalSlots; i++) {
      const r = Math.floor(i / trayCols);
      const c = i % trayCols;
      const sx = Math.round(trayX + trayInnerPad + c * (traySlotSize + trayGap));
      const sy = Math.round(trayY + trayInnerPad + r * (traySlotSize + trayGap));

      // Empty socket dimple
      ctx.beginPath();
      ctx.arc(sx + traySlotSize * 0.5, sy + traySlotSize * 0.5, traySlotSize * 0.36, 0, Math.PI * 2);
      ctx.fillStyle = th.traySlot;
      ctx.fill();

      if (i < slots.length) {
        const col = slots[i];
        const sp = this.traySprites.getSprite(this.board.palette[col], 'covered');
        ctx.drawImage(sp, sx, sy, traySlotSize, traySlotSize);
      }
    }
  }

  _renderFx(now) {
    const ctx = this.fxCtx;
    ctx.clearRect(0, 0, this.cssW, this.cssH);

    // 1. Subtle ready-to-place halo on tray gems whose color has open sockets
    const slots = this.board.getTraySlots();
    const pulse = 0.55 + 0.45 * Math.sin(now * 0.006);
    const { trayX, trayY, trayInnerPad, traySlotSize, trayGap, trayCols } = this.layout;
    const shakeX = this.trayShakeT > 0 ? Math.sin(this.trayShakeT * 52) * 5 : 0;

    if (shakeX !== 0) {
      ctx.save();
      ctx.strokeStyle = this.theme.accent;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.roundRect(trayX + shakeX, trayY, this.layout.trayW, this.layout.trayH, 16);
      ctx.stroke();
      ctx.restore();
    }

    for (let i = 0; i < slots.length; i++) {
      const col = slots[i];
      if (this.board.openCounts[col] > 0) {
        const r = Math.floor(i / trayCols);
        const c = i % trayCols;
        const cx = trayX + trayInnerPad + c * (traySlotSize + trayGap) + traySlotSize * 0.5;
        const cy = trayY + trayInnerPad + r * (traySlotSize + trayGap) + traySlotSize * 0.5;
        ctx.beginPath();
        ctx.arc(cx, cy, traySlotSize * 0.48, 0, Math.PI * 2);
        ctx.strokeStyle = this.theme.readyHalo;
        ctx.globalAlpha = 0.4 + pulse * 0.5;
        ctx.lineWidth = 2;
        ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;

    // 2. Active Hint highlight
    if (this.activeHint) {
      const hPulse = 0.5 + 0.5 * Math.sin((now - this.activeHint.startedAt) * 0.008);
      ctx.save();
      ctx.strokeStyle = this.theme.hintColor;
      ctx.lineWidth = 2.5;
      ctx.globalAlpha = 0.55 + hPulse * 0.45;

      if (this.activeHint.type === 'cluster') {
        const cl = this.board.clusters[this.activeHint.clusterId];
        if (cl && !this.board.liftedIds.has(cl.id)) {
          for (const [r, c] of cl.cells) {
            const px = this.layout.boardX + c * this.layout.cellSize;
            const py = this.layout.boardY + r * this.layout.cellSize;
            ctx.beginPath();
            ctx.roundRect(px + 1, py + 1, this.layout.cellSize - 2, this.layout.cellSize - 2, 6);
            ctx.stroke();
          }
        }
      } else if (this.activeHint.type === 'tray') {
        for (let i = 0; i < slots.length; i++) {
          if (slots[i] === this.activeHint.color) {
            const r = Math.floor(i / trayCols);
            const c = i % trayCols;
            const cx = trayX + trayInnerPad + c * (traySlotSize + trayGap) + traySlotSize * 0.5;
            const cy = trayY + trayInnerPad + r * (traySlotSize + trayGap) + traySlotSize * 0.5;
            ctx.beginPath();
            ctx.arc(cx, cy, traySlotSize * 0.56, 0, Math.PI * 2);
            ctx.stroke();
          }
        }
      }
      ctx.restore();
    }

    // 3. Landing squash-and-stretch pops (center-anchored!)
    const cs = this.layout.cellSize;
    for (let i = 0; i < this.landingPops.length; i++) {
      const pop = this.landingPops[i];
      const cell = this.board.cells[pop.r][pop.c];
      if (cell.state !== 'locked') continue;
      const p = Math.min(1, pop.t / pop.duration);
      const s = 0.72 + 0.28 * easeOutBack(p);
      const center = this._boardCellCenter(pop.r, pop.c);
      const sp = this.boardSprites.getSprite(this.board.palette[cell.targetColor], 'locked');
      ctx.save();
      ctx.translate(center.x, center.y);
      ctx.scale(s, s);
      ctx.drawImage(sp, -cs * 0.5, -cs * 0.5, cs, cs);
      ctx.restore();
    }

    // 4. Flying Bezier gem cascades with soft trail
    for (let i = 0; i < this.flights.length; i++) {
      const f = this.flights[i];
      if (now < f.startTime) continue;
      const rawT = Math.min(1, (now - f.startTime) / f.duration);
      const t = easeOutCubic(rawT);
      const inv = 1 - t;
      const x = inv * inv * f.startX + 2 * inv * t * f.ctrlX + t * t * f.endX;
      const y = inv * inv * f.startY + 2 * inv * t * f.ctrlY + t * t * f.endY;

      // Soft glowing tail dot slightly behind the gem
      const tailT = Math.max(0, t - 0.12);
      const tInv = 1 - tailT;
      const tx = tInv * tInv * f.startX + 2 * tInv * tailT * f.ctrlX + tailT * tailT * f.endX;
      const ty = tInv * tInv * f.startY + 2 * tInv * tailT * f.ctrlY + tailT * tailT * f.endY;

      ctx.save();
      ctx.strokeStyle = f.hex;
      ctx.globalAlpha = 0.35 * (1 - rawT * 0.5);
      ctx.lineWidth = Math.max(2, cs * 0.24);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(tx, ty);
      ctx.lineTo(x, y);
      ctx.stroke();
      ctx.restore();

      const scale = 1 + Math.sin(rawT * Math.PI) * 0.22;
      const drawSize = cs * scale;
      const sp = this.boardSprites.getSprite(f.hex, f.locks ? 'locked' : 'covered');
      ctx.drawImage(sp, x - drawSize * 0.5, y - drawSize * 0.5, drawSize, drawSize);
    }

    // 5. Pooled particles
    for (let i = 0; i < this.activeParticles.length; i++) {
      const p = this.activeParticles[i];
      const alpha = 1 - p.life / p.maxLife;
      ctx.globalAlpha = alpha;
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size * alpha, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    // 6. Victory shimmer sweep across the completed mosaic
    if (this.winSweepT >= 0 && this.winSweepT <= 1.2) {
      const { boardX, boardY, boardW, boardH } = this.layout;
      const sweepPos = -0.3 + this.winSweepT * 1.6;
      const gx0 = boardX + (sweepPos - 0.2) * boardW;
      const gx1 = boardX + (sweepPos + 0.2) * boardW;

      ctx.save();
      ctx.beginPath();
      ctx.roundRect(boardX, boardY, boardW, boardH, 12);
      ctx.clip();
      const grad = ctx.createLinearGradient(gx0, boardY, gx1, boardY + boardH);
      grad.addColorStop(0, 'rgba(255,255,255,0)');
      grad.addColorStop(0.5, 'rgba(255,255,255,0.52)');
      grad.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = grad;
      ctx.fillRect(boardX, boardY, boardW, boardH);
      ctx.restore();
    }
  }
}
