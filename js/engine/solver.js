/**
 * Lumiya BigInt Bitmask Solver
 * Certifies 100% solvability for bounded-tray cluster puzzles
 * and powers real-time Hint recommendations from any mid-game state.
 */

export function simulateDrain(tray, open) {
  let drained = 0;
  for (let c = 0; c < tray.length; c++) {
    const d = Math.min(tray[c], open[c]);
    if (d > 0) {
      tray[c] -= d;
      open[c] -= d;
      drained += d;
    }
  }
  return drained;
}

export function sumArray(arr) {
  let s = 0;
  for (let i = 0; i < arr.length; i++) s += arr[i];
  return s;
}

/**
 * Evaluates a single cluster lift from (tray, open) assuming the player
 * drains matching tray gems when helpful.
 * Returns null if lifting exceeds trayCapacity.
 */
function applyLift(cluster, tray, open, trayCapacity) {
  const nextTray = tray.slice();
  const nextOpen = open.slice();

  // Uncover target sockets underneath this cluster
  const tHist = cluster.targetHist;
  for (let c = 0; c < tHist.length; c++) {
    nextOpen[c] += tHist[c];
  }

  // Lifted gems fill exposed matching targets first, overflow to tray
  const col = cluster.coverColor;
  const sz = cluster.cells.length;
  const directFill = Math.min(sz, nextOpen[col]);
  nextOpen[col] -= directFill;
  const overflow = sz - directFill;
  nextTray[col] += overflow;

  const immediatePeak = sumArray(nextTray);
  if (immediatePeak > trayCapacity) return null;

  // Player can immediately tap any ready tray colors to clear space
  simulateDrain(nextTray, nextOpen);
  const afterDrain = sumArray(nextTray);

  return { nextTray, nextOpen, immediatePeak, afterDrain };
}

/**
 * Stage 1: Deterministic no-lookahead greedy player.
 * Always lifts the remaining cluster that leaves the smallest tray load.
 */
export function runGreedyCheck(clusters, numColors, trayCapacity = 45) {
  const M = clusters.length;
  const lifted = new Uint8Array(M);
  let tray = new Int32Array(numColors);
  let open = new Int32Array(numColors);
  let peakTray = 0;
  let liftedCount = 0;

  while (liftedCount < M) {
    let bestIdx = -1;
    let bestScore = Infinity;
    let bestRes = null;

    for (let i = 0; i < M; i++) {
      if (lifted[i]) continue;
      const res = applyLift(clusters[i], tray, open, trayCapacity);
      if (!res) continue;
      // Prefer smallest tray after drain, then smallest immediate peak
      const score = res.afterDrain * 100 + res.immediatePeak;
      if (score < bestScore) {
        bestScore = score;
        bestIdx = i;
        bestRes = res;
      }
    }

    if (bestIdx === -1) {
      return { solved: false, peakTray, solvedFraction: liftedCount / Math.max(1, M) };
    }

    lifted[bestIdx] = 1;
    tray = bestRes.nextTray;
    open = bestRes.nextOpen;
    if (bestRes.immediatePeak > peakTray) peakTray = bestRes.immediatePeak;
    liftedCount++;
  }

  return { solved: true, peakTray, solvedFraction: 1 };
}

/**
 * Stage 2: Fast BigInt Bitmask Beam Search Solver.
 * Works both for level certification (from empty lifted mask)
 * and mid-game Hint calculation (from current board state).
 */
export function solveWithBeam(
  clusters,
  numColors,
  trayCapacity = 45,
  beamWidth = 28,
  initialLiftedMask = 0n,
  initialTray = null,
  initialOpen = null
) {
  const M = clusters.length;
  const startTray = initialTray ? Int32Array.from(initialTray) : new Int32Array(numColors);
  const startOpen = initialOpen ? Int32Array.from(initialOpen) : new Int32Array(numColors);

  // Count how many clusters remain to lift
  let remainingCount = 0;
  for (let i = 0; i < M; i++) {
    if (((initialLiftedMask >> BigInt(i)) & 1n) === 0n) remainingCount++;
  }
  if (remainingCount === 0) {
    return { solved: true, minPeakTray: sumArray(startTray), firstClusterId: -1, path: [] };
  }

  // Drain any ready tray colors in the simulated state (hint handles tray taps first)
  simulateDrain(startTray, startOpen);

  let beam = [
    {
      mask: initialLiftedMask,
      tray: startTray,
      open: startOpen,
      peak: sumArray(startTray),
      firstMove: -1
    }
  ];

  for (let step = 0; step < remainingCount; step++) {
    const nextMap = new Map();

    for (let b = 0; b < beam.length; b++) {
      const node = beam[b];
      for (let i = 0; i < M; i++) {
        const bit = 1n << BigInt(i);
        if ((node.mask & bit) !== 0n) continue;

        const res = applyLift(clusters[i], node.tray, node.open, trayCapacity);
        if (!res) continue;

        const nextMask = node.mask | bit;
        const nextPeak = Math.max(node.peak, res.immediatePeak);
        const firstMove = node.firstMove === -1 ? i : node.firstMove;
        const existing = nextMap.get(nextMask);

        if (!existing || nextPeak < existing.peak || (nextPeak === existing.peak && res.afterDrain < existing.afterDrain)) {
          nextMap.set(nextMask, {
            mask: nextMask,
            tray: res.nextTray,
            open: res.nextOpen,
            peak: nextPeak,
            afterDrain: res.afterDrain,
            firstMove
          });
        }
      }
    }

    if (nextMap.size === 0) {
      return { solved: false, minPeakTray: trayCapacity + 1, firstClusterId: -1 };
    }

    const candidates = Array.from(nextMap.values());
    candidates.sort((a, b) => {
      // Prioritize lower current tray load, then lower historical peak
      const scoreA = a.afterDrain * 10 + a.peak * 3;
      const scoreB = b.afterDrain * 10 + b.peak * 3;
      return scoreA - scoreB;
    });

    beam = candidates.slice(0, beamWidth);
  }

  // Pick the winning state with lowest peak tray usage
  beam.sort((a, b) => a.peak - b.peak);
  const winner = beam[0];
  return {
    solved: true,
    minPeakTray: winner.peak,
    firstClusterId: winner.firstMove
  };
}

/**
 * Recommends the best immediate action for the Hint booster from a live board state.
 */
export function computeHint(boardState) {
  const { clusters, numColors, trayCapacity, liftedIds, trayCounts, openCounts } = boardState;

  // 1. If any color in the tray can immediately fly into open target slots, suggest it first!
  let bestTrayColor = -1;
  let bestTrayGain = 0;
  for (let c = 0; c < numColors; c++) {
    const canPlace = Math.min(trayCounts[c], openCounts[c]);
    if (canPlace > bestTrayGain) {
      bestTrayGain = canPlace;
      bestTrayColor = c;
    }
  }
  if (bestTrayColor !== -1) {
    return { type: 'tray', color: bestTrayColor };
  }

  // 2. Otherwise run the BigInt beam solver to find a winning cluster to lift
  let mask = 0n;
  for (const id of liftedIds) {
    mask |= 1n << BigInt(id);
  }

  const sol = solveWithBeam(clusters, numColors, trayCapacity, 32, mask, trayCounts, openCounts);
  if (sol.solved && sol.firstClusterId !== -1) {
    return { type: 'cluster', clusterId: sol.firstClusterId };
  }

  // 3. Fallback: pick any legal remaining cluster with smallest overflow
  let fallbackId = -1;
  let minOverflow = Infinity;
  const totalTray = sumArray(trayCounts);
  for (let i = 0; i < clusters.length; i++) {
    if (liftedIds.has(i)) continue;
    const cl = clusters[i];
    const openAfter = openCounts[cl.coverColor] + cl.targetHist[cl.coverColor];
    const overflow = Math.max(0, cl.cells.length - openAfter);
    if (totalTray + overflow <= trayCapacity && overflow < minOverflow) {
      minOverflow = overflow;
      fallbackId = i;
    }
  }
  if (fallbackId !== -1) {
    return { type: 'cluster', clusterId: fallbackId };
  }

  return { type: 'extraRow' };
}
