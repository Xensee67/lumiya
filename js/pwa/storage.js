const DB_NAME = 'lumiya_store_v1';
const STORE_NAME = 'state';
const STATE_KEY = 'profile';
const LS_FALLBACK_KEY = 'lumiya_profile_v1';

export const DEFAULT_STATE = {
  version: 1,
  completedLevels: {}, // { [levelId]: { completedAt, moves, timeSec } }
  currentLevelId: 1,
  boosters: {
    undo: 5,
    hint: 3,
    extraRow: 3,
    autoTidy: 3
  },
  settings: {
    theme: 'workshop', // 'workshop' | 'crystal' | 'velvet'
    gemCut: 'cabochon', // 'cabochon' | 'crystal'
    soundEnabled: true,
    silentModeAudio: false,
    hapticsEnabled: true,
    reducedMotion: false
  },
  customLevels: [], // User-created photo puzzles
  lastQuoteIndex: -1
};

function mergeDefaults(raw) {
  if (!raw || typeof raw !== 'object') return structuredClone(DEFAULT_STATE);
  return {
    ...structuredClone(DEFAULT_STATE),
    ...raw,
    boosters: { ...DEFAULT_STATE.boosters, ...(raw.boosters || {}) },
    settings: { ...DEFAULT_STATE.settings, ...(raw.settings || {}) },
    completedLevels: { ...(raw.completedLevels || {}) },
    customLevels: Array.isArray(raw.customLevels) ? raw.customLevels : []
  };
}

class StorageService {
  constructor() {
    this.db = null;
    this.useLocalFallback = false;
  }

  async init() {
    if (navigator.storage && navigator.storage.persist) {
      try {
        await navigator.storage.persist();
      } catch (_) {}
    }

    if (typeof indexedDB === 'undefined') {
      this.useLocalFallback = true;
      return;
    }

    try {
      this.db = await new Promise((resolve, reject) => {
        const req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            db.createObjectStore(STORE_NAME);
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    } catch (_) {
      // iOS Lockdown Mode or private browsing fallback
      this.useLocalFallback = true;
    }
  }

  async load() {
    if (!this.useLocalFallback && this.db) {
      try {
        const data = await new Promise((resolve, reject) => {
          const tx = this.db.transaction(STORE_NAME, 'readonly');
          const req = tx.objectStore(STORE_NAME).get(STATE_KEY);
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error);
        });
        if (data) return mergeDefaults(data);
      } catch (_) {
        this.useLocalFallback = true;
      }
    }

    try {
      const raw = localStorage.getItem(LS_FALLBACK_KEY);
      if (raw) return mergeDefaults(JSON.parse(raw));
    } catch (_) {}

    return structuredClone(DEFAULT_STATE);
  }

  async save(state) {
    const clean = mergeDefaults(state);
    if (!this.useLocalFallback && this.db) {
      try {
        await new Promise((resolve, reject) => {
          const tx = this.db.transaction(STORE_NAME, 'readwrite');
          tx.objectStore(STORE_NAME).put(clean, STATE_KEY);
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        });
      } catch (_) {
        this.useLocalFallback = true;
      }
    }

    try {
      localStorage.setItem(LS_FALLBACK_KEY, JSON.stringify(clean));
    } catch (_) {
      // QuotaExceededError handled silently so gameplay never interrupts
    }
  }

  exportBackup(state) {
    const payload = {
      app: 'Lumiya',
      exportedAt: new Date().toISOString(),
      data: state
    };
    return JSON.stringify(payload, null, 2);
  }

  parseBackup(jsonText) {
    const parsed = JSON.parse(jsonText);
    const data = parsed && parsed.data ? parsed.data : parsed;
    if (!data || typeof data !== 'object' || !data.boosters || !data.settings) {
      throw new Error('Неверный формат файла резервной копии');
    }
    return mergeDefaults(data);
  }
}

export const storage = new StorageService();
