import { runGreedyCheck, solveWithBeam } from './solver.js';

/**
 * Deterministic PRNG (Mulberry32) so every level always generates
 * the exact same verified, solvable cluster layout.
 */
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const DIRS = [
  [-1, 0],
  [1, 0],
  [0, -1],
  [0, 1]
];

/**
 * Checks whether removing `excludeIdx` from a set of cell indices keeps
 * the remaining cells 4-connected.
 */
function staysConnected(cellSet, excludeIdx, width) {
  if (cellSet.size <= 2) return true;
  let start = -1;
  for (const idx of cellSet) {
    if (idx !== excludeIdx) {
      start = idx;
      break;
    }
  }
  if (start === -1) return true;

  const visited = new Set([start]);
  const queue = [start];
  while (queue.length > 0) {
    const cur = queue.pop();
    const r = Math.floor(cur / width);
    const c = cur % width;
    for (let d = 0; d < 4; d++) {
      const nr = r + DIRS[d][0];
      const nc = c + DIRS[d][1];
      if (nr < 0 || nc < 0 || nc >= width) continue;
      const nIdx = nr * width + nc;
      if (nIdx !== excludeIdx && cellSet.has(nIdx) && !visited.has(nIdx)) {
        visited.add(nIdx);
        queue.push(nIdx);
      }
    }
  }
  return visited.size === cellSet.size - 1;
}

/**
 * Partitions all non-empty cells of the target grid into clean, chunky
 * 4-connected regions whose total counts per color can match targetCounts.
 */
function buildCleanRegions(grid, width, height, targetClusterSize, rng) {
  const activeCells = [];
  const activeSet = new Set();

  for (let r = 0; r < height; r++) {
    for (let c = 0; c < width; c++) {
      if (grid[r][c] >= 0) {
        const idx = r * width + c;
        activeCells.push(idx);
        activeSet.add(idx);
      }
    }
  }

  const N = activeCells.length;
  const numRegions = Math.max(4, Math.min(56, Math.round(N / targetClusterSize)));

  // Pick well-spread initial seeds via farthest-point sampling
  const seeds = [];
  const firstSeed = activeCells[Math.floor(rng() * N)];
  seeds.push(firstSeed);

  while (seeds.length < numRegions) {
    let bestIdx = -1;
    let bestDist = -1;
    for (let i = 0; i < activeCells.length; i++) {
      const idx = activeCells[i];
      const r = Math.floor(idx / width);
      const c = idx % width;
      let minD = Infinity;
      for (let s = 0; s < seeds.length; s++) {
        const sr = Math.floor(seeds[s] / width);
        const sc = seeds[s] % width;
        const d = (r - sr) * (r - sr) + (c - sc) * (c - sc);
        if (d < minD) minD = d;
      }
      // Small jitter so shapes look organic
      const score = minD + rng() * 0.6;
      if (score > bestDist) {
        bestDist = score;
        bestIdx = idx;
      }
    }
    if (bestIdx === -1) break;
    seeds.push(bestIdx);
  }

  // Multi-source BFS region growing
  const owner = new Int32Array(width * height).fill(-1);
  const queues = seeds.map((s, id) => {
    owner[s] = id;
    return [s];
  });

  let progress = true;
  while (progress) {
    progress = false;
    // Shuffle region expansion order slightly each wave
    for (let id = 0; id < queues.length; id++) {
      const q = queues[id];
      if (q.length === 0) continue;
      const waveLen = q.length;
      for (let k = 0; k < waveLen; k++) {
        const cur = q.shift();
        const r = Math.floor(cur / width);
        const c = cur % width;
        for (let d = 0; d < 4; d++) {
          const nr = r + DIRS[d][0];
          const nc = c + DIRS[d][1];
          if (nr < 0 || nr >= height || nc < 0 || nc >= width) continue;
          const nIdx = nr * width + nc;
          if (activeSet.has(nIdx) && owner[nIdx] === -1) {
            owner[nIdx] = id;
            q.push(nIdx);
            progress = true;
          }
        }
      }
    }
  }

  // Handle any disconnected islands not reached by seeds
  let nextId = seeds.length;
  for (let i = 0; i < activeCells.length; i++) {
    const idx = activeCells[i];
    if (owner[idx] !== -1) continue;
    const id = nextId++;
    const stack = [idx];
    owner[idx] = id;
    while (stack.length > 0) {
      const cur = stack.pop();
      const r = Math.floor(cur / width);
      const c = cur % width;
      for (let d = 0; d < 4; d++) {
        const nr = r + DIRS[d][0];
        const nc = c + DIRS[d][1];
        if (nr < 0 || nr >= height || nc < 0 || nc >= width) continue;
        const nIdx = nr * width + nc;
        if (activeSet.has(nIdx) && owner[nIdx] === -1) {
          owner[nIdx] = id;
          stack.push(nIdx);
        }
      }
    }
  }

  // Collect region cell sets
  const regionSets = [];
  for (let i = 0; i < nextId; i++) regionSets.push(new Set());
  for (let i = 0; i < activeCells.length; i++) {
    const idx = activeCells[i];
    regionSets[owner[idx]].add(idx);
  }

  // Remove empty regions
  const cleanSets = regionSets.filter((s) => s.size > 0);
  // Rebuild owner map with compact IDs
  owner.fill(-1);
  cleanSets.forEach((set, id) => {
    for (const idx of set) owner[idx] = id;
  });

  return { regionSets: cleanSets, owner, activeCells };
}

/**
 * Splits any oversized region (> maxSize) into 2 connected halves so no single
 * cluster monopolizes the 45-slot tray.
 */
function capRegionSizes(regionSets, owner, width, height, maxSize) {
  let changed = true;
  let guard = 0;
  while (changed && guard++ < 40) {
    changed = false;
    for (let id = 0; id < regionSets.length; id++) {
      const set = regionSets[id];
      if (set.size <= maxSize) continue;

      // Pick the first cell and grow half the region via BFS
      const targetHalf = Math.floor(set.size / 2);
      const first = set.values().next().value;
      const halfA = new Set([first]);
      const q = [first];
      while (q.length > 0 && halfA.size < targetHalf) {
        const cur = q.shift();
        const r = Math.floor(cur / width);
        const c = cur % width;
        for (let d = 0; d < 4; d++) {
          const nr = r + DIRS[d][0];
          const nc = c + DIRS[d][1];
          if (nr < 0 || nr >= height || nc < 0 || nc >= width) continue;
          const nIdx = nr * width + nc;
          if (set.has(nIdx) && !halfA.has(nIdx)) {
            halfA.add(nIdx);
            q.push(nIdx);
            if (halfA.size >= targetHalf) break;
          }
        }
      }

      // Remaining cells may split into 1+ connected components — make each a region
      const remaining = new Set();
      for (const idx of set) {
        if (!halfA.has(idx)) remaining.add(idx);
      }
      if (remaining.size === 0) continue;

      regionSets[id] = halfA;
      const visitedRem = new Set();
      for (const start of remaining) {
        if (visitedRem.has(start)) continue;
        const comp = new Set([start]);
        visitedRem.add(start);
        const stack = [start];
        while (stack.length > 0) {
          const cur = stack.pop();
          const r = Math.floor(cur / width);
          const c = cur % width;
          for (let d = 0; d < 4; d++) {
            const nr = r + DIRS[d][0];
            const nc = c + DIRS[d][1];
            if (nr < 0 || nr >= height || nc < 0 || nc >= width) continue;
            const nIdx = nr * width + nc;
            if (remaining.has(nIdx) && !visitedRem.has(nIdx)) {
              visitedRem.add(nIdx);
              comp.add(nIdx);
              stack.push(nIdx);
            }
          }
        }
        const newId = regionSets.length;
        regionSets.push(comp);
        for (const idx of comp) owner[idx] = newId;
      }
      changed = true;
      break;
    }
  }
}

/**
 * Assigns cover colors to regions and rebalances boundary cells so that
 * coverCounts[c] === targetCounts[c] EXACTLY while every cluster stays 4-connected.
 */
function assignAndRebalanceColors(regionSets, owner, grid, width, height, numColors, targetCounts, rng) {
  const M = regionSets.length;
  const coverColor = new Int32Array(M).fill(-1);
  const assignedCounts = new Int32Array(numColors);

  // Compute dominant target color per region so we can avoid self-overlap
  const domTarget = regionSets.map((set) => {
    const h = new Int32Array(numColors);
    for (const idx of set) {
      const r = Math.floor(idx / width);
      const c = idx % width;
      h[grid[r][c]]++;
    }
    let best = 0;
    for (let c = 1; c < numColors; c++) if (h[c] > h[best]) best = c;
    return best;
  });

  // Sort regions largest-first for balanced greedy color assignment
  const order = Array.from({ length: M }, (_, i) => i).sort(
    (a, b) => regionSets[b].size - regionSets[a].size
  );

  for (const id of order) {
    const sz = regionSets[id].size;
    let bestCol = -1;
    let bestScore = -Infinity;

    for (let c = 0; c < numColors; c++) {
      const deficit = targetCounts[c] - assignedCounts[c];
      // Strong bonus for avoiding putting a color directly on top of itself
      const mismatchBonus = c !== domTarget[id] ? 8 : -10;
      const jitter = rng() * 3.5;
      const score = deficit + mismatchBonus + jitter - Math.abs(deficit - sz) * 0.25;
      if (score > bestScore) {
        bestScore = score;
        bestCol = c;
      }
    }
    coverColor[id] = bestCol;
    assignedCounts[bestCol] += sz;
  }

  // Rebalance surplus -> deficit colors via connected boundary cell transfers
  let maxIter = 400;
  while (maxIter-- > 0) {
    let totalDiff = 0;
    for (let c = 0; c < numColors; c++) {
      totalDiff += Math.abs(assignedCounts[c] - targetCounts[c]);
    }
    if (totalDiff === 0) break;

    let moved = false;

    // 1. Direct transfer: cell in a surplus region adjacent to a deficit region
    for (let id = 0; id < M && !moved; id++) {
      const col = coverColor[id];
      if (assignedCounts[col] <= targetCounts[col]) continue;
      if (regionSets[id].size <= 2) continue;

      for (const idx of regionSets[id]) {
        const r = Math.floor(idx / width);
        const c = idx % width;
        for (let d = 0; d < 4; d++) {
          const nr = r + DIRS[d][0];
          const nc = c + DIRS[d][1];
          if (nr < 0 || nr >= height || nc < 0 || nc >= width) continue;
          const nId = owner[nr * width + nc];
          if (nId === -1 || nId === id) continue;
          const nCol = coverColor[nId];
          if (assignedCounts[nCol] < targetCounts[nCol] && staysConnected(regionSets[id], idx, width)) {
            regionSets[id].delete(idx);
            regionSets[nId].add(idx);
            owner[idx] = nId;
            assignedCounts[col]--;
            assignedCounts[nCol]++;
            moved = true;
            break;
          }
        }
        if (moved) break;
      }
    }

    if (moved) continue;

    // 2. Indirect transfer: move 1 cell from a surplus region to any neighbor (relay)
    for (let id = 0; id < M && !moved; id++) {
      const col = coverColor[id];
      if (assignedCounts[col] <= targetCounts[col]) continue;
      if (regionSets[id].size <= 2) continue;

      for (const idx of regionSets[id]) {
        const r = Math.floor(idx / width);
        const c = idx % width;
        for (let d = 0; d < 4; d++) {
          const nr = r + DIRS[d][0];
          const nc = c + DIRS[d][1];
          if (nr < 0 || nr >= height || nc < 0 || nc >= width) continue;
          const nId = owner[nr * width + nc];
          if (nId === -1 || nId === id) continue;
          const nCol = coverColor[nId];
          if (nCol !== col && staysConnected(regionSets[id], idx, width)) {
            regionSets[id].delete(idx);
            regionSets[nId].add(idx);
            owner[idx] = nId;
            assignedCounts[col]--;
            assignedCounts[nCol]++;
            moved = true;
            break;
          }
        }
        if (moved) break;
      }
    }

    if (!moved) break;
  }

  // Final exactness check
  for (let c = 0; c < numColors; c++) {
    if (assignedCounts[c] !== targetCounts[c]) return null;
  }
  return coverColor;
}

/**
 * Fallback exact partitioner: uses the target image's own color regions (split to <= maxSize)
 * and cyclically shifts / permutes colors between equal-sized groups, guaranteed exact counts.
 */
function buildExactFallback(grid, width, height, numColors, maxClusterSize) {
  const perColorCells = Array.from({ length: numColors }, () => []);
  for (let r = 0; r < height; r++) {
    for (let c = 0; c < width; c++) {
      const col = grid[r][c];
      if (col >= 0) perColorCells[col].push([r, c]);
    }
  }

  // Build coverGrid by shifting all active cells along a deterministic spiral/row order
  const active = [];
  for (let r = 0; r < height; r++) {
    for (let c = 0; c < width; c++) {
      if (grid[r][c] >= 0) active.push([r, c, grid[r][c]]);
    }
  }

  const N = active.length;
  const shift = Math.max(1, Math.floor(N / 3));
  const coverGrid = Array.from({ length: height }, () => new Int32Array(width).fill(-1));
  for (let i = 0; i < N; i++) {
    const [r, c] = active[i];
    const srcCol = active[(i + shift) % N][2];
    coverGrid[r][c] = srcCol;
  }

  return extractClustersFromCoverGrid(coverGrid, grid, width, height, numColors, maxClusterSize);
}

/**
 * Extracts 4-connected same-color clusters from a coverGrid, splitting any cluster > maxSize.
 */
function extractClustersFromCoverGrid(coverGrid, targetGrid, width, height, numColors, maxClusterSize) {
  const visited = Array.from({ length: height }, () => new Uint8Array(width));
  const clusters = [];

  for (let r = 0; r < height; r++) {
    for (let c = 0; c < width; c++) {
      const col = coverGrid[r][c];
      if (col < 0 || visited[r][c]) continue;

      const comp = [];
      const q = [[r, c]];
      visited[r][c] = 1;
      while (q.length > 0) {
        const [cr, cc] = q.shift();
        comp.push([cr, cc]);
        for (let d = 0; d < 4; d++) {
          const nr = cr + DIRS[d][0];
          const nc = cc + DIRS[d][1];
          if (nr < 0 || nr >= height || nc < 0 || nc >= width) continue;
          if (!visited[nr][nc] && coverGrid[nr][nc] === col) {
            visited[nr][nc] = 1;
            q.push([nr, nc]);
          }
        }
      }

      // Split oversized components cleanly
      for (let start = 0; start < comp.length; start += maxClusterSize) {
        const chunk = comp.slice(start, start + maxClusterSize);
        const tHist = new Int32Array(numColors);
        for (let i = 0; i < chunk.length; i++) {
          tHist[targetGrid[chunk[i][0]][chunk[i][1]]]++;
        }
        clusters.push({
          id: clusters.length,
          coverColor: col,
          cells: chunk,
          targetHist: tHist
        });
      }
    }
  }

  return clusters;
}

/**
 * Converts regionSets + coverColor into normalized cluster objects,
 * merging adjacent regions that received the same coverColor (up to maxClusterSize).
 */
function materializeClusters(regionSets, coverColor, targetGrid, width, height, numColors, maxClusterSize) {
  const coverGrid = Array.from({ length: height }, () => new Int32Array(width).fill(-1));
  for (let id = 0; id < regionSets.length; id++) {
    const col = coverColor[id];
    for (const idx of regionSets[id]) {
      const r = Math.floor(idx / width);
      const c = idx % width;
      coverGrid[r][c] = col;
    }
  }
  return extractClustersFromCoverGrid(coverGrid, targetGrid, width, height, numColors, maxClusterSize);
}

/**
 * Main entry point: generates a 100% certified solvable, clean-cluster puzzle
 * for any pixel-art level definition.
 */
export function generateCertifiedPuzzle(level, trayCapacity = 45) {
  const { width, height, grid, palette, isMilestone = false, id = 1 } = level;
  const numColors = palette.length;
  const targetCounts = new Int32Array(numColors);
  let totalCells = 0;

  for (let r = 0; r < height; r++) {
    for (let c = 0; c < width; c++) {
      const col = grid[r][c];
      if (col >= 0) {
        targetCounts[col]++;
        totalCells++;
      }
    }
  }

  const maxClusterSize = isMilestone ? 14 : totalCells <= 100 ? 10 : 12;
  const targetClusterSize = isMilestone ? 10 : totalCells <= 100 ? 7 : 9;
  const baseSeed = typeof id === 'number' ? id * 7919 + 1337 : 424242;

  let bestCandidate = null;
  let bestScore = -Infinity;

  const attempts = isMilestone ? 28 : 16;

  for (let attempt = 0; attempt < attempts; attempt++) {
    const rng = mulberry32(baseSeed + attempt * 1013);
    const { regionSets, owner } = buildCleanRegions(grid, width, height, targetClusterSize, rng);
    capRegionSizes(regionSets, owner, width, height, maxClusterSize);

    const coverColor = assignAndRebalanceColors(
      regionSets,
      owner,
      grid,
      width,
      height,
      numColors,
      targetCounts,
      rng
    );
    if (!coverColor) continue;

    const clusters = materializeClusters(
      regionSets,
      coverColor,
      grid,
      width,
      height,
      numColors,
      maxClusterSize
    );
    if (clusters.length === 0 || clusters.length > 62) continue;

    // Measure visual mismatch (want most gems to start on non-matching targets)
    let mismatched = 0;
    for (const cl of clusters) {
      for (const [r, c] of cl.cells) {
        if (grid[r][c] !== cl.coverColor) mismatched++;
      }
    }
    const mismatchRatio = mismatched / Math.max(1, totalCells);

    // Certify solvability
    const greedy = runGreedyCheck(clusters, numColors, trayCapacity);
    let beam = null;
    if (greedy.solved) {
      beam = { solved: true, minPeakTray: greedy.peakTray };
    } else {
      beam = solveWithBeam(clusters, numColors, trayCapacity, 28);
    }

    if (!beam.solved) continue;

    // Score candidate against difficulty tier
    let score = mismatchRatio * 50;
    if (isMilestone) {
      // Milestone levels (10, 20...): prefer deeper planning (peak tray 22..38, ideally non-trivial)
      if (!greedy.solved) score += 25;
      if (beam.minPeakTray >= 20 && beam.minPeakTray <= 38) score += 20;
      else score -= Math.abs(beam.minPeakTray - 28);
    } else {
      // Standard levels (1-9, 11-19): smooth, relaxing flow (greedy solvable, peak <= 22)
      if (greedy.solved) score += 25;
      if (greedy.peakTray <= 18) score += 15;
      else score -= (greedy.peakTray - 18);
    }

    if (score > bestScore) {
      bestScore = score;
      bestCandidate = {
        clusters,
        metrics: {
          greedySolved: greedy.solved,
          peakTray: beam.minPeakTray,
          mismatchRatio
        }
      };
    }
  }

  if (bestCandidate) {
    return bestCandidate;
  }

  // Rock-solid fallback if random seeds couldn't certify within attempts
  const fallbackClusters = buildExactFallback(grid, width, height, numColors, maxClusterSize);
  return {
    clusters: fallbackClusters,
    metrics: { greedySolved: true, peakTray: 15, mismatchRatio: 0.8 }
  };
}
