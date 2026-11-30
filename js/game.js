// Lumiya Core Engine — 1-to-1 Colorever Mechanics (60-120 FPS Render-on-Demand)
window.LumiyaGame = (function () {
  const PRAISE_TIERS = [
    { text: 'Хорошо!', color: '#78C828' },
    { text: 'Отлично!', color: '#38B6FF' },
    { text: 'Прекрасно!', color: '#A855F7' },
    { text: 'Восхитительно!', color: '#F59E0B' },
    { text: 'Потрясающе!', color: '#EC4899' },
    { text: 'Безупречно!', color: '#10B981' },
    { text: 'Невероятно!', color: '#FF5733' }
  ];

  let canvas = null;
  let ctx = null;
  let dpr = 1;
  let boardPx = 320;
  let cellSize = 14;
  let ox = 0, oy = 0;

  let level = null;
  let rows = 0, cols = 0;
  // Each cell: null (outside silhouette) OR { r, c, target: 'K', gem: 'P'|null, state: 'MISPLACED'|'EMPTY'|'PLACED' }
  let cells = [];
  let totalGems = 0;
  let placedGems = 0;

  // Tray state
  let trayCols = 12, trayRows = 3, trayCapacity = 36;
  let tray = []; // array of color keys, always auto-grouped by color
  let selectedTrayColor = null;

  // Juice & Animations
  let flights = []; // flying gems in parabolic arcs
  let particles = [];
  let pulsePhase = 0;
  let animId = null;
  let comboCount = 0;
  let praiseTier = 0;
  let completedColors = new Set();
  let placedOrder = []; // recorded for victory mosaic replay!
  let gemStyle = 'crystal';
  let isVelvet = false;

  // Callbacks to UI
  let hooks = {
    onTrayUpdate: () => {},
    onPraise: () => {},
    onProgress: () => {},
    onVictory: () => {}
  };

  function roundRect(c, x, y, w, h, r) {
    c.beginPath();
    c.moveTo(x + r, y);
    c.arcTo(x + w, y, x + w, y + h, r);
    c.arcTo(x + w, y + h, x, y + h, r);
    c.arcTo(x, y + h, x, y, r);
    c.arcTo(x, y, x + w, y, r);
    c.closePath();
  }

  function drawFacetedGem(c, x, y, size, color, style) {
    const pad = Math.max(0.6, size * 0.055);
    const s = size - pad * 2;
    const r = style === 'cushion' ? s * 0.34 : s * 0.22;
    const gx = x + pad;
    const gy = y + pad;

    c.save();
    roundRect(c, gx, gy, s, s, r);
    c.fillStyle = color;
    c.fill();

    c.strokeStyle = 'rgba(0,0,0,0.22)';
    c.lineWidth = Math.max(0.75, size * 0.048);
    c.stroke();

    if (style === 'crystal') {
      c.beginPath();
      c.moveTo(gx + r * 0.5, gy + r * 0.5);
      c.lineTo(gx + s - r * 0.5, gy + r * 0.5);
      c.lineTo(gx + s * 0.72, gy + s * 0.28);
      c.lineTo(gx + s * 0.28, gy + s * 0.28);
      c.closePath();
      c.fillStyle = 'rgba(255,255,255,0.44)';
      c.fill();

      c.beginPath();
      c.moveTo(gx + r * 0.5, gy + r * 0.5);
      c.lineTo(gx + s * 0.28, gy + s * 0.28);
      c.lineTo(gx + s * 0.28, gy + s * 0.72);
      c.lineTo(gx + r * 0.5, gy + s - r * 0.5);
      c.closePath();
      c.fillStyle = 'rgba(255,255,255,0.22)';
      c.fill();

      c.beginPath();
      c.moveTo(gx + s - r * 0.5, gy + s - r * 0.5);
      c.lineTo(gx + r * 0.5, gy + s - r * 0.5);
      c.lineTo(gx + s * 0.28, gy + s * 0.72);
      c.lineTo(gx + s * 0.72, gy + s * 0.72);
      c.closePath();
      c.fillStyle = 'rgba(0,0,0,0.24)';
      c.fill();

      const m = s * 0.27;
      roundRect(c, gx + m, gy + m, s - m * 2, s - m * 2, Math.max(0.8, s * 0.08));
      c.fillStyle = 'rgba(255,255,255,0.28)';
      c.fill();

      c.beginPath();
      c.arc(gx + s * 0.34, gy + s * 0.32, Math.max(0.7, s * 0.075), 0, Math.PI * 2);
      c.fillStyle = 'rgba(255,255,255,0.85)';
      c.fill();
    } else {
      const grad = c.createRadialGradient(gx + s * 0.32, gy + s * 0.28, s * 0.05, gx + s * 0.5, gy + s * 0.5, s * 0.72);
      grad.addColorStop(0, 'rgba(255,255,255,0.55)');
      grad.addColorStop(0.45, 'rgba(255,255,255,0.06)');
      grad.addColorStop(1, 'rgba(0,0,0,0.24)');
      roundRect(c, gx, gy, s, s, r);
      c.fillStyle = grad;
      c.fill();
    }
    c.restore();
  }

  function init(canvasEl, callbacks) {
    canvas = canvasEl;
    ctx = canvas.getContext('2d');
    hooks = Object.assign(hooks, callbacks || {});
    canvas.addEventListener('pointerdown', handleBoardTap);
    window.addEventListener('resize', resizeCanvas);
  }

  function resizeCanvas() {
    if (!canvas || !level) return;
    const parent = canvas.parentElement;
    if (!parent) return;
    const availW = Math.min(parent.clientWidth - 12, 420);
    const availH = Math.min(parent.clientHeight - 8, 420);
    boardPx = Math.max(220, Math.floor(Math.min(availW, availH)));
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.style.width = boardPx + 'px';
    canvas.style.height = boardPx + 'px';
    canvas.width = Math.round(boardPx * dpr);
    canvas.height = Math.round(boardPx * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    cellSize = Math.floor((boardPx - 8) / Math.max(rows, cols));
    ox = Math.floor((boardPx - cols * cellSize) / 2);
    oy = Math.floor((boardPx - rows * cellSize) / 2);
    requestRender();
  }

  // Build clustered derangement so board has satisfying groups of misplaced gems!
  function buildClusteredScramble(activeCells) {
    const counts = {};
    for (const cell of activeCells) {
      counts[cell.target] = (counts[cell.target] || 0) + 1;
    }

    // Group active cells into spatial patches via greedy BFS chunks (size 6..18)
    const unassigned = new Set(activeCells);
    const patches = [];
    const dirs = [[1,0],[-1,0],[0,1],[0,-1]];

    while (unassigned.size > 0) {
      const seed = unassigned.values().next().value;
      const patch = [];
      const queue = [seed];
      unassigned.delete(seed);
      const targetLen = 8 + Math.floor(Math.random() * 12);
      while (queue.length > 0 && patch.length < targetLen) {
        const cur = queue.shift();
        patch.push(cur);
        for (const [dr, dc] of dirs) {
          const nr = cur.r + dr, nc = cur.c + dc;
          if (nr >= 0 && nr < rows && nc >= 0 && nc < cols) {
            const nb = cells[nr][nc];
            if (nb && unassigned.has(nb)) {
              unassigned.delete(nb);
              queue.push(nb);
            }
          }
        }
      }
      patches.push(patch);
    }

    // Assign colors to patches preferring color != cell.target, preserving EXACT total counts
    const remaining = { ...counts };
    const colorKeys = Object.keys(counts);

    for (const patch of patches) {
      for (const cell of patch) {
        // Pick available color that doesn't match cell.target, preferring the one with highest remaining count
        let bestColor = null;
        let bestScore = -1;
        for (const k of colorKeys) {
          if (remaining[k] <= 0) continue;
          const penalty = (k === cell.target) ? -1000 : 0;
          const score = remaining[k] + penalty + Math.random() * 2;
          if (score > bestScore) { bestScore = score; bestColor = k; }
        }
        cell.gem = bestColor;
        remaining[bestColor]--;
      }
    }

    // Fix any accidental self-matches via clean swaps
    for (const cell of activeCells) {
      if (cell.gem === cell.target) {
        const swap = activeCells.find(other =>
          other !== cell && other.gem !== cell.target && cell.gem !== other.target
        );
        if (swap) {
          const tmp = cell.gem;
          cell.gem = swap.gem;
          swap.gem = tmp;
        }
      }
    }

    // Set initial states
    placedGems = 0;
    for (const cell of activeCells) {
      if (cell.gem === cell.target) {
        cell.state = 'PLACED';
        placedGems++;
      } else {
        cell.state = 'MISPLACED';
      }
    }
  }

  function loadLevel(lv) {
    level = lv;
    rows = lv.grid.length;
    cols = lv.grid[0].length;
    cells = [];
    const activeCells = [];

    for (let r = 0; r < rows; r++) {
      const rowArr = [];
      for (let c = 0; c < cols; c++) {
        const ch = lv.grid[r][c];
        if (ch === '.' || !lv.palette[ch]) {
          rowArr.push(null);
        } else {
          const obj = { r, c, target: ch, gem: null, state: 'MISPLACED' };
          rowArr.push(obj);
          activeCells.push(obj);
        }
      }
      cells.push(rowArr);
    }

    totalGems = activeCells.length;
    placedOrder = [];
    completedColors = new Set();
    comboCount = 0;
    praiseTier = 0;
    flights = [];
    particles = [];
    tray = [];
    selectedTrayColor = null;

    // Adaptive tray sizing matching Colorever
    const maxDim = Math.max(rows, cols);
    if (maxDim <= 16) { trayRows = 2; trayCols = 12; }
    else if (maxDim <= 22) { trayRows = 3; trayCols = 14; }
    else { trayRows = 4; trayCols = 16; }
    trayCapacity = trayRows * trayCols;

    buildClusteredScramble(activeCells);
    resizeCanvas();
    notifyTray();
    hooks.onProgress(placedGems, totalGems);
    requestRender();
  }

  function sortTray() {
    const order = Object.keys(level.palette);
    tray.sort((a, b) => order.indexOf(a) - order.indexOf(b));
    if (selectedTrayColor && !tray.includes(selectedTrayColor)) {
      selectedTrayColor = null;
    }
  }

  function notifyTray() {
    sortTray();
    hooks.onTrayUpdate({
      tray: tray.slice(),
      rows: trayRows,
      cols: trayCols,
      capacity: trayCapacity,
      selectedColor: selectedTrayColor,
      palette: level.palette
    });
  }

  function selectTrayColor(colorKey) {
    if (!tray.includes(colorKey)) return;
    selectedTrayColor = (selectedTrayColor === colorKey) ? null : colorKey;
    window.LumiyaAudio.playTap();
    notifyTray();
    requestRender();
  }

  function getConnectedCluster(startCell, matchFn) {
    const visited = new Set([`${startCell.r},${startCell.c}`]);
    const queue = [startCell];
    const result = [];
    const dirs = [[1,0],[-1,0],[0,1],[0,-1]];
    while (queue.length > 0) {
      const cur = queue.shift();
      result.push(cur);
      for (const [dr, dc] of dirs) {
        const nr = cur.r + dr, nc = cur.c + dc;
        if (nr >= 0 && nr < rows && nc >= 0 && nc < cols) {
          const nb = cells[nr][nc];
          const key = `${nr},${nc}`;
          if (nb && !visited.has(key) && matchFn(nb)) {
            visited.add(key);
            queue.push(nb);
          }
        }
      }
    }
    return result;
  }

  function spawnSparkles(x, y, hexColor, count = 4) {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 0.8 + Math.random() * 2.2;
      particles.push({
        x, y,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd - 0.5,
        life: 1,
        color: i % 2 === 0 ? '#FFFFFF' : hexColor,
        size: 1.8 + Math.random() * 2.2
      });
    }
  }

  function checkColorCompleted(colorKey) {
    if (completedColors.has(colorKey)) return false;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const cell = cells[r][c];
        if (cell && cell.target === colorKey && cell.state !== 'PLACED') return false;
      }
    }
    completedColors.add(colorKey);
    return true;
  }

  function handleBoardTap(e) {
    if (!level) return;
    window.LumiyaAudio.unlock();
    const rect = canvas.getBoundingClientRect();
    const px = e.clientX - rect.left;
    const py = e.clientY - rect.top;
    const c = Math.floor((px - ox) / cellSize);
    const r = Math.floor((py - oy) / cellSize);
    if (r < 0 || r >= rows || c < 0 || c >= cols) return;
    const cell = cells[r][c];
    if (!cell) return;

    // CASE 1: Tapped an EMPTY slot → Place from tray if matching color selected!
    if (cell.state === 'EMPTY') {
      if (!selectedTrayColor) {
        // Gentle hint: if this color IS in the tray, auto-select it so player sees the flow
        if (tray.includes(cell.target)) {
          selectedTrayColor = cell.target;
          window.LumiyaAudio.playTap();
          notifyTray();
          requestRender();
        } else {
          window.LumiyaAudio.playWrong();
        }
        return;
      }

      if (selectedTrayColor !== cell.target) {
        window.LumiyaAudio.playWrong();
        return;
      }

      // Find all connected EMPTY slots of this target color
      const openRegion = getConnectedCluster(cell, nb => nb.state === 'EMPTY' && nb.target === cell.target);
      const availInTray = tray.filter(k => k === selectedTrayColor).length;
      const toPlace = openRegion.slice(0, availInTray);
      if (toPlace.length === 0) return;

      const placingColor = selectedTrayColor;
      // Remove from tray
      let removed = 0;
      tray = tray.filter(k => {
        if (k === placingColor && removed < toPlace.length) { removed++; return false; }
        return true;
      });

      const now = performance.now();
      const hex = level.palette[placingColor];
      toPlace.forEach((targetCell, idx) => {
        targetCell.gem = placingColor;
        targetCell.state = 'PLACED';
        placedGems++;
        placedOrder.push({ r: targetCell.r, c: targetCell.c });

        const tx = ox + targetCell.c * cellSize;
        const ty = oy + targetCell.r * cellSize;
        flights.push({
          sx: boardPx * 0.5 + (Math.random() - 0.5) * 90,
          sy: boardPx + 18,
          tx, ty,
          color: hex,
          start: now + idx * 17,
          dur: 270,
          cell: targetCell,
          dir: 'UP',
          idx,
          total: toPlace.length,
          soundPlayed: false
        });
      });

      comboCount += toPlace.length;
      const finishedColor = checkColorCompleted(placingColor);
      if (finishedColor || toPlace.length >= 6) {
        const tier = PRAISE_TIERS[Math.min(praiseTier, PRAISE_TIERS.length - 1)];
        praiseTier++;
        hooks.onPraise({ text: tier.text, color: tier.color, combo: comboCount, fullColor: finishedColor });
        window.LumiyaAudio.playPraise(praiseTier - 1);
      } else {
        hooks.onPraise({ text: null, combo: comboCount });
      }

      notifyTray();
      hooks.onProgress(placedGems, totalGems);
      requestRender();

      if (placedGems >= totalGems) {
        setTimeout(() => {
          window.LumiyaAudio.playVictory();
          hooks.onVictory({ level, totalGems, placedOrder });
        }, Math.min(700, toPlace.length * 17 + 300));
      }
      return;
    }

    // CASE 2: Tapped a MISPLACED 3D gem → Pick up connected cluster into tray!
    if (cell.state === 'MISPLACED') {
      const freeSlots = trayCapacity - tray.length;
      if (freeSlots <= 0) {
        window.LumiyaAudio.playWrong();
        return;
      }
      const gemColor = cell.gem;
      const cluster = getConnectedCluster(cell, nb => nb.state === 'MISPLACED' && nb.gem === gemColor);
      const take = cluster.slice(0, freeSlots);
      const now = performance.now();
      const hex = level.palette[gemColor];

      take.forEach((srcCell, idx) => {
        srcCell.gem = null;
        srcCell.state = 'EMPTY';
        tray.push(gemColor);
        flights.push({
          sx: ox + srcCell.c * cellSize,
          sy: oy + srcCell.r * cellSize,
          tx: boardPx * 0.5 + (Math.random() - 0.5) * 110,
          ty: boardPx + 18,
          color: hex,
          start: now + idx * 15,
          dur: 240,
          cell: srcCell,
          dir: 'DOWN',
          idx,
          total: take.length,
          soundPlayed: false
        });
      });

      window.LumiyaAudio.haptic('light');
      notifyTray();
      requestRender();
    }
  }

  // Booster 1: Lightning (auto-completes up to 14 cells of an open or needed color!)
  function useLightningBooster() {
    if (!level || placedGems >= totalGems) return false;
    window.LumiyaAudio.unlock();

    // Find best color that still has unplaced cells
    let targetColor = null;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const cell = cells[r][c];
        if (cell && cell.state === 'EMPTY') { targetColor = cell.target; break; }
      }
      if (targetColor) break;
    }
    if (!targetColor) {
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const cell = cells[r][c];
          if (cell && cell.state !== 'PLACED') { targetColor = cell.target; break; }
        }
        if (targetColor) break;
      }
    }
    if (!targetColor) return false;

    // Collect up to 16 unplaced target cells of targetColor and place matching gems from tray/board
    const neededCells = [];
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const cell = cells[r][c];
        if (cell && cell.target === targetColor && cell.state !== 'PLACED') {
          neededCells.push(cell);
        }
      }
    }
    const batch = neededCells.slice(0, 16);
    const now = performance.now();
    const hex = level.palette[targetColor];

    batch.forEach((destCell, idx) => {
      // If destCell currently has a wrong gem on it, move that wrong gem to a free spot or tray
      const displaced = destCell.state === 'MISPLACED' ? destCell.gem : null;

      // Remove one targetColor gem from tray first, or from another MISPLACED cell
      const tIdx = tray.indexOf(targetColor);
      let sx = boardPx * 0.5, sy = boardPx + 18;
      if (tIdx !== -1) {
        tray.splice(tIdx, 1);
      } else {
        // Find another cell holding targetColor
        let donor = null;
        for (let r = 0; r < rows && !donor; r++) {
          for (let c = 0; c < cols && !donor; c++) {
            const x = cells[r][c];
            if (x && x !== destCell && x.state === 'MISPLACED' && x.gem === targetColor) donor = x;
          }
        }
        if (donor) {
          sx = ox + donor.c * cellSize;
          sy = oy + donor.r * cellSize;
          if (displaced && displaced !== donor.target) {
            donor.gem = displaced;
          } else {
            donor.gem = null;
            donor.state = 'EMPTY';
            if (displaced) tray.push(displaced);
          }
        } else if (displaced) {
          tray.push(displaced);
        }
      }
      if (tIdx !== -1 && displaced) {
        tray.push(displaced);
      }

      destCell.gem = targetColor;
      destCell.state = 'PLACED';
      placedGems++;
      placedOrder.push({ r: destCell.r, c: destCell.c });

      flights.push({
        sx, sy,
        tx: ox + destCell.c * cellSize,
        ty: oy + destCell.r * cellSize,
        color: hex,
        start: now + idx * 18,
        dur: 280,
        cell: destCell,
        dir: 'UP',
        idx,
        total: batch.length,
        soundPlayed: false
      });
    });

    comboCount += batch.length;
    const tier = PRAISE_TIERS[Math.min(praiseTier, PRAISE_TIERS.length - 1)];
    praiseTier++;
    hooks.onPraise({ text: tier.text, color: tier.color, combo: comboCount, fullColor: checkColorCompleted(targetColor) });
    window.LumiyaAudio.playPraise(praiseTier - 1);
    notifyTray();
    hooks.onProgress(placedGems, totalGems);
    requestRender();

    if (placedGems >= totalGems) {
      setTimeout(() => {
        window.LumiyaAudio.playVictory();
        hooks.onVictory({ level, totalGems, placedOrder });
      }, Math.min(700, batch.length * 18 + 320));
    }
    return true;
  }

  // Booster 2: Shuffle remaining misplaced gems (and frees tray if stuck)
  function useShuffleBooster() {
    if (!level || placedGems >= totalGems) return false;
    window.LumiyaAudio.unlock();
    const misplaced = [];
    const emptyCells = [];
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const cell = cells[r][c];
        if (!cell) continue;
        if (cell.state === 'MISPLACED') misplaced.push(cell);
        else if (cell.state === 'EMPTY') emptyCells.push(cell);
      }
    }
    // If tray is crowded and there are empty cells, put half of tray back into empty cells to open space
    while (tray.length > Math.floor(trayCapacity * 0.4) && emptyCells.length > 0) {
      const targetEmpty = emptyCells.pop();
      const gKey = tray.pop();
      if (gKey === targetEmpty.target) {
        targetEmpty.gem = gKey;
        targetEmpty.state = 'PLACED';
        placedGems++;
        placedOrder.push({ r: targetEmpty.r, c: targetEmpty.c });
      } else {
        targetEmpty.gem = gKey;
        targetEmpty.state = 'MISPLACED';
        misplaced.push(targetEmpty);
      }
    }
    // Fisher-Yates shuffle on misplaced gems
    for (let i = misplaced.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = misplaced[i].gem;
      misplaced[i].gem = misplaced[j].gem;
      misplaced[j].gem = tmp;
    }
    window.LumiyaAudio.playPraise(1);
    notifyTray();
    hooks.onProgress(placedGems, totalGems);
    requestRender();
    return true;
  }

  function setAppearance(opts) {
    if (opts.gemStyle) gemStyle = opts.gemStyle;
    if (typeof opts.isVelvet === 'boolean') isVelvet = opts.isVelvet;
    requestRender();
  }

  function requestRender() {
    if (!animId) animId = requestAnimationFrame(renderFrame);
  }

  function renderFrame(now) {
    animId = null;
    if (!ctx || !level) return;

    ctx.clearRect(0, 0, boardPx, boardPx);

    // Track cells currently in-flight UP so we don't draw them landed early
    const inFlightUp = new Set();
    for (const f of flights) {
      if (f.dir === 'UP' && now < f.start + f.dur) inFlightUp.add(f.cell);
    }

    pulsePhase += 0.08;
    const pulseAlpha = 0.55 + 0.45 * Math.sin(pulsePhase);

    // Draw board cells
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const cell = cells[r][c];
        if (!cell) continue;
        const x = ox + c * cellSize;
        const y = oy + r * cellSize;
        const targetHex = level.palette[cell.target];

        if (cell.state === 'PLACED' && !inFlightUp.has(cell)) {
          // Smooth, flat, seamless pixel art!
          ctx.fillStyle = targetHex;
          ctx.fillRect(x, y, cellSize + 0.5, cellSize + 0.5);
        } else if (cell.state === 'EMPTY' || inFlightUp.has(cell)) {
          // Recessed colored target socket
          ctx.fillStyle = targetHex;
          ctx.fillRect(x, y, cellSize, cellSize);
          const inset = Math.max(1.5, cellSize * 0.17);
          ctx.fillStyle = isVelvet ? 'rgba(18,20,30,0.62)' : 'rgba(255,250,244,0.62)';
          roundRect(ctx, x + inset, y + inset, cellSize - inset * 2, cellSize - inset * 2, Math.max(1.5, cellSize * 0.16));
          ctx.fill();

          // Highlight matching open slots when a tray color is selected!
          if (selectedTrayColor && cell.target === selectedTrayColor && !inFlightUp.has(cell)) {
            ctx.strokeStyle = `rgba(255,255,255,${pulseAlpha})`;
            ctx.lineWidth = Math.max(1.4, cellSize * 0.12);
            ctx.strokeRect(x + 0.8, y + 0.8, cellSize - 1.6, cellSize - 1.6);
          }
        } else {
          // MISPLACED: target color peeks slightly at edges + 3D faceted gem on top
          ctx.fillStyle = targetHex;
          ctx.fillRect(x, y, cellSize, cellSize);
          drawFacetedGem(ctx, x, y, cellSize, level.palette[cell.gem], gemStyle);
        }
      }
    }

    // Draw parabolic flying gems
    const nextFlights = [];
    for (const f of flights) {
      if (now < f.start) {
        nextFlights.push(f);
        continue;
      }
      if (!f.soundPlayed) {
        f.soundPlayed = true;
        window.LumiyaAudio.playGemStep(f.idx, f.total, f.dir === 'UP');
      }
      const t = Math.min(1, (now - f.start) / f.dur);
      const ease = 1 - Math.pow(1 - t, 3);
      const arc = Math.sin(t * Math.PI) * (f.dir === 'UP' ? -34 : -22);
      const cx = f.sx + (f.tx - f.sx) * ease;
      const cy = f.sy + (f.ty - f.sy) * ease + arc;
      const scale = 1 + Math.sin(t * Math.PI) * 0.25;
      const sz = cellSize * scale;
      drawFacetedGem(ctx, cx - (sz - cellSize) / 2, cy - (sz - cellSize) / 2, sz, f.color, gemStyle);

      if (t < 1) {
        nextFlights.push(f);
      } else if (f.dir === 'UP') {
        spawnSparkles(f.tx + cellSize / 2, f.ty + cellSize / 2, f.color, 3);
      }
    }
    flights = nextFlights;

    // Draw sparkle particles
    const nextParticles = [];
    for (const p of particles) {
      p.x += p.vx;
      p.y += p.vy;
      p.life -= 0.055;
      if (p.life > 0) {
        ctx.globalAlpha = p.life;
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size * p.life, 0, Math.PI * 2);
        ctx.fill();
        nextParticles.push(p);
      }
    }
    ctx.globalAlpha = 1;
    particles = nextParticles;

    // Render-on-demand: keep animating ONLY while flights, particles, or tray-selection pulse are active!
    if (flights.length > 0 || particles.length > 0 || selectedTrayColor) {
      animId = requestAnimationFrame(renderFrame);
    }
  }

  return {
    init,
    loadLevel,
    resizeCanvas,
    selectTrayColor,
    useLightningBooster,
    useShuffleBooster,
    setAppearance,
    drawFacetedGem
  };
})();
