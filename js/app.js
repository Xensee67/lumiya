// Lumiya v1.0 App Controller — Navigation, Splashes, Quotes, Persistence, Photo Studio & Confetti
(function () {
  const STORAGE_KEY = 'lumiya_v1_state';
  const CUSTOM_KEY = 'lumiya_v1_custom_levels';

  const QUOTES = [
    { text: '«Творчество требует смелости отпустить суету и просто следовать за цветом.»', author: 'Анри Матисс' },
    { text: '«Красота рождается там, где порядок встречается с тихим вдохновением.»', author: 'Леонардо да Винчи' },
    { text: '«Великие вещи складываются из множества маленьких, бережно собранных деталей.»', author: 'Винсент Ван Гог' },
    { text: '«Цвет — это клавиши, глаза — молоточки, а душа — рояль со множеством струн.»', author: 'Василий Кандинский' },
    { text: '«Искусство смывает с души пыль повседневной суеты.»', author: 'Пабло Пикассо' },
    { text: '«Спокойствие ума — лучшая мастерская для прекрасного.»', author: 'Клод Моне' },
    { text: '«В каждой простой вещи скрыта гармония — нужно лишь не спешить её увидеть.»', author: 'Пьер Огюст Ренуар' },
    { text: '«Терпение и любовь к мелочам превращают хаос в картину.»', author: 'Густав Климт' },
    { text: '«Настоящий отдых — это когда руки заняты красивым делом, а мысли тихи.»', author: 'Оскар Уайльд' },
    { text: '«Свет и цвет способны вылечить любую усталость.»', author: 'Марк Шагал' }
  ];

  let state = {
    currentLevelId: 1,
    completedIds: [],
    totalGems: 0,
    bolts: 5,
    shuffles: 5,
    theme: 'ceramic',
    gemStyle: 'crystal',
    sfx: true,
    music: true,
    haptic: true
  };

  let customLevels = [];
  let activeLevel = null;
  let lastScreenBeforeSettings = 'home';
  let galleryFilter = 'all';
  let splashTimer = null;
  let splashAnim = null;
  let victoryReplayTimer = null;
  let confettiAnim = null;
  let lastVictoryData = null;

  // Photo studio state
  let photoImg = null;
  let photoMode = 'pixel';
  let photoGrid = 24;
  let photoColors = 8;
  let photoZoom = 1.0;
  let photoPanX = 0;
  let photoPanY = 0;
  let photoPreviewLevel = null;

  // ==================== STORAGE ====================
  function loadState() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
      if (saved) state = Object.assign(state, saved);
    } catch (_) {}
    try {
      const savedCustom = JSON.parse(localStorage.getItem(CUSTOM_KEY) || '[]');
      if (Array.isArray(savedCustom)) customLevels = savedCustom;
    } catch (_) {}
  }

  function saveState() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (_) {}
  }

  function saveCustomLevels() {
    try { localStorage.setItem(CUSTOM_KEY, JSON.stringify(customLevels)); } catch (_) {}
  }

  function showToast(msg) {
    const el = document.getElementById('toastEl');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(el._t);
    el._t = setTimeout(() => el.classList.remove('show'), 2200);
  }

  // ==================== HELPERS ====================
  function drawArtThumbnail(canvas, lv, size) {
    const ctx = canvas.getContext('2d');
    const rows = lv.grid.length, cols = lv.grid[0].length;
    const cell = Math.floor((size - 8) / Math.max(rows, cols));
    const ox = Math.floor((size - cols * cell) / 2);
    const oy = Math.floor((size - rows * cell) / 2);
    ctx.clearRect(0, 0, size, size);
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const ch = lv.grid[r][c];
        const hex = lv.palette[ch];
        if (!hex) continue;
        ctx.fillStyle = hex;
        ctx.fillRect(ox + c * cell, oy + r * cell, cell + 0.5, cell + 0.5);
      }
    }
  }

  function getNextBuiltInLevel() {
    const lv = window.LUMIYA_LEVELS.find(l => l.id === state.currentLevelId);
    return lv || window.LUMIYA_LEVELS[0];
  }

  function applyThemeAndAudio() {
    document.body.classList.remove('theme-parchment', 'theme-velvet');
    if (state.theme === 'parchment') document.body.classList.add('theme-parchment');
    if (state.theme === 'velvet') document.body.classList.add('theme-velvet');

    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.content = state.theme === 'velvet' ? '#171A26' : (state.theme === 'parchment' ? '#F4EBDA' : '#F8F2E9');
    }

    window.LumiyaGame.setAppearance({ gemStyle: state.gemStyle, isVelvet: state.theme === 'velvet' });
    window.LumiyaAudio.setConfig('sfx', state.sfx);
    window.LumiyaAudio.setConfig('music', state.music);
    window.LumiyaAudio.setConfig('haptic', state.haptic);

    document.getElementById('toggleSfx').classList.toggle('on', state.sfx);
    document.getElementById('toggleMusic').classList.toggle('on', state.music);
    document.getElementById('toggleHaptic').classList.toggle('on', state.haptic);
    document.getElementById('gemStyleToggle').textContent = state.gemStyle === 'crystal' ? 'Кристалл' : 'Подушка';
    document.querySelectorAll('#themeSwatches .swatch-btn').forEach(b => {
      b.classList.toggle('active', b.dataset.theme === state.theme);
    });
  }

  // ==================== SCREEN ROUTER ====================
  function showScreen(id) {
    if (splashAnim) { cancelAnimationFrame(splashAnim); splashAnim = null; }
    if (confettiAnim) { cancelAnimationFrame(confettiAnim); confettiAnim = null; }
    clearTimeout(splashTimer);

    document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
    document.getElementById('screen-' + id).classList.add('active');

    if (id === 'home') renderHome();
    if (id === 'gallery') renderGallery();
    if (id === 'photo') renderPhotoStudio();
    if (id === 'play') {
      requestAnimationFrame(() => window.LumiyaGame.resizeCanvas());
    }
  }

  // ==================== 1. STUDIO SPLASH (МОЗАИКА-СБОРКА) ====================
  function runStudioSplash() {
    showScreen('studio');
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const bgCv = document.getElementById('studioBgCanvas');
    bgCv.width = bgCv.clientWidth * dpr || 390 * dpr;
    bgCv.height = bgCv.clientHeight * dpr || 800 * dpr;
    const bctx = bgCv.getContext('2d');
    bctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const logoCv = document.getElementById('studioLogoCanvas');
    logoCv.width = 276 * dpr; logoCv.height = 86 * dpr;
    const lctx = logoCv.getContext('2d');
    lctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const pattern = [
      '1001011101001011101110111',
      '0110010001101010001000100',
      '0110011101011011101110111',
      '1001010001001000101000100',
      '1001011101001011101110111'
    ];
    const palette = ['#F43F5E', '#FF8C4B', '#F59E0B', '#10B981', '#38BDF8', '#A855F7'];
    const cs = 10.2;
    const ox = (276 - pattern[0].length * cs) / 2;
    const oy = (86 - pattern.length * cs) / 2;

    const cells = [];
    for (let r = 0; r < pattern.length; r++) {
      for (let c = 0; c < pattern[0].length; c++) {
        if (pattern[r][c] === '1') {
          const tx = ox + c * cs, ty = oy + r * cs;
          const a = Math.atan2(ty - 43, tx - 138);
          cells.push({
            tx, ty,
            sx: tx + Math.cos(a) * (66 + (c % 4) * 14),
            sy: ty + Math.sin(a) * (52 + (r % 3) * 16),
            delay: c * 1.2 + r * 1.5,
            col: palette[Math.floor(c / 4.2) % palette.length]
          });
        }
      }
    }

    let frame = 0;
    function easeOutBack(t) {
      const c1 = 1.70158, c3 = c1 + 1;
      return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
    }

    function loop() {
      frame++;
      lctx.clearRect(0, 0, 276, 86);
      for (const item of cells) {
        const local = Math.max(0, Math.min(1, (frame - item.delay) / 22));
        if (local <= 0) continue;
        const e = easeOutBack(local);
        const x = item.sx + (item.tx - item.sx) * e;
        const y = item.sy + (item.ty - item.sy) * e;
        lctx.globalAlpha = Math.min(1, local * 1.6);
        window.LumiyaGame.drawFacetedGem(lctx, x, y, cs, item.col, 'crystal');
      }
      lctx.globalAlpha = 1;
      if (frame < 120) splashAnim = requestAnimationFrame(loop);
    }
    loop();
    splashTimer = setTimeout(runTitleSplash, 2100);
  }

  // ==================== 2. LUMIYA TITLE SPLASH ====================
  function runTitleSplash() {
    showScreen('title');
    const loader = document.getElementById('titleLoaderFill');
    loader.style.animation = 'none'; loader.offsetHeight;
    loader.style.animation = 'loadProgress 1.8s cubic-bezier(0.22,1,0.36,1) forwards';
    splashTimer = setTimeout(() => showScreen('home'), 1850);
  }

  // ==================== 3. QUOTE SCREEN BEFORE LEVEL ====================
  function launchLevelWithQuote(lv) {
    activeLevel = lv;
    const q = QUOTES[Math.floor(Math.random() * QUOTES.length)];
    document.getElementById('quoteText').textContent = q.text;
    document.getElementById('quoteAuthor').textContent = q.author;
    document.getElementById('quoteLevelLabel').textContent = lv.isCustom
      ? `Подготовка: ${lv.name}`
      : `Уровень ${lv.id} — ${lv.name}`;

    showScreen('quote');
    const loader = document.getElementById('quoteLoaderFill');
    loader.style.animation = 'none'; loader.offsetHeight;
    loader.style.animation = 'loadProgress 1.45s cubic-bezier(0.22,1,0.36,1) forwards';

    const startNow = () => {
      clearTimeout(splashTimer);
      startGameplay(lv);
    };
    document.getElementById('quoteSplashTap').onclick = startNow;
    splashTimer = setTimeout(startNow, 1500);
  }

  function startGameplay(lv) {
    activeLevel = lv;
    document.getElementById('playLevelTitle').textContent = lv.isCustom ? lv.name : `Уровень ${lv.id}`;
    document.getElementById('comboPill').classList.remove('visible');
    document.getElementById('praiseText').textContent = '';
    document.getElementById('boltCountBadge').textContent = String(state.bolts);
    document.getElementById('shuffleCountBadge').textContent = String(state.shuffles);
    showScreen('play');
    window.LumiyaGame.loadLevel(lv);
  }

  // ==================== 4. HOME ====================
  function renderHome() {
    const lv = getNextBuiltInLevel();
    document.getElementById('totalGemsLabel').textContent = state.totalGems.toLocaleString('ru-RU');
    document.getElementById('homeChapterTag').textContent = `Глава ${lv.chapter} • ${lv.chapterName}`;
    document.getElementById('homeGridTag').textContent = `${lv.grid[0].length} × ${lv.grid.length} • ${Object.keys(lv.palette).length} оттенков`;
    document.getElementById('homeLevelTitle').textContent = `Уровень ${lv.id} — ${lv.name}`;
    document.getElementById('homePlayLabel').textContent = `Играть — Уровень ${lv.id}`;
    drawArtThumbnail(document.getElementById('homePreviewCanvas'), lv, 184);

    // Chapter progress (5 levels per chapter)
    const chLevels = window.LUMIYA_LEVELS.filter(x => x.chapter === lv.chapter);
    const doneInCh = chLevels.filter(x => state.completedIds.includes(x.id)).length;
    document.getElementById('homeChapterProgressText').textContent = `${doneInCh} / ${chLevels.length} артов`;
    const bar = document.getElementById('homeSegBar');
    bar.innerHTML = '';
    chLevels.forEach((_, idx) => {
      const seg = document.createElement('div');
      seg.className = 'seg' + (idx < doneInCh ? ' done' : '');
      bar.appendChild(seg);
    });
  }

  // ==================== 5. TRAY & PRAISE UI ====================
  function renderTrayUI(info) {
    const grid = document.getElementById('trayGrid');
    grid.style.gridTemplateColumns = `repeat(${info.cols}, 1fr)`;
    grid.innerHTML = '';
    for (let i = 0; i < info.capacity; i++) {
      const slot = document.createElement('div');
      slot.className = 'tray-slot';
      const key = info.tray[i];
      if (key) {
        if (key === info.selectedColor) slot.classList.add('selected-color');
        const gem = document.createElement('div');
        gem.className = 'tray-gem';
        gem.style.background = info.palette[key];
        gem.style.boxShadow = 'inset 1.5px 1.5px 2px rgba(255,255,255,0.48), inset -1.5px -1.5px 2px rgba(0,0,0,0.24)';
        slot.appendChild(gem);
        slot.addEventListener('click', () => window.LumiyaGame.selectTrayColor(key));
      }
      grid.appendChild(slot);
    }

    const hint = document.getElementById('trayHint');
    if (info.selectedColor) {
      hint.textContent = 'Цвет выбран — нажми на подсвеченный открытый слот на арте';
    } else if (info.tray.length === 0) {
      hint.textContent = 'Нажми на группу 3D-бусин на арте, чтобы убрать их в ряды';
    } else if (info.tray.length >= info.capacity) {
      hint.textContent = 'Ряды заполнены — выбери цвет внизу и верни его на арт';
    } else {
      hint.textContent = 'Выбери цвет в рядах или сними ещё бусины с поля';
    }
  }

  // ==================== 6. VICTORY & CONFETTI ====================
  function openVictory(data) {
    lastVictoryData = data;
    const lv = data.level;
    state.totalGems += data.totalGems;
    if (!lv.isCustom && !state.completedIds.includes(lv.id)) {
      state.completedIds.push(lv.id);
      if (state.completedIds.length % 3 === 0) {
        state.bolts++;
        state.shuffles++;
      }
    }
    if (!lv.isCustom && lv.id >= state.currentLevelId) {
      state.currentLevelId = Math.min(window.LUMIYA_LEVELS.length, lv.id + 1);
    }
    saveState();

    document.getElementById('victoryGemsLabel').textContent = `Самоцветы: +${data.totalGems}`;
    document.getElementById('victoryArtName').textContent = lv.name;
    document.getElementById('victoryNextBtn').textContent = lv.isCustom
      ? 'Вернуться в галерею'
      : `Уровень ${state.currentLevelId}`;

    showScreen('victory');
    playMosaicReplay();
    runConfetti();
  }

  function playMosaicReplay() {
    if (!lastVictoryData) return;
    if (victoryReplayTimer) clearInterval(victoryReplayTimer);
    const cv = document.getElementById('victoryCanvas');
    const ctx = cv.getContext('2d');
    const lv = lastVictoryData.level;
    const order = lastVictoryData.placedOrder;
    const rows = lv.grid.length, cols = lv.grid[0].length;
    const size = 220;
    const cell = Math.floor((size - 8) / Math.max(rows, cols));
    const ox = Math.floor((size - cols * cell) / 2);
    const oy = Math.floor((size - rows * cell) / 2);

    ctx.clearRect(0, 0, size, size);
    let idx = 0;
    const stepSize = Math.max(3, Math.ceil(order.length / 42));
    victoryReplayTimer = setInterval(() => {
      for (let i = 0; i < stepSize && idx < order.length; i++, idx++) {
        const pt = order[idx];
        const hex = lv.palette[lv.grid[pt.r][pt.c]];
        ctx.fillStyle = hex;
        ctx.fillRect(ox + pt.c * cell, oy + pt.r * cell, cell + 0.5, cell + 0.5);
      }
      if (idx >= order.length) {
        clearInterval(victoryReplayTimer);
        drawArtThumbnail(cv, lv, size);
      }
    }, 24);
  }

  function runConfetti() {
    const cv = document.getElementById('confettiCanvas');
    cv.width = cv.clientWidth || 380;
    cv.height = cv.clientHeight || 720;
    const ctx = cv.getContext('2d');
    const colors = ['#FF8C4B', '#F43F5E', '#38BDF8', '#10B981', '#FBBF24', '#A855F7'];
    const bits = Array.from({ length: 55 }, () => ({
      x: Math.random() * cv.width,
      y: -20 - Math.random() * 240,
      vx: (Math.random() - 0.5) * 2.2,
      vy: 2.2 + Math.random() * 2.8,
      rot: Math.random() * 6,
      vrot: (Math.random() - 0.5) * 0.16,
      w: 6 + Math.random() * 5,
      h: 4 + Math.random() * 4,
      col: colors[Math.floor(Math.random() * colors.length)]
    }));
    let frames = 0;
    function tick() {
      frames++;
      ctx.clearRect(0, 0, cv.width, cv.height);
      for (const b of bits) {
        b.x += b.vx; b.y += b.vy; b.rot += b.vrot;
        ctx.save();
        ctx.translate(b.x, b.y);
        ctx.rotate(b.rot);
        ctx.fillStyle = b.col;
        ctx.fillRect(-b.w / 2, -b.h / 2, b.w, b.h);
        ctx.restore();
      }
      if (frames < 180) confettiAnim = requestAnimationFrame(tick);
      else ctx.clearRect(0, 0, cv.width, cv.height);
    }
    tick();
  }

  // ==================== 7. GALLERY ====================
  function renderGallery() {
    const builtIn = window.LUMIYA_LEVELS;
    document.getElementById('galleryCountLabel').textContent = `${state.completedIds.length} / ${builtIn.length}`;
    const grid = document.getElementById('albumGrid');
    grid.innerHTML = '';

    const items = [];
    if (galleryFilter !== 'photo') {
      builtIn.forEach(lv => {
        const isDone = state.completedIds.includes(lv.id);
        if (galleryFilter === 'done' && !isDone) return;
        items.push({ lv, badge: isDone ? 'Собран' : `Ур. ${lv.id}`, cls: isDone ? 'done' : 'curr' });
      });
    }
    if (galleryFilter === 'all' || galleryFilter === 'photo') {
      customLevels.forEach(lv => {
        items.push({ lv, badge: 'Фото', cls: 'photo' });
      });
    }

    if (items.length === 0) {
      grid.innerHTML = `<div style="grid-column:1/-1;text-align:center;padding:34px 12px;color:var(--ink-muted);font-size:13.5px;font-weight:700;">Здесь пока пусто — соберите уровень или создайте мозаику из своего фото.</div>`;
      return;
    }

    items.forEach(item => {
      const card = document.createElement('div');
      card.className = 'album-card';
      card.innerHTML = `
        <span class="album-badge ${item.cls}">${item.badge}</span>
        <canvas width="124" height="124"></canvas>
        <div class="album-name">${item.lv.name}</div>
      `;
      drawArtThumbnail(card.querySelector('canvas'), item.lv, 124);
      card.addEventListener('click', () => {
        window.LumiyaAudio.playTap();
        launchLevelWithQuote(item.lv);
      });
      grid.appendChild(card);
    });
  }

  // ==================== 8. PHOTO STUDIO ====================
  function ensureDefaultSamplePhoto() {
    if (photoImg) return;
    // Generate warm sunset sample image so studio is immediately interactive before uploading
    const c = document.createElement('canvas');
    c.width = 256; c.height = 256;
    const ctx = c.getContext('2d');
    const g = ctx.createLinearGradient(0, 0, 0, 256);
    g.addColorStop(0, '#363E76'); g.addColorStop(0.55, '#DC6A7A'); g.addColorStop(1, '#FAC985');
    ctx.fillStyle = g; ctx.fillRect(0, 0, 256, 256);
    ctx.fillStyle = '#FFF5CC'; ctx.beginPath(); ctx.arc(172, 86, 34, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#573B68'; ctx.beginPath(); ctx.moveTo(0, 190); ctx.lineTo(82, 112); ctx.lineTo(175, 195); ctx.lineTo(256, 136); ctx.lineTo(256, 256); ctx.lineTo(0, 256); ctx.fill();
    ctx.fillStyle = '#2B2240'; ctx.beginPath(); ctx.moveTo(0, 214); ctx.lineTo(64, 168); ctx.lineTo(144, 224); ctx.lineTo(212, 174); ctx.lineTo(256, 208); ctx.lineTo(256, 256); ctx.lineTo(0, 256); ctx.fill();
    photoImg = c;
  }

  function renderPhotoStudio() {
    ensureDefaultSamplePhoto();
    const cv = document.getElementById('photoPreviewCanvas');
    const ctx = cv.getContext('2d');
    const size = 210;
    ctx.clearRect(0, 0, size, size);

    if (photoMode === 'orig') {
      const minDim = Math.min(photoImg.width, photoImg.height);
      const crop = minDim / photoZoom;
      const maxX = Math.max(0, (photoImg.width - crop) / 2);
      const maxY = Math.max(0, (photoImg.height - crop) / 2);
      const sx = (photoImg.width - crop) / 2 - photoPanX * maxX;
      const sy = (photoImg.height - crop) / 2 - photoPanY * maxY;
      ctx.drawImage(photoImg, sx, sy, crop, crop, 0, 0, size, size);
    } else {
      photoPreviewLevel = window.LumiyaPhoto.convertImageToLevel(photoImg, {
        gridSize: photoGrid,
        numColors: photoColors,
        zoom: photoZoom,
        panX: photoPanX,
        panY: photoPanY,
        name: document.getElementById('photoNameInput').value.trim() || 'Моя фото-мозаика'
      });
      drawArtThumbnail(cv, photoPreviewLevel, size);
    }
  }

  // ==================== WIRE EVENTS ====================
  function bindEvents() {
    // Fast-forward splashes on tap
    document.getElementById('studioSplashTap').addEventListener('click', () => { window.LumiyaAudio.unlock(); runTitleSplash(); });
    document.getElementById('titleSplashTap').addEventListener('click', () => { window.LumiyaAudio.unlock(); showScreen('home'); });

    // Bottom navigation
    document.querySelectorAll('[data-goto]').forEach(btn => {
      btn.addEventListener('click', () => {
        window.LumiyaAudio.unlock();
        window.LumiyaAudio.playTap();
        showScreen(btn.dataset.goto);
      });
    });

    // Home & Play buttons
    document.getElementById('homePlayBtn').addEventListener('click', () => {
      window.LumiyaAudio.unlock();
      window.LumiyaAudio.playTap();
      launchLevelWithQuote(getNextBuiltInLevel());
    });
    document.getElementById('homeSettingsBtn').addEventListener('click', () => {
      lastScreenBeforeSettings = 'home';
      window.LumiyaAudio.playTap();
      showScreen('settings');
    });
    document.getElementById('playSettingsBtn').addEventListener('click', () => {
      lastScreenBeforeSettings = 'play';
      window.LumiyaAudio.playTap();
      showScreen('settings');
    });
    document.getElementById('playBackBtn').addEventListener('click', () => {
      window.LumiyaAudio.playTap();
      showScreen('home');
    });
    document.getElementById('settingsBackBtn').addEventListener('click', () => {
      window.LumiyaAudio.playTap();
      showScreen(lastScreenBeforeSettings);
    });

    // Boosters
    document.getElementById('boosterBoltBtn').addEventListener('click', () => {
      if (state.bolts <= 0) { showToast('Пройди ещё 3 уровня для пополнения молний'); return; }
      if (window.LumiyaGame.useLightningBooster()) {
        state.bolts--;
        document.getElementById('boltCountBadge').textContent = String(state.bolts);
        saveState();
      }
    });
    document.getElementById('boosterShuffleBtn').addEventListener('click', () => {
      if (state.shuffles <= 0) { showToast('Пройди ещё 3 уровня для пополнения перемешиваний'); return; }
      if (window.LumiyaGame.useShuffleBooster()) {
        state.shuffles--;
        document.getElementById('shuffleCountBadge').textContent = String(state.shuffles);
        saveState();
        showToast('Бусины перемешаны');
      }
    });

    // Victory
    document.getElementById('replayMosaicBtn').addEventListener('click', () => {
      window.LumiyaAudio.playTap();
      playMosaicReplay();
    });
    document.getElementById('victoryNextBtn').addEventListener('click', () => {
      window.LumiyaAudio.playTap();
      if (lastVictoryData && lastVictoryData.level.isCustom) {
        showScreen('gallery');
      } else {
        launchLevelWithQuote(getNextBuiltInLevel());
      }
    });

    // Gallery filters
    document.querySelectorAll('#galleryFilters .filter-pill').forEach(btn => {
      btn.addEventListener('click', () => {
        galleryFilter = btn.dataset.filter;
        document.querySelectorAll('#galleryFilters .filter-pill').forEach(b => b.classList.toggle('active', b === btn));
        renderGallery();
      });
    });

    // Photo studio controls
    document.getElementById('photoFileInput').addEventListener('change', (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        const img = new Image();
        img.onload = () => {
          photoImg = img;
          photoZoom = 1; photoPanX = 0; photoPanY = 0;
          document.getElementById('photoZoomSlider').value = '1';
          document.getElementById('photoZoomVal').textContent = '1.0×';
          renderPhotoStudio();
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });

    document.querySelectorAll('#photoModeSwitch .mode-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        photoMode = btn.dataset.mode;
        document.querySelectorAll('#photoModeSwitch .mode-btn').forEach(b => b.classList.toggle('active', b === btn));
        renderPhotoStudio();
      });
    });
    document.getElementById('photoZoomSlider').addEventListener('input', (e) => {
      photoZoom = Number(e.target.value);
      document.getElementById('photoZoomVal').textContent = photoZoom.toFixed(1) + '×';
      renderPhotoStudio();
    });
    document.querySelectorAll('#photoGridOpts .chip-opt').forEach(btn => {
      btn.addEventListener('click', () => {
        photoGrid = Number(btn.dataset.grid);
        document.getElementById('photoGridVal').textContent = `${photoGrid} × ${photoGrid}`;
        document.querySelectorAll('#photoGridOpts .chip-opt').forEach(b => b.classList.toggle('active', b === btn));
        renderPhotoStudio();
      });
    });
    document.querySelectorAll('#photoColorOpts .chip-opt').forEach(btn => {
      btn.addEventListener('click', () => {
        photoColors = Number(btn.dataset.colors);
        document.getElementById('photoColorVal').textContent = `${photoColors} цветов`;
        document.querySelectorAll('#photoColorOpts .chip-opt').forEach(b => b.classList.toggle('active', b === btn));
        renderPhotoStudio();
      });
    });

    // Finger drag pan on photo preview
    const pCanvas = document.getElementById('photoPreviewCanvas');
    let dragging = false, lx = 0, ly = 0;
    pCanvas.addEventListener('pointerdown', (e) => { dragging = true; lx = e.clientX; ly = e.clientY; pCanvas.setPointerCapture(e.pointerId); });
    pCanvas.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      photoPanX = Math.max(-1, Math.min(1, photoPanX + (e.clientX - lx) / 90));
      photoPanY = Math.max(-1, Math.min(1, photoPanY + (e.clientY - ly) / 90));
      lx = e.clientX; ly = e.clientY;
      renderPhotoStudio();
    });
    pCanvas.addEventListener('pointerup', () => { dragging = false; });

    document.getElementById('photoCreateBtn').addEventListener('click', () => {
      window.LumiyaAudio.unlock();
      if (!photoPreviewLevel) renderPhotoStudio();
      const custom = Object.assign({}, photoPreviewLevel, {
        id: 'photo_' + Date.now(),
        name: document.getElementById('photoNameInput').value.trim() || `Моё фото #${customLevels.length + 1}`
      });
      customLevels.unshift(custom);
      saveCustomLevels();
      showToast('Арт добавлен в Галерею');
      launchLevelWithQuote(custom);
    });

    // Settings
    document.getElementById('toggleSfx').addEventListener('click', () => { state.sfx = !state.sfx; applyThemeAndAudio(); saveState(); });
    document.getElementById('toggleMusic').addEventListener('click', () => { state.music = !state.music; applyThemeAndAudio(); saveState(); });
    document.getElementById('toggleHaptic').addEventListener('click', () => { state.haptic = !state.haptic; applyThemeAndAudio(); saveState(); });
    document.querySelectorAll('#themeSwatches .swatch-btn').forEach(btn => {
      btn.addEventListener('click', () => { state.theme = btn.dataset.theme; applyThemeAndAudio(); saveState(); });
    });
    document.getElementById('gemStyleToggle').addEventListener('click', () => {
      state.gemStyle = state.gemStyle === 'crystal' ? 'cushion' : 'crystal';
      applyThemeAndAudio(); saveState();
    });
    document.getElementById('openResetModalBtn').addEventListener('click', () => document.getElementById('resetModal').classList.add('open'));
    document.getElementById('cancelResetBtn').addEventListener('click', () => document.getElementById('resetModal').classList.remove('open'));
    document.getElementById('confirmResetBtn').addEventListener('click', () => {
      state.currentLevelId = 1; state.completedIds = []; state.totalGems = 0; state.bolts = 5; state.shuffles = 5;
      saveState();
      document.getElementById('resetModal').classList.remove('open');
      showToast('Прогресс сброшен');
      showScreen('home');
    });
  }

  // ==================== BOOT ====================
  window.addEventListener('load', () => {
    loadState();
    window.LumiyaGame.init(document.getElementById('gameBoardCanvas'), {
      onTrayUpdate: renderTrayUI,
      onProgress: (placed, total) => {
        const pct = total > 0 ? Math.round((placed / total) * 100) : 0;
        document.getElementById('playProgressLabel').textContent = `${pct}%`;
      },
      onPraise: (info) => {
        const pill = document.getElementById('comboPill');
        pill.classList.add('visible');
        document.getElementById('comboCounter').textContent = String(info.combo);
        if (info.text) {
          const el = document.getElementById('praiseText');
          el.textContent = info.text;
          el.style.color = info.color;
          el.classList.remove('pop');
          el.offsetHeight;
          el.classList.add('pop');
        }
      },
      onVictory: openVictory
    });
    applyThemeAndAudio();
    bindEvents();

    // Register Service Worker for offline PWA
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }

    runStudioSplash();
  });
})();
