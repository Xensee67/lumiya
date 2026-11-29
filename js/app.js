import { CHAPTERS, LEVELS, getLevelById } from './data/levels.js';
import { pickRandomQuote } from './data/quotes.js';
import { GameBoard } from './engine/board.js';
import { applyTheme } from './render/themes.js';
import { CanvasRenderer } from './render/canvas-renderer.js';
import { soundEngine } from './audio/sound-engine.js';
import { convertPhotoToLevel } from './converter/photo-converter.js';
import { storage } from './pwa/storage.js';

let profile = null;
let currentTheme = null;
let activeBoard = null;
let renderer = null;
let activeAlbumTab = '1';
let pendingPhotoImg = null;
let pendingPhotoLevel = null;
let photoGridSize = 18;
let photoColorCount = 7;
let toastTimer = null;
let waitingSw = null;

// ============================================================================
// UI Helpers
// ============================================================================

function $(id) {
  return document.getElementById(id);
}

function showScreen(screenId) {
  document.querySelectorAll('.screen').forEach((el) => {
    el.classList.toggle('active', el.id === screenId);
  });
}

function openModal(modalId) {
  const el = $(modalId);
  if (el) el.classList.add('open');
}

function closeModal(modalId) {
  const el = $(modalId);
  if (el) el.classList.remove('open');
}

function showToast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.add('show');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2400);
}

/**
 * Renders a crisp miniature mosaic thumbnail (completed full color or soft preview silhouette).
 */
function renderMiniArt(canvas, level, revealed = true) {
  const ctx = canvas.getContext('2d');
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);

  const cell = Math.floor(Math.min(w / level.width, h / level.height));
  const ox = Math.floor((w - cell * level.width) / 2);
  const oy = Math.floor((h - cell * level.height) / 2);

  for (let r = 0; r < level.height; r++) {
    for (let c = 0; c < level.width; c++) {
      const col = level.grid[r][c];
      if (col < 0) continue;
      const cx = ox + c * cell + cell * 0.5;
      const cy = oy + r * cell + cell * 0.5;
      const rad = Math.max(1.5, cell * 0.43);

      ctx.beginPath();
      ctx.arc(cx, cy, rad, 0, Math.PI * 2);
      if (revealed) {
        ctx.fillStyle = level.palette[col];
        ctx.fill();
        // Soft ceramic highlight dot
        ctx.beginPath();
        ctx.arc(cx - rad * 0.25, cy - rad * 0.25, rad * 0.25, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(255,255,255,0.45)';
        ctx.fill();
      } else {
        // Gentle muted silhouette with a few hinted pastel beads
        const showHintBead = (r + c) % 7 === 0;
        ctx.fillStyle = showHintBead ? level.palette[col] : 'rgba(130, 108, 92, 0.22)';
        ctx.globalAlpha = showHintBead ? 0.65 : 1;
        ctx.fill();
        ctx.globalAlpha = 1;
      }
    }
  }
}

// ============================================================================
// Splash -> Quote ("Нить бусин") -> Menu Flow
// ============================================================================

async function runOpeningSequence() {
  showScreen('screen-splash');

  const { index, quote } = pickRandomQuote(profile.lastQuoteIndex);
  profile.lastQuoteIndex = index;
  storage.save(profile);
  $('quote-text').textContent = `«${quote.text}»`;

  const reduced = profile.settings.reducedMotion;
  await wait(reduced ? 700 : 1450);

  showScreen('screen-quote');
  const beads = Array.from(document.querySelectorAll('#quote-beads .load-bead'));
  beads.forEach((b) => b.classList.remove('lit'));

  const stepDelay = reduced ? 90 : 230;
  for (let i = 0; i < beads.length; i++) {
    await wait(stepDelay);
    beads[i].classList.add('lit');
  }

  await wait(reduced ? 200 : 420);
  renderMenu();
  showScreen('screen-menu');
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// ============================================================================
// Main Menu ("Стол мастера")
// ============================================================================

function getActiveChapter() {
  const curId = Number(profile.currentLevelId) || 1;
  return CHAPTERS.find((ch) => ch.levelIds.includes(curId)) || CHAPTERS[0];
}

function renderMenu() {
  const chapter = getActiveChapter();
  const curLevel = getLevelById(profile.currentLevelId, profile.customLevels);

  $('menu-chapter-roman').textContent = chapter.roman;
  $('menu-chapter-title').textContent = chapter.title;

  // Render 10-bead progress thread
  const beadsWrap = $('chapter-beads');
  beadsWrap.innerHTML = '';
  chapter.levelIds.forEach((lvlId, idx) => {
    const bead = document.createElement('button');
    bead.type = 'button';
    bead.className = 'prog-bead';
    if (idx === chapter.levelIds.length - 1) bead.classList.add('milestone');
    if (profile.completedLevels[lvlId]) bead.classList.add('done');
    if (String(lvlId) === String(profile.currentLevelId)) bead.classList.add('current');
    bead.title = `Уровень ${lvlId}`;
    bead.addEventListener('click', () => {
      soundEngine.playSoftTap();
      startLevel(lvlId);
    });
    beadsWrap.appendChild(bead);
  });

  // Render Easel preview
  const isCompleted = Boolean(profile.completedLevels[curLevel.id]);
  renderMiniArt($('easel-preview'), curLevel, isCompleted);
  $('easel-art-name').textContent = curLevel.title;
  $('easel-milestone-badge').classList.toggle('hidden', !curLevel.isMilestone);
  $('btn-play-label').textContent = curLevel.isCustom
    ? `Собрать · ${curLevel.title}`
    : isCompleted
      ? `Повторить · ${curLevel.id}`
      : `Продолжить · ${curLevel.id}`;

  // Render miniature completed shelf (last 4 completed artworks)
  const shelfRow = $('shelf-row');
  shelfRow.innerHTML = '';
  const completedEntries = Object.entries(profile.completedLevels)
    .sort((a, b) => (b[1].completedAt || 0) - (a[1].completedAt || 0))
    .slice(0, 4);

  const slotsToShow = 4;
  for (let i = 0; i < slotsToShow; i++) {
    if (i < completedEntries.length) {
      const [lvlId] = completedEntries[i];
      const lvl = getLevelById(lvlId, profile.customLevels);
      const frame = document.createElement('button');
      frame.type = 'button';
      frame.className = 'shelf-frame';
      frame.setAttribute('aria-label', lvl.title);
      const cv = document.createElement('canvas');
      cv.width = 96;
      cv.height = 96;
      renderMiniArt(cv, lvl, true);
      frame.appendChild(cv);
      frame.addEventListener('click', () => {
        soundEngine.playSoftTap();
        startLevel(lvl.id);
      });
      shelfRow.appendChild(frame);
    } else {
      const empty = document.createElement('div');
      empty.className = 'shelf-frame empty';
      shelfRow.appendChild(empty);
    }
  }
}

// ============================================================================
// Album Modal (Chapters + Custom Photo Puzzles)
// ============================================================================

function renderAlbumModal() {
  document.querySelectorAll('[data-album-tab]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.albumTab === activeAlbumTab);
  });

  const grid = $('album-grid');
  grid.innerHTML = '';

  let list = [];
  if (activeAlbumTab === 'custom') {
    list = profile.customLevels;
  } else {
    const chNum = Number(activeAlbumTab);
    list = LEVELS.filter((l) => l.chapter === chNum);
  }

  if (list.length === 0) {
    const empty = document.createElement('div');
    empty.style.gridColumn = '1 / -1';
    empty.style.textAlign = 'center';
    empty.style.padding = '28px 12px';
    empty.style.color = 'var(--text-muted)';
    empty.textContent = 'Здесь появятся мозаики, созданные из твоих фотографий';
    grid.appendChild(empty);
    return;
  }

  list.forEach((lvl) => {
    const done = Boolean(profile.completedLevels[lvl.id]);
    const tile = document.createElement('button');
    tile.type = 'button';
    tile.className = 'album-tile' + (lvl.isMilestone ? ' milestone' : '');

    if (done || lvl.isCustom) {
      const cv = document.createElement('canvas');
      cv.width = 88;
      cv.height = 88;
      renderMiniArt(cv, lvl, done);
      tile.appendChild(cv);
    } else {
      const num = document.createElement('div');
      num.className = 'album-tile-num serif';
      num.textContent = lvl.id;
      tile.appendChild(num);
    }

    const label = document.createElement('div');
    label.className = 'album-tile-label';
    label.textContent = lvl.title;
    tile.appendChild(label);

    tile.addEventListener('click', () => {
      soundEngine.playSoftTap();
      closeModal('modal-album');
      startLevel(lvl.id);
    });
    grid.appendChild(tile);
  });
}

// ============================================================================
// Gameplay Controller
// ============================================================================

function initRenderer() {
  if (renderer) return;
  const stage = $('canvas-stage');
  renderer = new CanvasRenderer($('canvas-static'), $('canvas-fx'), {
    onBoardTap: (r, c) => handleBoardTap(r, c),
    onTrayTap: (color) => handleTrayTap(color),
    onBeadSound: (step, isLock) => soundEngine.playBeadNote(step, isLock),
    onWinVisualComplete: () => handleVictory()
  });

  renderer.setConfig({
    theme: currentTheme,
    gemCut: profile.settings.gemCut,
    reducedMotion: profile.settings.reducedMotion
  });

  const ro = new ResizeObserver((entries) => {
    for (const entry of entries) {
      const { width, height } = entry.contentRect;
      renderer.resize(width, height);
    }
  });
  ro.observe(stage);
  renderer.start();
}

function startLevel(levelId) {
  const level = getLevelById(levelId, profile.customLevels);
  if (!level.isCustom) {
    profile.currentLevelId = level.id;
    storage.save(profile);
  }

  initRenderer();
  activeBoard = new GameBoard(level);
  renderer.setBoard(activeBoard);

  // Trigger layout sizing immediately in case screen just became visible
  const rect = $('canvas-stage').getBoundingClientRect();
  if (rect.width > 0 && rect.height > 0) {
    renderer.resize(rect.width, rect.height);
  }

  $('game-level-name').textContent = level.isCustom
    ? level.title
    : `Уровень ${level.id} · ${level.title}`;

  updateGameHud();
  showScreen('screen-game');
}

function updateGameHud() {
  if (!activeBoard) return;
  const pct = Math.round(activeBoard.getProgressRatio() * 100);
  $('game-progress-fill').style.width = `${pct}%`;

  const b = profile.boosters;
  $('cnt-undo').textContent = b.undo;
  $('cnt-hint').textContent = b.hint;
  $('cnt-row').textContent = b.extraRow;
  $('cnt-tidy').textContent = b.autoTidy;

  $('btn-boost-undo').classList.toggle('depleted', b.undo <= 0);
  $('btn-boost-hint').classList.toggle('depleted', b.hint <= 0);
  $('btn-boost-row').classList.toggle('depleted', b.extraRow <= 0 || activeBoard.extraRowUsed);
  $('btn-boost-tidy').classList.toggle('depleted', b.autoTidy <= 0);
}

function handleBoardTap(r, c) {
  if (!activeBoard) return;
  const res = activeBoard.tapBoardCell(r, c);
  if (!res.ok) {
    if (res.reason === 'tray-full') {
      soundEngine.playBlockedThud();
      renderer.triggerMoveAnimation(res);
      showToast('Лоток почти полон — убери готовые бусины или добавь ряд');
    }
    return;
  }

  soundEngine.vibrate(10);
  renderer.triggerMoveAnimation(res);
  updateGameHud();
}

function handleTrayTap(color) {
  if (!activeBoard) return;
  const res = activeBoard.tapTrayColor(color);
  if (!res.ok) {
    if (res.reason === 'no-open-targets') {
      soundEngine.playBlockedThud();
      showToast('Сначала открой лунки этого цвета на холсте');
    }
    return;
  }

  soundEngine.vibrate(10);
  renderer.triggerMoveAnimation(res);
  updateGameHud();
}

function handleVictory() {
  if (!activeBoard) return;
  soundEngine.playWinChord();

  const lvl = activeBoard.level;
  const alreadyCompleted = Boolean(profile.completedLevels[lvl.id]);
  profile.completedLevels[lvl.id] = {
    completedAt: Date.now(),
    moves: activeBoard.moves,
    timeSec: activeBoard.getElapsedSeconds()
  };

  // Simple booster accumulation on every completed level
  const rewardPool = ['undo', 'hint', 'extraRow', 'autoTidy'];
  const rewardLabels = {
    undo: 'Отмена',
    hint: 'Подсказка',
    extraRow: 'Доп. ряд',
    autoTidy: 'Авто-уборка'
  };
  const rewardCount = lvl.isMilestone ? 2 : 1;
  const chosenKey = rewardPool[Object.keys(profile.completedLevels).length % rewardPool.length];
  if (!alreadyCompleted) {
    profile.boosters[chosenKey] += rewardCount;
    $('win-reward-pill').textContent = `+${rewardCount} · ${rewardLabels[chosenKey]}`;
  } else {
    $('win-reward-pill').textContent = 'Узор обновлён в коллекции';
  }

  // Advance currentLevelId cleanly
  if (!lvl.isCustom) {
    const nextLvl = LEVELS.find((l) => l.id === lvl.id + 1);
    if (nextLvl) {
      profile.currentLevelId = nextLvl.id;
    }
  }

  storage.save(profile);
  renderMiniArt($('win-preview'), lvl, true);
  $('win-level-title').textContent = lvl.title;

  const hasNext = !lvl.isCustom && Boolean(LEVELS.find((l) => l.id === lvl.id + 1));
  $('btn-win-next').classList.toggle('hidden', !hasNext);

  openModal('modal-win');
}

// ============================================================================
// Boosters
// ============================================================================

function bindBoosters() {
  $('btn-boost-undo').addEventListener('click', () => {
    if (!activeBoard) return;
    if (profile.boosters.undo <= 0) {
      soundEngine.playBlockedThud();
      showToast('Отмена накопится за пройденные уровни');
      return;
    }
    const res = activeBoard.useUndo();
    if (!res.ok) {
      showToast('Нечего отменять');
      return;
    }
    profile.boosters.undo--;
    storage.save(profile);
    soundEngine.playSoftTap();
    renderer.triggerMoveAnimation(res);
    updateGameHud();
  });

  $('btn-boost-hint').addEventListener('click', () => {
    if (!activeBoard) return;
    if (profile.boosters.hint <= 0) {
      soundEngine.playBlockedThud();
      showToast('Подсказка накопится за пройденные уровни');
      return;
    }
    const hint = activeBoard.getHint();
    if (hint.type === 'extraRow') {
      showToast('Лоток переполнен — поможет «Доп. ряд» или «Отмена»');
      return;
    }
    profile.boosters.hint--;
    storage.save(profile);
    soundEngine.playSoftTap();
    renderer.setHint(hint);
    updateGameHud();
    showToast(hint.type === 'tray' ? 'Подсветили готовые бусины в лотке' : 'Подсветили лучший кластер на холсте');
  });

  $('btn-boost-row').addEventListener('click', () => {
    if (!activeBoard) return;
    if (activeBoard.extraRowUsed) {
      showToast('Дополнительный ряд уже открыт');
      return;
    }
    if (profile.boosters.extraRow <= 0) {
      soundEngine.playBlockedThud();
      showToast('Доп. ряд накопится за пройденные уровни');
      return;
    }
    const res = activeBoard.useExtraRow();
    if (res.ok) {
      profile.boosters.extraRow--;
      storage.save(profile);
      soundEngine.playSoftTap();
      renderer.triggerMoveAnimation(res);
      updateGameHud();
      showToast('Открыт дополнительный ряд лотка (+15 мест)');
    }
  });

  $('btn-boost-tidy').addEventListener('click', () => {
    if (!activeBoard) return;
    if (profile.boosters.autoTidy <= 0) {
      soundEngine.playBlockedThud();
      showToast('Авто-уборка накопится за пройденные уровни');
      return;
    }
    const res = activeBoard.useAutoTidy();
    if (!res.ok) {
      soundEngine.playBlockedThud();
      showToast('В лотке пока нет бусин с открытыми лунками');
      return;
    }
    profile.boosters.autoTidy--;
    storage.save(profile);
    renderer.triggerMoveAnimation(res);
    updateGameHud();
  });
}

// ============================================================================
// Photo Studio ("Мозаика из фото")
// ============================================================================

function rebuildPhotoPreview() {
  if (!pendingPhotoImg) return;
  pendingPhotoLevel = convertPhotoToLevel(pendingPhotoImg, {
    gridSize: photoGridSize,
    colorCount: photoColorCount,
    title: `Фото #${profile.customLevels.length + 1}`
  });
  const previewCanvas = $('photo-preview-canvas');
  previewCanvas.classList.remove('hidden');
  $('photo-placeholder-text').classList.add('hidden');
  renderMiniArt(previewCanvas, pendingPhotoLevel, true);
  $('btn-start-photo-level').classList.remove('hidden');
}

function bindPhotoStudio() {
  $('btn-choose-photo').addEventListener('click', () => {
    $('photo-file-input').click();
  });

  $('photo-file-input').addEventListener('change', (ev) => {
    const file = ev.target.files && ev.target.files[0];
    if (!file) return;
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      pendingPhotoImg = img;
      URL.revokeObjectURL(url);
      rebuildPhotoPreview();
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      showToast('Не удалось открыть это изображение');
    };
    img.src = url;
    ev.target.value = '';
  });

  document.querySelectorAll('[data-photo-grid] .chip').forEach((btn) => {
    btn.addEventListener('click', () => {
      photoGridSize = Number(btn.dataset.val);
      document.querySelectorAll('[data-photo-grid] .chip').forEach((b) => b.classList.toggle('active', b === btn));
      rebuildPhotoPreview();
    });
  });

  document.querySelectorAll('[data-photo-colors] .chip').forEach((btn) => {
    btn.addEventListener('click', () => {
      photoColorCount = Number(btn.dataset.val);
      document.querySelectorAll('[data-photo-colors] .chip').forEach((b) => b.classList.toggle('active', b === btn));
      rebuildPhotoPreview();
    });
  });

  $('btn-start-photo-level').addEventListener('click', () => {
    if (!pendingPhotoLevel) return;
    profile.customLevels.unshift(pendingPhotoLevel);
    if (profile.customLevels.length > 24) profile.customLevels.pop();
    storage.save(profile);
    const lvlId = pendingPhotoLevel.id;
    closeModal('modal-photo');
    soundEngine.playSoftTap();
    startLevel(lvlId);
  });
}

// ============================================================================
// Settings & Backup
// ============================================================================

function syncSettingsUI() {
  const s = profile.settings;
  document.querySelectorAll('[data-set-theme]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.setTheme === s.theme);
  });
  document.querySelectorAll('[data-set-cut]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.setCut === s.gemCut);
  });
  $('toggle-sound').classList.toggle('on', s.soundEnabled);
  $('toggle-silent-audio').classList.toggle('on', s.silentModeAudio);
  $('toggle-haptics').classList.toggle('on', s.hapticsEnabled);
  $('toggle-reduced-motion').classList.toggle('on', s.reducedMotion);
}

function bindSettings() {
  document.querySelectorAll('[data-set-theme]').forEach((btn) => {
    btn.addEventListener('click', () => {
      profile.settings.theme = btn.dataset.setTheme;
      currentTheme = applyTheme(profile.settings.theme);
      if (renderer) renderer.setConfig({ theme: currentTheme });
      syncSettingsUI();
      storage.save(profile);
      soundEngine.playSoftTap();
    });
  });

  document.querySelectorAll('[data-set-cut]').forEach((btn) => {
    btn.addEventListener('click', () => {
      profile.settings.gemCut = btn.dataset.setCut;
      if (renderer) renderer.setConfig({ gemCut: profile.settings.gemCut });
      syncSettingsUI();
      storage.save(profile);
      soundEngine.playSoftTap();
    });
  });

  const bindToggle = (id, key, onChange) => {
    $(id).addEventListener('click', () => {
      profile.settings[key] = !profile.settings[key];
      syncSettingsUI();
      storage.save(profile);
      if (onChange) onChange(profile.settings[key]);
      soundEngine.playSoftTap();
    });
  };

  bindToggle('toggle-sound', 'soundEnabled', (v) => soundEngine.setSettings({ soundEnabled: v }));
  bindToggle('toggle-silent-audio', 'silentModeAudio', (v) => soundEngine.setSettings({ silentModeAudio: v }));
  bindToggle('toggle-haptics', 'hapticsEnabled', (v) => soundEngine.setSettings({ hapticsEnabled: v }));
  bindToggle('toggle-reduced-motion', 'reducedMotion', (v) => {
    if (renderer) renderer.setConfig({ reducedMotion: v });
  });

  $('btn-export-backup').addEventListener('click', () => {
    const json = storage.exportBackup(profile);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `lumiya-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('Резервная копия сохранена');
  });

  $('btn-import-backup').addEventListener('click', () => {
    $('backup-file-input').click();
  });

  $('backup-file-input').addEventListener('change', async (ev) => {
    const file = ev.target.files && ev.target.files[0];
    if (!file) return;
    try {
      const text = await file.text();
      profile = storage.parseBackup(text);
      await storage.save(profile);
      currentTheme = applyTheme(profile.settings.theme);
      soundEngine.setSettings(profile.settings);
      if (renderer) {
        renderer.setConfig({
          theme: currentTheme,
          gemCut: profile.settings.gemCut,
          reducedMotion: profile.settings.reducedMotion
        });
      }
      syncSettingsUI();
      renderMenu();
      showToast('Прогресс восстановлен');
    } catch (_) {
      showToast('Не удалось прочитать файл резервной копии');
    }
    ev.target.value = '';
  });
}

// ============================================================================
// Service Worker Registration (Safe Update Flow)
// ============================================================================

function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  window.addEventListener('load', async () => {
    try {
      const reg = await navigator.serviceWorker.register('./sw.js', { scope: './' });
      const promptUpdate = (sw) => {
        waitingSw = sw;
        $('update-banner').classList.add('show');
      };
      if (reg.waiting) promptUpdate(reg.waiting);
      reg.addEventListener('updatefound', () => {
        const newWorker = reg.installing;
        if (!newWorker) return;
        newWorker.addEventListener('statechange', () => {
          if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
            promptUpdate(newWorker);
          }
        });
      });
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        window.location.reload();
      });
    } catch (_) {}
  });

  $('btn-apply-update').addEventListener('click', () => {
    if (waitingSw) {
      waitingSw.postMessage({ type: 'SKIP_WAITING' });
    }
  });
}

// ============================================================================
// Bootstrap
// ============================================================================

async function boot() {
  // Suppress iOS Safari pinch/bounce edge cases
  document.addEventListener(
    'touchmove',
    (e) => {
      if (e.scale && e.scale !== 1) e.preventDefault();
    },
    { passive: false }
  );
  document.addEventListener('contextmenu', (e) => e.preventDefault());

  await storage.init();
  profile = await storage.load();

  // Respect OS reduced-motion preference on first launch
  if (
    window.matchMedia &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches &&
    Object.keys(profile.completedLevels).length === 0
  ) {
    profile.settings.reducedMotion = true;
  }

  currentTheme = applyTheme(profile.settings.theme);
  soundEngine.setSettings(profile.settings);
  syncSettingsUI();

  // Wire menu & modal buttons
  $('btn-play-current').addEventListener('click', () => {
    soundEngine.playSoftTap();
    startLevel(profile.currentLevelId);
  });

  $('btn-open-album').addEventListener('click', () => {
    soundEngine.playSoftTap();
    renderAlbumModal();
    openModal('modal-album');
  });

  $('btn-open-photo').addEventListener('click', () => {
    soundEngine.playSoftTap();
    openModal('modal-photo');
  });

  $('btn-open-themes').addEventListener('click', () => {
    soundEngine.playSoftTap();
    syncSettingsUI();
    openModal('modal-settings');
  });

  $('btn-open-settings').addEventListener('click', () => {
    soundEngine.playSoftTap();
    syncSettingsUI();
    openModal('modal-settings');
  });

  $('btn-game-back').addEventListener('click', () => {
    soundEngine.playSoftTap();
    renderMenu();
    showScreen('screen-menu');
  });

  $('btn-game-restart').addEventListener('click', () => {
    if (!activeBoard) return;
    soundEngine.playSoftTap();
    startLevel(activeBoard.level.id);
    showToast('Узор начат заново');
  });

  $('btn-win-next').addEventListener('click', () => {
    soundEngine.playSoftTap();
    closeModal('modal-win');
    startLevel(profile.currentLevelId);
  });

  $('btn-win-menu').addEventListener('click', () => {
    soundEngine.playSoftTap();
    closeModal('modal-win');
    renderMenu();
    showScreen('screen-menu');
  });

  // Album tabs
  document.querySelectorAll('[data-album-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      activeAlbumTab = btn.dataset.albumTab;
      renderAlbumModal();
    });
  });

  // Modal close buttons & backdrop tap
  document.querySelectorAll('[data-close]').forEach((btn) => {
    btn.addEventListener('click', () => closeModal(btn.dataset.close));
  });
  document.querySelectorAll('.modal-backdrop').forEach((bg) => {
    bg.addEventListener('click', (e) => {
      if (e.target === bg) bg.classList.remove('open');
    });
  });

  bindBoosters();
  bindPhotoStudio();
  bindSettings();
  registerServiceWorker();

  await runOpeningSequence();
}

boot();
