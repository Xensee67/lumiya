export const THEMES = {
  workshop: {
    id: 'workshop',
    name: 'Тёплая мастерская',
    bg: '#F2E8D8',
    boardBg: '#FFFBF3',
    boardFrame: '#A87C52',
    boardFrameLight: '#D8B792',
    boardFrameInner: '#EADBC6',
    silhouette: 'rgba(54, 34, 22, 0.28)',
    trayBg: '#BD946B',
    trayWell: '#9E7650',
    traySlot: 'rgba(42, 24, 12, 0.24)',
    text: '#3A251A',
    accent: '#C4623B',
    readyHalo: 'rgba(255, 224, 150, 0.92)',
    selectHalo: '#FFE08A',
    hintColor: '#D96B38',
    calloutBg: '#3A251A',
    calloutText: '#FFF8EC',
    isDark: false
  },
  crystal: {
    id: 'crystal',
    name: 'Светлый хрусталь',
    bg: '#E4ECF7',
    boardBg: '#FFFFFF',
    boardFrame: '#9BB5D6',
    boardFrameLight: '#D3E2F4',
    boardFrameInner: '#EBF2FA',
    silhouette: 'rgba(30, 52, 82, 0.24)',
    trayBg: '#C5D8EE',
    trayWell: '#A8C0DC',
    traySlot: 'rgba(28, 52, 84, 0.22)',
    text: '#1B2B3F',
    accent: '#3B78D8',
    readyHalo: 'rgba(255, 255, 255, 0.94)',
    selectHalo: '#3B78D8',
    hintColor: '#2B6BD1',
    calloutBg: '#1B2B3F',
    calloutText: '#FFFFFF',
    isDark: false
  },
  velvet: {
    id: 'velvet',
    name: 'Вечерний бархат',
    bg: '#110D1C',
    boardBg: '#1D172E',
    boardFrame: '#554275',
    boardFrameLight: '#735B99',
    boardFrameInner: '#2B2242',
    silhouette: 'rgba(0, 0, 0, 0.62)',
    trayBg: '#261E3B',
    trayWell: '#171126',
    traySlot: 'rgba(235, 198, 134, 0.16)',
    text: '#F7EFE4',
    accent: '#E5B96F',
    readyHalo: 'rgba(245, 206, 132, 0.92)',
    selectHalo: '#FFE099',
    hintColor: '#F5CE84',
    calloutBg: '#E5B96F',
    calloutText: '#171126',
    isDark: true
  }
};

export function applyTheme(themeId) {
  const theme = THEMES[themeId] || THEMES.workshop;
  document.documentElement.dataset.theme = theme.id;
  document.body.style.backgroundColor = theme.bg;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', theme.bg);
  return theme;
}
