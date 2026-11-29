export const THEMES = {
  workshop: {
    id: 'workshop',
    name: 'Тёплая мастерская',
    bg: '#F6F1E7',
    boardBg: '#FAF6EE',
    boardFrame: '#C9A47B',
    boardFrameInner: '#E8D8C3',
    trayBg: '#DFC5A4',
    trayWell: '#CBB08E',
    traySlot: 'rgba(110, 78, 52, 0.16)',
    text: '#4A3428',
    accent: '#C97A57',
    readyHalo: 'rgba(232, 166, 93, 0.72)',
    hintColor: '#D9824C',
    isDark: false
  },
  crystal: {
    id: 'crystal',
    name: 'Светлый хрусталь',
    bg: '#EEF3F9',
    boardBg: '#FFFFFF',
    boardFrame: '#CFDCEB',
    boardFrameInner: '#E7EFF8',
    trayBg: '#E3ECF6',
    trayWell: '#D1DFEE',
    traySlot: 'rgba(65, 95, 135, 0.14)',
    text: '#263547',
    accent: '#5B8FD6',
    readyHalo: 'rgba(91, 143, 214, 0.65)',
    hintColor: '#4E82CE',
    isDark: false
  },
  velvet: {
    id: 'velvet',
    name: 'Вечерний бархат',
    bg: '#171323',
    boardBg: '#221C32',
    boardFrame: '#4B3E62',
    boardFrameInner: '#312847',
    trayBg: '#251F37',
    trayWell: '#1B1629',
    traySlot: 'rgba(223, 184, 122, 0.14)',
    text: '#F2EAE0',
    accent: '#DFB87A',
    readyHalo: 'rgba(223, 184, 122, 0.72)',
    hintColor: '#F0C987',
    isDark: true
  }
};

export function applyTheme(themeId) {
  const theme = THEMES[themeId] || THEMES.workshop;
  document.documentElement.dataset.theme = theme.id;
  // Sync body background & theme-color for iOS 26+ DOM-sampled status bar
  document.body.style.backgroundColor = theme.bg;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', theme.bg);
  return theme;
}
