import { generateCertifiedPuzzle } from './generator.js';
import { computeHint, sumArray } from './solver.js';

/**
 * Authoritative Game Board Model for Lumiya v1.1 «Живой кристалл».
 * True placement agency:
 * - Tapping a board cluster sends its gems to the tray (exposing target sockets) — NO auto-teleport.
 * - Placing from tray requires drag-and-drop onto a matching open zone OR tap tray color -> tap matching open zone.
 * - Dragging a board cluster directly onto an open matching target zone streams it straight in.
 */
export class GameBoard {
  constructor(level) {
    this.level = level;
    this.width = level.width;
    this.height = level.height;
    this.palette = level.palette;
    this.numColors = level.palette.length;
    this.baseTrayCapacity = 45;
    this.trayCapacity = 45;
    this.extraRowUsed = false;

    const generated = generateCertifiedPuzzle(level, this.baseTrayCapacity);
    this.clusters = generated.clusters;
    this.metrics = generated.metrics;

    // Build cell lookup matrices
    // state: 'empty-bg' (outside art), 'covered', 'open', 'locked'
    this.cells = Array.from({ length: this.height }, (_, r) =>
      Array.from({ length: this.width }, (_, c) => ({
        r,
        c,
        targetColor: level.grid[r][c],
        coverColor: -1,
        clusterId: -1,
        state: level.grid[r][c] >= 0 ? 'covered' : 'empty-bg'
      }))
    );

    this.totalGems = 0;
    this.lockedGems = 0;

    for (const cl of this.clusters) {
      for (const [r, c] of cl.cells) {
        this.cells[r][c].coverColor = cl.coverColor;
        this.cells[r][c].clusterId = cl.id;
        this.totalGems++;
      }
    }

    this.liftedIds = new Set();
    this.trayCounts = new Int32Array(this.numColors);
    this.openCounts = new Int32Array(this.numColors);
    this.undoStack = [];
    this.moves = 0;
    this.startedAt = performance.now();
    this.completed = false;
  }

  getTotalTrayCount() {
    return sumArray(this.trayCounts);
  }

  getProgressRatio() {
    return this.totalGems === 0 ? 1 : this.lockedGems / this.totalGems;
  }

  getTraySlots() {
    const slots = [];
    for (let c = 0; c < this.numColors; c++) {
      for (let i = 0; i < this.trayCounts[c]; i++) {
        slots.push(c);
      }
    }
    return slots;
  }

  /**
   * Finds open target cells of `color`, ordered by distance from (originR, originC)
   * with connected-zone cells prioritized first for a crisp wave fill.
   */
  findOpenCellsFrom(color, limit, originR = -1, originC = -1) {
    const allOpen = [];
    for (let r = 0; r < this.height; r++) {
      for (let c = 0; c < this.width; c++) {
        const cell = this.cells[r][c];
        if (cell.state === 'open' && cell.targetColor === color) {
          allOpen.push(cell);
        }
      }
    }
    if (originR < 0 || originC < 0 || allOpen.length <= 1) {
      return allOpen.slice(0, limit);
    }

    // BFS from origin to prioritize the exact connected zone the user targeted
    const zoneSet = new Set();
    if (
      originR >= 0 &&
      originR < this.height &&
      originC >= 0 &&
      originC < this.width &&
      this.cells[originR][originC].state === 'open' &&
      this.cells[originR][originC].targetColor === color
    ) {
      const q = [[originR, originC]];
      zoneSet.add(`${originR},${originC}`);
      const dirs = [
        [-1, 0],
        [1, 0],
        [0, -1],
        [0, 1]
      ];
      while (q.length > 0) {
        const [cr, cc] = q.shift();
        for (const [dr, dc] of dirs) {
          const nr = cr + dr;
          const nc = cc + dc;
          if (nr < 0 || nr >= this.height || nc < 0 || nc >= this.width) continue;
          const key = `${nr},${nc}`;
          if (zoneSet.has(key)) continue;
          const ncCell = this.cells[nr][nc];
          if (ncCell.state === 'open' && ncCell.targetColor === color) {
            zoneSet.add(key);
            q.push([nr, nc]);
          }
        }
      }
    }

    allOpen.sort((a, b) => {
      const inA = zoneSet.has(`${a.r},${a.c}`) ? 0 : 1;
      const inB = zoneSet.has(`${b.r},${b.c}`) ? 0 : 1;
      if (inA !== inB) return inA - inB;
      const da = (a.r - originR) ** 2 + (a.c - originC) ** 2;
      const db = (b.r - originR) ** 2 + (b.c - originC) ** 2;
      return da - db;
    });

    return allOpen.slice(0, limit);
  }

  /**
   * Resolves a board drop/tap coordinate against open target sockets for `color`.
   * Checks exact cell first; if exact cell is not open, checks immediate 4-neighbors
   * for touch-forgiveness without ever accepting a wrong-color open cell.
   */
  resolveTargetCell(color, r, c) {
    if (r < 0 || r >= this.height || c < 0 || c >= this.width) {
      return { status: 'miss' };
    }
    const exact = this.cells[r][c];
    if (exact.state === 'open') {
      if (exact.targetColor === color) return { status: 'match', r, c };
      return { status: 'wrong-color', r, c, actualColor: exact.targetColor };
    }

    // Touch-forgiving 1-cell radius for finger drops near the edge of an open zone
    const offsets = [
      [-1, 0],
      [1, 0],
      [0, -1],
      [0, 1],
      [-1, -1],
      [-1, 1],
      [1, -1],
      [1, 1]
    ];
    let sawWrongOpen = false;
    for (const [dr, dc] of offsets) {
      const nr = r + dr;
      const nc = c + dc;
      if (nr < 0 || nr >= this.height || nc < 0 || nc >= this.width) continue;
      const nCell = this.cells[nr][nc];
      if (nCell.state === 'open') {
        if (nCell.targetColor === color) return { status: 'match', r: nr, c: nc };
        sawWrongOpen = true;
      }
    }
    return { status: sawWrongOpen ? 'wrong-color' : 'no-target' };
  }

  snapshot() {
    return {
      cellStates: this.cells.map((row) => row.map((cell) => cell.state)),
      liftedIds: new Set(this.liftedIds),
      trayCounts: Int32Array.from(this.trayCounts),
      openCounts: Int32Array.from(this.openCounts),
      lockedGems: this.lockedGems,
      moves: this.moves
    };
  }

  restoreSnapshot(snap) {
    for (let r = 0; r < this.height; r++) {
      for (let c = 0; c < this.width; c++) {
        this.cells[r][c].state = snap.cellStates[r][c];
      }
    }
    this.liftedIds = snap.liftedIds;
    this.trayCounts = snap.trayCounts;
    this.openCounts = snap.openCounts;
    this.lockedGems = snap.lockedGems;
    this.moves = snap.moves;
    this.completed = false;
  }

  /**
   * Taps a covered board cluster: sends ALL its gems to the tray and uncovers
   * the target sockets underneath. Never auto-teleports gems onto board targets.
   */
  tapBoardCell(r, c) {
    if (this.completed) return { ok: false, reason: 'completed' };
    if (r < 0 || r >= this.height || c < 0 || c >= this.width) return { ok: false, reason: 'miss' };
    const cell = this.cells[r][c];
    if (cell.state !== 'covered' || cell.clusterId === -1) return { ok: false, reason: 'not-covered' };
    return this.liftClusterToTray(cell.clusterId, r, c);
  }

  liftClusterToTray(clusterId, tapR = -1, tapC = -1) {
    if (this.liftedIds.has(clusterId)) return { ok: false, reason: 'already-lifted' };
    const cl = this.clusters[clusterId];
    const color = cl.coverColor;

    if (this.getTotalTrayCount() + cl.cells.length > this.trayCapacity) {
      return { ok: false, reason: 'tray-full', clusterId, overflowCount: cl.cells.length };
    }

    this.undoStack.push(this.snapshot());
    if (this.undoStack.length > 30) this.undoStack.shift();

    this.liftedIds.add(clusterId);
    this.moves++;

    const orderedCells = cl.cells.slice();
    if (tapR >= 0 && tapC >= 0) {
      orderedCells.sort((a, b) => {
        const da = (a[0] - tapR) ** 2 + (a[1] - tapC) ** 2;
        const db = (b[0] - tapR) ** 2 + (b[1] - tapC) ** 2;
        return da - db;
      });
    }

    const uncoveredCells = [];
    const flights = [];
    for (let i = 0; i < orderedCells.length; i++) {
      const [cr, cc] = orderedCells[i];
      const cell = this.cells[cr][cc];
      cell.state = 'open';
      this.openCounts[cell.targetColor]++;
      uncoveredCells.push({ r: cr, c: cc });

      this.trayCounts[color]++;
      flights.push({
        color,
        from: { type: 'board', r: cr, c: cc },
        to: { type: 'tray', color },
        locks: false
      });
    }

    return {
      ok: true,
      action: 'lift-to-tray',
      clusterId,
      color,
      flights,
      uncoveredCells,
      completed: false
    };
  }

  /**
   * Direct board-cluster drag onto an open matching target zone!
   * Streams gems straight into the targeted open zone with a callout («Точно!» / «Отлично!»),
   * overflowing any excess gems cleanly into the tray.
   */
  dragClusterToTarget(clusterId, targetR, targetC) {
    if (this.completed) return { ok: false, reason: 'completed' };
    if (this.liftedIds.has(clusterId)) return { ok: false, reason: 'already-lifted' };
    const cl = this.clusters[clusterId];
    const color = cl.coverColor;

    const resolved = this.resolveTargetCell(color, targetR, targetC);
    if (resolved.status !== 'match') {
      return { ok: false, reason: resolved.status, clusterId, color };
    }

    const openMatchingAfterUncover = this.openCounts[color] + cl.targetHist[color];
    const directFillCount = Math.min(cl.cells.length, openMatchingAfterUncover);
    const overflowCount = cl.cells.length - directFillCount;

    if (this.getTotalTrayCount() + overflowCount > this.trayCapacity) {
      return { ok: false, reason: 'tray-full', clusterId, overflowCount };
    }

    this.undoStack.push(this.snapshot());
    if (this.undoStack.length > 30) this.undoStack.shift();

    this.liftedIds.add(clusterId);
    this.moves++;

    const orderedCells = cl.cells.slice();
    const uncoveredCells = [];
    for (const [cr, cc] of orderedCells) {
      const cell = this.cells[cr][cc];
      cell.state = 'open';
      this.openCounts[cell.targetColor]++;
      uncoveredCells.push({ r: cr, c: cc });
    }

    const targets = this.findOpenCellsFrom(color, directFillCount, resolved.r, resolved.c);
    const flights = [];

    for (let i = 0; i < orderedCells.length; i++) {
      const [fromR, fromC] = orderedCells[i];
      if (i < targets.length) {
        const tgt = targets[i];
        tgt.state = 'locked';
        this.openCounts[color]--;
        this.lockedGems++;
        flights.push({
          color,
          from: { type: 'board', r: fromR, c: fromC },
          to: { type: 'board', r: tgt.r, c: tgt.c },
          locks: true
        });
      } else {
        this.trayCounts[color]++;
        flights.push({
          color,
          from: { type: 'board', r: fromR, c: fromC },
          to: { type: 'tray', color },
          locks: false
        });
      }
    }

    const justCompleted = this.lockedGems >= this.totalGems;
    if (justCompleted) this.completed = true;

    return {
      ok: true,
      action: 'direct-place',
      clusterId,
      color,
      flights,
      uncoveredCells,
      directCount: targets.length,
      callout: targets.length >= 6 ? 'Отлично!' : 'Точно!',
      calloutCell: { r: resolved.r, c: resolved.c },
      completed: justCompleted
    };
  }

  /**
   * Places gems of `color` from the tray onto a specifically chosen open target zone
   * (triggered by tray drag-and-drop OR tap tray color -> tap open target zone).
   */
  placeTrayColorAt(color, targetR, targetC) {
    if (this.completed) return { ok: false, reason: 'completed' };
    if (color < 0 || color >= this.numColors || this.trayCounts[color] <= 0) {
      return { ok: false, reason: 'empty-tray-color' };
    }

    const resolved = this.resolveTargetCell(color, targetR, targetC);
    if (resolved.status !== 'match') {
      return { ok: false, reason: resolved.status, color, targetR, targetC };
    }

    const canPlace = Math.min(this.trayCounts[color], this.openCounts[color]);
    if (canPlace <= 0) {
      return { ok: false, reason: 'no-open-targets', color };
    }

    this.undoStack.push(this.snapshot());
    if (this.undoStack.length > 30) this.undoStack.shift();

    this.moves++;
    const targets = this.findOpenCellsFrom(color, canPlace, resolved.r, resolved.c);
    const flights = [];

    for (let i = 0; i < targets.length; i++) {
      const tgt = targets[i];
      tgt.state = 'locked';
      this.trayCounts[color]--;
      this.openCounts[color]--;
      this.lockedGems++;
      flights.push({
        color,
        from: { type: 'tray', color },
        to: { type: 'board', r: tgt.r, c: tgt.c },
        locks: true
      });
    }

    const justCompleted = this.lockedGems >= this.totalGems;
    if (justCompleted) this.completed = true;

    return {
      ok: true,
      action: 'tray-place',
      color,
      flights,
      completed: justCompleted
    };
  }

  /**
   * Booster: Undo last move
   */
  useUndo() {
    if (this.undoStack.length === 0) return { ok: false, reason: 'nothing-to-undo' };
    const snap = this.undoStack.pop();
    this.restoreSnapshot(snap);
    return { ok: true, action: 'undo' };
  }

  /**
   * Booster: Extra Tray Row (+15 slots -> 60 total)
   */
  useExtraRow() {
    if (this.extraRowUsed) return { ok: false, reason: 'already-expanded' };
    this.extraRowUsed = true;
    this.trayCapacity = 60;
    return { ok: true, action: 'extra-row', trayCapacity: this.trayCapacity };
  }

  /**
   * Booster: Smart Auto-Tidy — flies all ready tray gems to their open targets in one cascade!
   */
  useAutoTidy() {
    if (this.completed) return { ok: false, reason: 'completed' };

    let totalReady = 0;
    for (let c = 0; c < this.numColors; c++) {
      totalReady += Math.min(this.trayCounts[c], this.openCounts[c]);
    }
    if (totalReady === 0) return { ok: false, reason: 'nothing-ready' };

    this.undoStack.push(this.snapshot());
    if (this.undoStack.length > 30) this.undoStack.shift();
    this.moves++;

    const flights = [];
    for (let c = 0; c < this.numColors; c++) {
      const canPlace = Math.min(this.trayCounts[c], this.openCounts[c]);
      if (canPlace <= 0) continue;
      const targets = this.findOpenCellsFrom(c, canPlace);
      for (const tgt of targets) {
        tgt.state = 'locked';
        this.trayCounts[c]--;
        this.openCounts[c]--;
        this.lockedGems++;
        flights.push({
          color: c,
          from: { type: 'tray', color: c },
          to: { type: 'board', r: tgt.r, c: tgt.c },
          locks: true
        });
      }
    }

    const justCompleted = this.lockedGems >= this.totalGems;
    if (justCompleted) this.completed = true;

    return { ok: true, action: 'auto-tidy', flights, completed: justCompleted };
  }

  /**
   * Booster: Hint powered by the BigInt solver
   */
  getHint() {
    return computeHint({
      clusters: this.clusters,
      numColors: this.numColors,
      trayCapacity: this.trayCapacity,
      liftedIds: this.liftedIds,
      trayCounts: this.trayCounts,
      openCounts: this.openCounts
    });
  }

  getElapsedSeconds() {
    return Math.max(1, Math.round((performance.now() - this.startedAt) / 1000));
  }
}
