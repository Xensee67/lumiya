import { generateCertifiedPuzzle } from './generator.js';
import { computeHint, sumArray } from './solver.js';

/**
 * Authoritative Game Board Model for Lumiya.
 * Resolves state immediately on tap (decoupled from visual animation)
 * so rapid taps never feel sluggish.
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
    // Tray holds color indices in order of placement, grouped cleanly by color for display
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
    // Ordered list of colors currently sitting in the tray (grouped by color)
    const slots = [];
    for (let c = 0; c < this.numColors; c++) {
      for (let i = 0; i < this.trayCounts[c]; i++) {
        slots.push(c);
      }
    }
    return slots;
  }

  /**
   * Finds open target cells of a specific color (sorted nicely top-to-bottom, left-to-right).
   */
  findOpenCells(color, limit) {
    const res = [];
    for (let r = 0; r < this.height && res.length < limit; r++) {
      for (let c = 0; c < this.width && res.length < limit; c++) {
        const cell = this.cells[r][c];
        if (cell.state === 'open' && cell.targetColor === color) {
          res.push(cell);
        }
      }
    }
    return res;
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
   * Taps a cell on the board. If it belongs to an unlifted cluster, lifts that cluster.
   * Returns an action descriptor for the renderer & audio engine.
   */
  tapBoardCell(r, c) {
    if (this.completed) return { ok: false, reason: 'completed' };
    if (r < 0 || r >= this.height || c < 0 || c >= this.width) return { ok: false, reason: 'miss' };
    const cell = this.cells[r][c];
    if (cell.state !== 'covered' || cell.clusterId === -1) return { ok: false, reason: 'not-covered' };

    return this.liftCluster(cell.clusterId, r, c);
  }

  liftCluster(clusterId, tapR = -1, tapC = -1) {
    if (this.liftedIds.has(clusterId)) return { ok: false, reason: 'already-lifted' };
    const cl = this.clusters[clusterId];
    const color = cl.coverColor;

    // Calculate how many gems will overflow to the tray
    const openMatchingAfterUncover = this.openCounts[color] + cl.targetHist[color];
    const directFillCount = Math.min(cl.cells.length, openMatchingAfterUncover);
    const overflowCount = cl.cells.length - directFillCount;

    if (this.getTotalTrayCount() + overflowCount > this.trayCapacity) {
      return { ok: false, reason: 'tray-full', clusterId, overflowCount };
    }

    // Save undo snapshot
    this.undoStack.push(this.snapshot());
    if (this.undoStack.length > 30) this.undoStack.shift();

    this.liftedIds.add(clusterId);
    this.moves++;

    // Sort cluster cells radially from the tapped cell for a super-satisfying ripple launch
    const orderedCells = cl.cells.slice();
    if (tapR >= 0 && tapC >= 0) {
      orderedCells.sort((a, b) => {
        const da = (a[0] - tapR) ** 2 + (a[1] - tapC) ** 2;
        const db = (b[0] - tapR) ** 2 + (b[1] - tapC) ** 2;
        return da - db;
      });
    }

    // Step 1: Uncover all cells of this cluster -> 'open'
    for (const [cr, cc] of orderedCells) {
      const cell = this.cells[cr][cc];
      cell.state = 'open';
      this.openCounts[cell.targetColor]++;
    }

    // Step 2: Find matching open target cells for direct auto-fill
    const targets = this.findOpenCells(color, directFillCount);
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
      action: 'lift',
      clusterId,
      color,
      flights,
      completed: justCompleted
    };
  }

  /**
   * Taps a color group in the bottom buffer tray.
   */
  tapTrayColor(color) {
    if (this.completed) return { ok: false, reason: 'completed' };
    if (color < 0 || color >= this.numColors || this.trayCounts[color] <= 0) {
      return { ok: false, reason: 'empty-tray-color' };
    }

    const canPlace = Math.min(this.trayCounts[color], this.openCounts[color]);
    if (canPlace <= 0) {
      return { ok: false, reason: 'no-open-targets', color };
    }

    this.undoStack.push(this.snapshot());
    if (this.undoStack.length > 30) this.undoStack.shift();

    this.moves++;
    const targets = this.findOpenCells(color, canPlace);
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
      const targets = this.findOpenCells(c, canPlace);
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
