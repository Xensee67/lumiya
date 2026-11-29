import { SpriteCache } from './sprites.js';

/**
 * Lumiya v1.1 «Живой кристалл» High-FPS Render-on-Demand Canvas 2D Renderer
 * - True 60-120 FPS render-on-demand: sleeps rAF completely when idle or when game screen is hidden (0% GPU)
 * - Incremental dirty-cell redraw (`redrawBoardCell`, `redrawTray`) — zero full-board repaints on landings
 * - Snappy 18-22ms cascade stagger with glowing comet trail & spring squash-and-stretch landing
 * - Full pointer agency: tap board cluster -> tray, drag/tap tray color -> open target zone,
 *   drag board cluster -> open matching target zone with «Точно!» / «Отлично!» callout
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
    this.isScreenVisible = false;

    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.cssW = 0;
    this.cssH = 0;

    this.layout = {
      boardX: 0,
      boardY: 0,
      boardW: 0,
      boardH: 0,
      cellSize: 20,
      framePad: 12,
      trayX: 0,
      trayY: 0,
      trayW: 0,
      trayH: 0,
      trayCols: 15,
      trayRows: 3,
      traySlotSize: 18,
      trayGap: 3,
      trayInnerPad: 10
    };

    this.boardSprites = new SpriteCache();
    this.traySprites = new SpriteCache();

    // Presentation-layer state
    this.flights = [];
    this.landingPops = [];
    this.bounceBacks = []; // Smooth wrong-color bounce animations
    this.callouts = []; // Floating «Точно!» / «Отлично!» badges
    this.hiddenBoardCells = new Set();
    this.selectedTrayColor = null; // Tap-tray-then-tap-target selection
    this.activeHint = null;
    this.winSweepT = -1;
    this.trayShakeT = 0;

    // Interactive drag state
    this.dragState = null; // { pointerId, source: 'tray'|'cluster', color, clusterId?, startR?, startC?, startX, startY, curX, curY, dragging }

    // Zero-GC pooled particle array
    this.particlePool = [];
    for (let i = 0; i < 160; i++) {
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
    this.dirtyCells = [];
    this.trayDirty = false;
    this.rafId = null;
    this.lastTime = 0;

    this._bindPointer();
  }

  setVisible(visible) {
    this.isScreenVisible = Boolean(visible);
    if (!this.isScreenVisible) {
      this.stop();
    } else {
      this.staticDirty = true;
      this.wake();
    }
  }

  setConfig({ theme, gemCut, reducedMotion }) {
    if (theme) this.theme = theme;
    if (gemCut) this.gemCut = gemCut;
    if (typeof reducedMotion === 'boolean') this.reducedMotion = reducedMotion;
    this._rebuildSprites();
    this.staticDirty = true;
    if (this.isScreenVisible) {
      this._renderStatic();
      this.staticDirty = false;
      this.wake();
    }
  }

  setBoard(board) {
    this.board = board;
    this.flights.length = 0;
    this.landingPops.length = 0;
    this.bounceBacks.length = 0;
    this.callouts.length = 0;
    this.hiddenBoardCells.clear();
    this.selectedTrayColor = null;
    this.activeHint = null;
    this.dragState = null;
    this.winSweepT = -1;
    this.trayShakeT = 0;
    this.dirtyCells.length = 0;
    this.trayDirty = false;
    this._clearParticles();
    this._computeLayout();
    this._rebuildSprites();
    this.staticDirty = true;
    if (this.isScreenVisible) this.wake();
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
    if (this.isScreenVisible) this.wake();
  }

  _computeLayout() {
    if (!this.board || this.cssW <= 0 || this.cssH <= 0) return;

    const padX = 12;
    const topPad = 6;
    const bottomPad = 8;
    const gapBetween = 12;

    const trayCols = 15;
    const trayRows = this.board.trayCapacity > 45 ? 4 : 3;
    const maxTrayW = Math.min(this.cssW - padX * 2, 428);
    const trayInnerPad = 9;
    const trayGap = 3;
    const traySlotSize = Math.floor((maxTrayW - trayInnerPad * 2 - trayGap * (trayCols - 1)) / trayCols);
    const trayW = traySlotSize * trayCols + trayGap * (trayCols - 1) + trayInnerPad * 2;
    const trayH = traySlotSize * trayRows + trayGap * (trayRows - 1) + trayInnerPad * 2;
    const trayX = Math.floor((this.cssW - trayW) / 2);
    const trayY = Math.floor(this.cssH - bottomPad - trayH);

    const availBoardW = Math.min(this.cssW - padX * 2, 444);
    const availBoardH = Math.max(120, trayY - gapBetween - topPad);
    const framePad = 12;

    const cellW = Math.floor((availBoardW - framePad * 2) / this.board.width);
    const cellH = Math.floor((availBoardH - framePad * 2) / this.board.height);
    const cellSize = Math.max(8, Math.min(cellW, cellH, 36));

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

  _pointToBoardCell(x, y) {
    const { boardX, boardY, boardW, boardH, cellSize } = this.layout;
    if (x < boardX || x >= boardX + boardW || y < boardY || y >= boardY + boardH) return null;
    const c = Math.floor((x - boardX) / cellSize);
    const r = Math.floor((y - boardY) / cellSize);
    if (r < 0 || r >= this.board.height || c < 0 || c >= this.board.width) return null;
    return { r, c };
  }

  _pointToTrayColor(x, y) {
    const { trayX, trayY, trayW, trayH, trayInnerPad, traySlotSize, trayGap, trayCols, trayRows } = this.layout;
    if (x < trayX || x >= trayX + trayW || y < trayY || y >= trayY + trayH) return null;
    const relX = x - (trayX + trayInnerPad);
    const relY = y - (trayY + trayInnerPad);
    if (relX < 0 || relY < 0) return null;
    const col = Math.floor(relX / (traySlotSize + trayGap));
    const row = Math.floor(relY / (traySlotSize + trayGap));
    if (col < 0 || col >= trayCols || row < 0 || row >= trayRows) return null;
    const slotIdx = row * trayCols + col;
    const slots = this.board.getTraySlots();
    if (slotIdx < slots.length) {
      return { color: slots[slotIdx], slotIdx };
    }
    return { color: -1, slotIdx };
  }

  clearTraySelection() {
    if (this.selectedTrayColor !== null) {
      this.selectedTrayColor = null;
      this.wake();
    }
  }

  triggerBounceBack(color, fromX, fromY, toX, toY) {
    if (this.reducedMotion) return;
    this.bounceBacks.push({
      hex: this.board.palette[color],
      startX: fromX,
      startY: fromY,
      endX: toX,
      endY: toY,
      t: 0,
      duration: 0.24
    });
    this.wake();
  }

  triggerMoveAnimation(result) {
    this.activeHint = null;
    if (!result || !result.ok) {
      if (result && result.reason === 'tray-full') {
        this.trayShakeT = 0.34;
        this.wake();
      }
      return;
    }

    if (result.action === 'undo' || result.action === 'extra-row') {
      this.flights.length = 0;
      this.hiddenBoardCells.clear();
      this.selectedTrayColor = null;
      this._computeLayout();
      this._rebuildSprites();
      this.staticDirty = true;
      this.wake();
      return;
    }

    // Clear tray selection if selected color is now depleted
    if (this.selectedTrayColor !== null && this.board.trayCounts[this.selectedTrayColor] <= 0) {
      this.selectedTrayColor = null;
    }

    // Spawn floating callout («Точно!» / «Отлично!») for direct board-to-target drags
    if (result.callout && result.calloutCell && !this.reducedMotion) {
      const pos = this._boardCellCenter(result.calloutCell.r, result.calloutCell.c);
      this.callouts.push({
        text: result.callout,
        x: Math.max(64, Math.min(this.cssW - 64, pos.x)),
        y: Math.max(36, pos.y - 14),
        t: 0,
        duration: 0.85
      });
    }

    // Queue incremental redraws for uncovered cells & tray
    if (result.uncoveredCells) {
      for (const cell of result.uncoveredCells) {
        this.dirtyCells.push(cell);
      }
    }
    this.trayDirty = true;

    const flights = result.flights || [];
    if (this.reducedMotion || flights.length === 0) {
      this.staticDirty = true;
      if (result.completed) {
        this.winSweepT = 0;
        if (this.callbacks.onWinVisualComplete) this.callbacks.onWinVisualComplete();
      }
      this.wake();
      return;
    }

    const now = performance.now();
    // Snappy 18-22ms cascade stagger
    const staggerMs = flights.length > 14 ? 18 : 22;
    const baseDuration = 235;
    const traySlots = this.board.getTraySlots();
    let trayCursor = Math.max(0, traySlots.length - flights.filter((f) => f.to.type === 'tray').length);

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
        this.dirtyCells.push({ r: f.to.r, c: f.to.c });
      } else {
        const slotIdx = Math.min(this.board.trayCapacity - 1, trayCursor++);
        endPos = this._traySlotCenter(slotIdx);
      }

      const midX = (startPos.x + endPos.x) * 0.5;
      const dx = endPos.x - startPos.x;
      const arcSign = idx % 2 === 0 ? -1 : 1;
      const ctrlX = midX + arcSign * Math.min(40, Math.abs(dx) * 0.22 + 14);
      const ctrlY = Math.min(startPos.y, endPos.y) - 22;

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

    this.wake();
  }

  setHint(hint) {
    this.activeHint = hint ? { ...hint, startedAt: performance.now() } : null;
    this.wake();
  }

  _spawnSparkles(x, y, hex, count = 5) {
    if (this.reducedMotion) return;
    for (let i = 0; i < count; i++) {
      const p = this.particlePool.find((item) => !item.active);
      if (!p) break;
      const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.5;
      const speed = 34 + Math.random() * 54;
      p.active = true;
      p.x = x;
      p.y = y;
      p.vx = Math.cos(angle) * speed;
      p.vy = Math.sin(angle) * speed - 14;
      p.life = 0;
      p.maxLife = 0.24 + Math.random() * 0.18;
      p.size = 2 + Math.random() * 2.2;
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

  // ============================================================================
  // Interactive Pointer Handling (Tap & Drag with True Placement Agency)
  // ============================================================================

  _bindPointer() {
    this.fxCanvas.addEventListener('pointerdown', (ev) => {
      ev.preventDefault();
      if (!this.board || this.board.completed) return;

      const rect = this.fxCanvas.getBoundingClientRect();
      const x = ev.clientX - rect.left;
      const y = ev.clientY - rect.top;

      // 1. Check tray press
      const trayHit = this._pointToTrayColor(x, y);
      if (trayHit && trayHit.color >= 0) {
        this.dragState = {
          pointerId: ev.pointerId,
          source: 'tray',
          color: trayHit.color,
          startX: x,
          startY: y,
          curX: x,
          curY: y,
          dragging: false
        };
        try {
          this.fxCanvas.setPointerCapture(ev.pointerId);
        } catch (_) {}
        return;
      }

      // 2. Check board press
      const boardHit = this._pointToBoardCell(x, y);
      if (boardHit) {
        const cell = this.board.cells[boardHit.r][boardHit.c];

        // If a tray color is currently selected and user taps an open target cell -> place there!
        if (this.selectedTrayColor !== null && cell.state === 'open') {
          const selColor = this.selectedTrayColor;
          const ok = this.callbacks.onTrayPlaceAt ? this.callbacks.onTrayPlaceAt(selColor, boardHit.r, boardHit.c) : false;
          if (!ok) {
            const fromPos = this._boardCellCenter(boardHit.r, boardHit.c);
            const toPos = this._findTrayColorCenter(selColor);
            this.triggerBounceBack(selColor, fromPos.x, fromPos.y, toPos.x, toPos.y);
          }
          return;
        }

        // If pressing a covered cluster, start potential drag (to target) or tap (to tray)
        if (cell.state === 'covered' && cell.clusterId !== -1) {
          this.dragState = {
            pointerId: ev.pointerId,
            source: 'cluster',
            clusterId: cell.clusterId,
            color: cell.coverColor,
            startR: boardHit.r,
            startC: boardHit.c,
            startX: x,
            startY: y,
            curX: x,
            curY: y,
            dragging: false
          };
          try {
            this.fxCanvas.setPointerCapture(ev.pointerId);
          } catch (_) {}
          return;
        }
      }

      // Clicking outside clears tray selection
      this.clearTraySelection();
    });

    this.fxCanvas.addEventListener('pointermove', (ev) => {
      if (!this.dragState || ev.pointerId !== this.dragState.pointerId) return;
      const rect = this.fxCanvas.getBoundingClientRect();
      const x = ev.clientX - rect.left;
      const y = ev.clientY - rect.top;
      this.dragState.curX = x;
      this.dragState.curY = y;

      const dist = Math.hypot(x - this.dragState.startX, y - this.dragState.startY);
      if (!this.dragState.dragging && dist > (this.dragState.source === 'tray' ? 8 : 12)) {
        this.dragState.dragging = true;
        if (this.dragState.source === 'tray') {
          this.selectedTrayColor = this.dragState.color;
        }
        this.wake();
      } else if (this.dragState.dragging) {
        this.wake();
      }
    });

    const finishDrag = (ev, cancelled = false) => {
      if (!this.dragState || ev.pointerId !== this.dragState.pointerId) return;
      const ds = this.dragState;
      this.dragState = null;

      try {
        this.fxCanvas.releasePointerCapture(ev.pointerId);
      } catch (_) {}

      if (cancelled || !this.board) {
        this.wake();
        return;
      }

      const rect = this.fxCanvas.getBoundingClientRect();
      const x = ev.clientX - rect.left;
      const y = ev.clientY - rect.top;

      if (ds.source === 'tray') {
        if (!ds.dragging) {
          // Simple tap on tray color: toggle selection for tap-tray -> tap-target placement
          if (this.selectedTrayColor === ds.color) {
            this.selectedTrayColor = null;
          } else {
            this.selectedTrayColor = ds.color;
            if (this.callbacks.onTraySelect) this.callbacks.onTraySelect(ds.color);
          }
          this.wake();
          return;
        }

        // Dragged from tray: sample slightly above finger (-24px) where ghost sits
        const dropY = y - 24;
        const hit = this._pointToBoardCell(x, dropY) || this._pointToBoardCell(x, y);
        if (hit && this.callbacks.onTrayPlaceAt) {
          const ok = this.callbacks.onTrayPlaceAt(ds.color, hit.r, hit.c);
          if (!ok) {
            const toPos = this._findTrayColorCenter(ds.color);
            this.triggerBounceBack(ds.color, x, dropY, toPos.x, toPos.y);
          }
        } else {
          const toPos = this._findTrayColorCenter(ds.color);
          this.triggerBounceBack(ds.color, x, dropY, toPos.x, toPos.y);
        }
        this.wake();
        return;
      }

      if (ds.source === 'cluster') {
        if (!ds.dragging) {
          // Simple tap on board cluster -> lift to tray (NO auto-teleport!)
          this.selectedTrayColor = null;
          if (this.callbacks.onBoardTap) {
            this.callbacks.onBoardTap(ds.startR, ds.startC);
          }
          this.wake();
          return;
        }

        // Dragged board cluster: check if dropped onto tray area -> send to tray
        const trayHit = this._pointToTrayColor(x, y);
        if (trayHit) {
          if (this.callbacks.onBoardTap) this.callbacks.onBoardTap(ds.startR, ds.startC);
          this.wake();
          return;
        }

        // Check if dropped onto an open target zone on the board -> direct placement!
        const dropY = y - 20;
        const hit = this._pointToBoardCell(x, dropY) || this._pointToBoardCell(x, y);
        if (hit && this.callbacks.onClusterDragToTarget) {
          const ok = this.callbacks.onClusterDragToTarget(ds.clusterId, hit.r, hit.c);
          if (!ok) {
            const backPos = this._boardCellCenter(ds.startR, ds.startC);
            this.triggerBounceBack(ds.color, x, dropY, backPos.x, backPos.y);
          }
        } else {
          const backPos = this._boardCellCenter(ds.startR, ds.startC);
          this.triggerBounceBack(ds.color, x, dropY, backPos.x, backPos.y);
        }
        this.wake();
      }
    };

    this.fxCanvas.addEventListener('pointerup', (ev) => finishDrag(ev, false));
    this.fxCanvas.addEventListener('pointercancel', (ev) => finishDrag(ev, true));
  }

  // ============================================================================
  // Render-on-Demand Loop (Sleeps at 0% GPU When Idle)
  // ============================================================================

  _hasActiveFx() {
    if (!this.board || !this.isScreenVisible) return false;
    return (
      this.staticDirty ||
      this.dirtyCells.length > 0 ||
      this.trayDirty ||
      this.flights.length > 0 ||
      this.landingPops.length > 0 ||
      this.bounceBacks.length > 0 ||
      this.callouts.length > 0 ||
      this.activeParticles.length > 0 ||
      this.activeHint !== null ||
      this.selectedTrayColor !== null ||
      (this.dragState !== null && this.dragState.dragging) ||
      this.winSweepT >= 0 ||
      this.trayShakeT > 0
    );
  }

  wake() {
    if (!this.isScreenVisible) return;
    if (this.rafId) return;
    this.lastTime = performance.now();
    const loop = (now) => {
      this.rafId = null;
      if (!this.isScreenVisible) return;
      const dt = Math.min(0.05, Math.max(0.001, (now - this.lastTime) / 1000));
      this.lastTime = now;
      this._update(now, dt);
      this._render(now);
      if (this._hasActiveFx()) {
        this.rafId = requestAnimationFrame(loop);
      }
    };
    this.rafId = requestAnimationFrame(loop);
  }

  start() {
    this.setVisible(true);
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
          this.dirtyCells.push({ r: f.targetR, c: f.targetC });
          this.landingPops.push({ r: f.targetR, c: f.targetC, t: 0, duration: 0.2 });
          this._spawnSparkles(f.endX, f.endY, f.hex, 5);
        } else {
          this.trayDirty = true;
        }
        if (f.triggersWin) {
          this.winSweepT = 0;
          if (this.callbacks.onWinVisualComplete) {
            setTimeout(() => this.callbacks.onWinVisualComplete(), 420);
          }
        }
        this.flights.splice(i, 1);
      }
    }

    // Update landing pops
    for (let i = this.landingPops.length - 1; i >= 0; i--) {
      this.landingPops[i].t += dt;
      if (this.landingPops[i].t >= this.landingPops[i].duration) {
        this.landingPops.splice(i, 1);
      }
    }

    // Update bounce-backs
    for (let i = this.bounceBacks.length - 1; i >= 0; i--) {
      this.bounceBacks[i].t += dt;
      if (this.bounceBacks[i].t >= this.bounceBacks[i].duration) {
        this.bounceBacks.splice(i, 1);
      }
    }

    // Update floating callouts
    for (let i = this.callouts.length - 1; i >= 0; i--) {
      this.callouts[i].t += dt;
      if (this.callouts[i].t >= this.callouts[i].duration) {
        this.callouts.splice(i, 1);
      }
    }

    // Update win shimmer sweep
    if (this.winSweepT >= 0) {
      this.winSweepT += dt * 1.25;
      if (this.winSweepT > 1.4) this.winSweepT = -1;
    }

    // Update pooled particles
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
      p.vy += 140 * dt;
    }
  }

  _render(now) {
    if (!this.board || !this.theme) return;

    if (this.staticDirty) {
      this._renderStatic();
      this.staticDirty = false;
      this.dirtyCells.length = 0;
      this.trayDirty = false;
    } else {
      if (this.dirtyCells.length > 0) {
        for (let i = 0; i < this.dirtyCells.length; i++) {
          this.redrawBoardCell(this.dirtyCells[i].r, this.dirtyCells[i].c);
        }
        this.dirtyCells.length = 0;
      }
      if (this.trayDirty) {
        this._renderTrayStatic();
        this.trayDirty = false;
      }
    }

    this._renderFx(now);
  }

  /**
   * Incremental single-cell redraw on the static layer — avoids full board repaints on every gem landing!
   */
  redrawBoardCell(r, c) {
    if (!this.board || !this.theme) return;
    const cell = this.board.cells[r][c];
    if (cell.state === 'empty-bg') return;

    const ctx = this.staticCtx;
    const { boardX, boardY, cellSize } = this.layout;
    const px = Math.round(boardX + c * cellSize);
    const py = Math.round(boardY + r * cellSize);

    // Clear cell area with board background + silhouette plate
    ctx.fillStyle = this.theme.boardBg;
    ctx.fillRect(px, py, cellSize, cellSize);
    ctx.fillStyle = this.theme.silhouette;
    ctx.beginPath();
    ctx.roundRect(px, py, cellSize, cellSize, Math.max(2, cellSize * 0.22));
    ctx.fill();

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

  _renderStatic() {
    const ctx = this.staticCtx;
    const th = this.theme;
    const { boardX, boardY, boardW, boardH, cellSize, framePad } = this.layout;

    // Fill background
    ctx.fillStyle = th.bg;
    ctx.fillRect(0, 0, this.cssW, this.cssH);

    // Sculpted board frame with subtle top-left bevel highlight
    const fx = boardX - framePad;
    const fy = boardY - framePad;
    const fw = boardW + framePad * 2;
    const fh = boardH + framePad * 2;

    ctx.save();
    const frameGrad = ctx.createLinearGradient(fx, fy, fx + fw, fy + fh);
    frameGrad.addColorStop(0, th.boardFrameLight || th.boardFrame);
    frameGrad.addColorStop(1, th.boardFrame);
    ctx.beginPath();
    ctx.roundRect(fx, fy, fw, fh, 20);
    ctx.fillStyle = frameGrad;
    ctx.fill();

    ctx.beginPath();
    ctx.roundRect(fx + 4, fy + 4, fw - 8, fh - 8, 16);
    ctx.fillStyle = th.boardBg;
    ctx.fill();
    ctx.restore();

    // Crisp dark silhouette halo behind the entire pixel-art shape
    ctx.save();
    ctx.fillStyle = th.silhouette;
    const silExpand = Math.max(1.5, cellSize * 0.08);
    const silRadius = Math.max(3, cellSize * 0.28);
    for (let r = 0; r < this.board.height; r++) {
      for (let c = 0; c < this.board.width; c++) {
        if (this.board.cells[r][c].state === 'empty-bg') continue;
        const px = Math.round(boardX + c * cellSize);
        const py = Math.round(boardY + r * cellSize);
        ctx.beginPath();
        ctx.roundRect(px - silExpand, py - silExpand, cellSize + silExpand * 2, cellSize + silExpand * 2, silRadius);
        ctx.fill();
      }
    }
    ctx.restore();

    // Draw all active board cells
    for (let r = 0; r < this.board.height; r++) {
      for (let c = 0; c < this.board.width; c++) {
        if (this.board.cells[r][c].state === 'empty-bg') continue;
        this.redrawBoardCell(r, c);
      }
    }

    this._renderTrayStatic();
  }

  _renderTrayStatic() {
    const ctx = this.staticCtx;
    const th = this.theme;
    const { trayX, trayY, trayW, trayH, trayInnerPad, traySlotSize, trayGap, trayCols, trayRows } = this.layout;

    // Clear tray region cleanly
    ctx.fillStyle = th.bg;
    ctx.fillRect(trayX - 2, trayY - 2, trayW + 4, trayH + 4);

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

    const slots = this.board.getTraySlots();
    const totalSlots = trayCols * trayRows;
    const slotR = Math.max(3, traySlotSize * 0.24);

    for (let i = 0; i < totalSlots; i++) {
      const r = Math.floor(i / trayCols);
      const c = i % trayCols;
      const sx = Math.round(trayX + trayInnerPad + c * (traySlotSize + trayGap));
      const sy = Math.round(trayY + trayInnerPad + r * (traySlotSize + trayGap));

      ctx.beginPath();
      ctx.roundRect(sx + 1, sy + 1, traySlotSize - 2, traySlotSize - 2, slotR);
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

    const slots = this.board.getTraySlots();
    const { trayX, trayY, trayInnerPad, traySlotSize, trayGap, trayCols, boardX, boardY, cellSize } = this.layout;

    // 1. Tray shake feedback when full
    if (this.trayShakeT > 0) {
      const shakeX = Math.sin(this.trayShakeT * 52) * 5;
      ctx.save();
      ctx.strokeStyle = this.theme.accent;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.roundRect(trayX + shakeX, trayY, this.layout.trayW, this.layout.trayH, 16);
      ctx.stroke();
      ctx.restore();
    }

    // 2. Highlight selected tray color + matching open target zones on board
    const activeColor =
      this.dragState && this.dragState.dragging ? this.dragState.color : this.selectedTrayColor;

    if (activeColor !== null) {
      const pulse = 0.55 + 0.45 * Math.sin(now * 0.008);
      ctx.save();
      // Highlight matching open sockets on the board so the player sees valid target zones clearly
      ctx.strokeStyle = this.theme.selectHalo;
      ctx.lineWidth = 2.2;
      ctx.globalAlpha = 0.45 + pulse * 0.48;
      for (let r = 0; r < this.board.height; r++) {
        for (let c = 0; c < this.board.width; c++) {
          const cell = this.board.cells[r][c];
          if (cell.state === 'open' && cell.targetColor === activeColor) {
            const px = boardX + c * cellSize;
            const py = boardY + r * cellSize;
            ctx.beginPath();
            ctx.roundRect(px + 1, py + 1, cellSize - 2, cellSize - 2, cellSize * 0.24);
            ctx.stroke();
          }
        }
      }

      // Highlight selected color slots in tray
      if (this.selectedTrayColor !== null) {
        ctx.strokeStyle = this.theme.readyHalo;
        ctx.lineWidth = 2.2;
        ctx.globalAlpha = 0.65 + pulse * 0.35;
        for (let i = 0; i < slots.length; i++) {
          if (slots[i] === this.selectedTrayColor) {
            const r = Math.floor(i / trayCols);
            const c = i % trayCols;
            const sx = trayX + trayInnerPad + c * (traySlotSize + trayGap);
            const sy = trayY + trayInnerPad + r * (traySlotSize + trayGap);
            ctx.beginPath();
            ctx.roundRect(sx - 1, sy - 1, traySlotSize + 2, traySlotSize + 2, traySlotSize * 0.28);
            ctx.stroke();
          }
        }
      }
      ctx.restore();
    }

    // 3. Active Hint highlight
    if (this.activeHint) {
      const hPulse = 0.5 + 0.5 * Math.sin((now - this.activeHint.startedAt) * 0.009);
      ctx.save();
      ctx.strokeStyle = this.theme.hintColor;
      ctx.lineWidth = 2.6;
      ctx.globalAlpha = 0.55 + hPulse * 0.45;

      if (this.activeHint.type === 'cluster') {
        const cl = this.board.clusters[this.activeHint.clusterId];
        if (cl && !this.board.liftedIds.has(cl.id)) {
          for (const [r, c] of cl.cells) {
            const px = boardX + c * cellSize;
            const py = boardY + r * cellSize;
            ctx.beginPath();
            ctx.roundRect(px + 1, py + 1, cellSize - 2, cellSize - 2, cellSize * 0.24);
            ctx.stroke();
          }
        }
      } else if (this.activeHint.type === 'tray') {
        for (let i = 0; i < slots.length; i++) {
          if (slots[i] === this.activeHint.color) {
            const r = Math.floor(i / trayCols);
            const c = i % trayCols;
            const sx = trayX + trayInnerPad + c * (traySlotSize + trayGap);
            const sy = trayY + trayInnerPad + r * (traySlotSize + trayGap);
            ctx.beginPath();
            ctx.roundRect(sx - 1.5, sy - 1.5, traySlotSize + 3, traySlotSize + 3, traySlotSize * 0.28);
            ctx.stroke();
          }
        }
      }
      ctx.restore();
    }

    // 4. Landing squash-and-stretch pops
    for (let i = 0; i < this.landingPops.length; i++) {
      const pop = this.landingPops[i];
      const cell = this.board.cells[pop.r][pop.c];
      if (cell.state !== 'locked') continue;
      const p = Math.min(1, pop.t / pop.duration);
      const s = 0.74 + 0.26 * easeOutBack(p);
      const center = this._boardCellCenter(pop.r, pop.c);
      const sp = this.boardSprites.getSprite(this.board.palette[cell.targetColor], 'locked');
      ctx.save();
      ctx.translate(center.x, center.y);
      ctx.scale(s, s);
      ctx.drawImage(sp, -cellSize * 0.5, -cellSize * 0.5, cellSize, cellSize);
      ctx.restore();
    }

    // 5. Snappy Bezier flying gem cascades with comet trail
    for (let i = 0; i < this.flights.length; i++) {
      const f = this.flights[i];
      if (now < f.startTime) continue;
      const rawT = Math.min(1, (now - f.startTime) / f.duration);
      const t = easeOutCubic(rawT);
      const inv = 1 - t;
      const x = inv * inv * f.startX + 2 * inv * t * f.ctrlX + t * t * f.endX;
      const y = inv * inv * f.startY + 2 * inv * t * f.ctrlY + t * t * f.endY;

      const tailT = Math.max(0, t - 0.14);
      const tInv = 1 - tailT;
      const tx = tInv * tInv * f.startX + 2 * tInv * tailT * f.ctrlX + tailT * tailT * f.endX;
      const ty = tInv * tInv * f.startY + 2 * tInv * tailT * f.ctrlY + tailT * tailT * f.endY;

      ctx.save();
      ctx.strokeStyle = f.hex;
      ctx.globalAlpha = 0.42 * (1 - rawT * 0.5);
      ctx.lineWidth = Math.max(2.5, cellSize * 0.28);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(tx, ty);
      ctx.lineTo(x, y);
      ctx.stroke();
      ctx.restore();

      const scale = 1 + Math.sin(rawT * Math.PI) * 0.24;
      const drawSize = cellSize * scale;
      const sp = this.boardSprites.getSprite(f.hex, f.locks ? 'locked' : 'covered');
      ctx.drawImage(sp, x - drawSize * 0.5, y - drawSize * 0.5, drawSize, drawSize);
    }

    // 6. Wrong-color bounce-back animations
    for (let i = 0; i < this.bounceBacks.length; i++) {
      const b = this.bounceBacks[i];
      const t = easeOutCubic(Math.min(1, b.t / b.duration));
      const x = b.startX + (b.endX - b.startX) * t;
      const y = b.startY + (b.endY - b.startY) * t - Math.sin(t * Math.PI) * 18;
      const drawSize = cellSize * 1.15;
      const sp = this.boardSprites.getSprite(b.hex, 'covered');
      ctx.drawImage(sp, x - drawSize * 0.5, y - drawSize * 0.5, drawSize, drawSize);
    }

    // 7. Active Drag Ghost (plump floating jewel stack under finger)
    if (this.dragState && this.dragState.dragging) {
      const ds = this.dragState;
      const gx = ds.curX;
      const gy = ds.curY - (ds.source === 'tray' ? 24 : 20);
      const count =
        ds.source === 'tray'
          ? this.board.trayCounts[ds.color]
          : this.board.clusters[ds.clusterId].cells.length;
      const hex = this.board.palette[ds.color];
      const ghostSize = Math.max(28, cellSize * 1.35);
      const sp = this.boardSprites.getSprite(hex, 'locked');

      ctx.save();
      ctx.shadowColor = 'rgba(0,0,0,0.32)';
      ctx.shadowBlur = 14;
      ctx.shadowOffsetY = 6;
      // Draw a mini 2-gem fanned stack if count > 1
      if (count > 1) {
        ctx.globalAlpha = 0.72;
        ctx.drawImage(sp, gx - ghostSize * 0.65, gy - ghostSize * 0.4, ghostSize * 0.9, ghostSize * 0.9);
      }
      ctx.globalAlpha = 1;
      ctx.drawImage(sp, gx - ghostSize * 0.5, gy - ghostSize * 0.5, ghostSize, ghostSize);
      ctx.restore();

      // Count pill on ghost
      if (count > 1) {
        ctx.save();
        ctx.fillStyle = this.theme.calloutBg;
        ctx.beginPath();
        ctx.roundRect(gx + ghostSize * 0.16, gy - ghostSize * 0.62, 24, 18, 9);
        ctx.fill();
        ctx.fillStyle = this.theme.calloutText;
        ctx.font = '700 11px -apple-system, BlinkMacSystemFont, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(count), gx + ghostSize * 0.16 + 12, gy - ghostSize * 0.62 + 9.5);
        ctx.restore();
      }
    }

    // 8. Pooled particles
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

    // 9. Floating «Точно!» / «Отлично!» callout badges
    for (let i = 0; i < this.callouts.length; i++) {
      const c = this.callouts[i];
      const p = Math.min(1, c.t / c.duration);
      const y = c.y - p * 34;
      const alpha = p < 0.2 ? p / 0.2 : p > 0.72 ? (1 - p) / 0.28 : 1;
      const scale = p < 0.18 ? 0.75 + 0.25 * easeOutBack(p / 0.18) : 1;

      ctx.save();
      ctx.globalAlpha = Math.max(0, alpha);
      ctx.translate(c.x, y);
      ctx.scale(scale, scale);
      ctx.font = '700 13px -apple-system, BlinkMacSystemFont, sans-serif';
      const tw = ctx.measureText(c.text).width;
      const pw = tw + 22;
      const ph = 28;
      ctx.fillStyle = this.theme.calloutBg;
      ctx.beginPath();
      ctx.roundRect(-pw * 0.5, -ph * 0.5, pw, ph, 14);
      ctx.fill();
      ctx.fillStyle = this.theme.calloutText;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(c.text, 0, 1);
      ctx.restore();
    }

    // 10. Victory shimmer sweep
    if (this.winSweepT >= 0 && this.winSweepT <= 1.2) {
      const { boardW, boardH } = this.layout;
      const sweepPos = -0.3 + this.winSweepT * 1.6;
      const gx0 = boardX + (sweepPos - 0.2) * boardW;
      const gx1 = boardX + (sweepPos + 0.2) * boardW;

      ctx.save();
      ctx.beginPath();
      ctx.roundRect(boardX, boardY, boardW, boardH, 12);
      ctx.clip();
      const grad = ctx.createLinearGradient(gx0, boardY, gx1, boardY + boardH);
      grad.addColorStop(0, 'rgba(255,255,255,0)');
      grad.addColorStop(0.5, 'rgba(255,255,255,0.56)');
      grad.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = grad;
      ctx.fillRect(boardX, boardY, boardW, boardH);
      ctx.restore();
    }
  }
}
