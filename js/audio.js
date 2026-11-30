// Lumiya Audio & Haptics Engine (Web Audio API — zero external audio files needed)
window.LumiyaAudio = (function () {
  let ctx = null;
  let musicTimer = null;
  let musicStep = 0;

  const settings = {
    sfx: true,
    music: true,
    haptic: true
  };

  function ensureCtx() {
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) ctx = new AC();
    }
    if (ctx && ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    return ctx;
  }

  function unlock() {
    ensureCtx();
    if (settings.music && !musicTimer) startMusic();
  }

  function haptic(kind) {
    if (!settings.haptic) return;
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      try {
        if (kind === 'light') navigator.vibrate(10);
        else if (kind === 'medium') navigator.vibrate(18);
        else if (kind === 'praise') navigator.vibrate([14, 28, 22]);
        else if (kind === 'victory') navigator.vibrate([20, 40, 20, 40, 35]);
        else if (kind === 'wrong') navigator.vibrate([24, 20, 24]);
      } catch (_) {}
    }
  }

  function playTone(freq, duration, type = 'sine', vol = 0.12, delay = 0) {
    if (!settings.sfx) return;
    const ac = ensureCtx();
    if (!ac) return;
    const now = ac.currentTime + delay;
    const osc = ac.createOscillator();
    const gain = ac.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(vol, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(gain);
    gain.connect(ac.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  // Pentatonic scale (C5 to G6) for water-crystal marimba cascade
  const SCALE = [523.25, 587.33, 659.25, 783.99, 880.00, 1046.50, 1174.66, 1318.51, 1567.98];

  function playTap() {
    playTone(620, 0.06, 'triangle', 0.08);
    haptic('light');
  }

  function playGemStep(idx, total, upward = true) {
    if (!settings.sfx) return;
    // Thin out audio triggers on very large clusters so it stays crystal-clear
    const step = total > 24 ? 3 : (total > 12 ? 2 : 1);
    if (idx % step !== 0) return;
    const pos = Math.floor(idx / step) % SCALE.length;
    const freq = upward ? SCALE[pos] : SCALE[SCALE.length - 1 - pos] * 0.85;
    playTone(freq, 0.13, 'sine', 0.075);
    playTone(freq * 2, 0.07, 'triangle', 0.025);
  }

  function playPraise(tierIndex) {
    if (!settings.sfx) return;
    const base = 523.25 * Math.pow(1.06, Math.min(tierIndex, 6));
    const chord = [base, base * 1.25, base * 1.5, base * 2];
    chord.forEach((f, i) => playTone(f, 0.28, 'sine', 0.09, i * 0.055));
    haptic('praise');
  }

  function playWrong() {
    playTone(190, 0.12, 'triangle', 0.11);
    playTone(150, 0.14, 'sine', 0.09, 0.05);
    haptic('wrong');
  }

  function playVictory() {
    if (!settings.sfx) return;
    const notes = [523.25, 659.25, 783.99, 1046.50, 1318.51, 1567.98];
    notes.forEach((f, i) => {
      playTone(f, 0.42, 'sine', 0.11, i * 0.075);
      playTone(f * 1.5, 0.25, 'triangle', 0.035, i * 0.075 + 0.02);
    });
    haptic('victory');
  }

  // Meditative soft kalimba / electric-piano background loop
  const MELODY = [
    349.23, 440.00, 523.25, 659.25, 587.33, 523.25, 440.00, 0,
    392.00, 493.88, 587.33, 659.25, 523.25, 440.00, 392.00, 0,
    329.63, 392.00, 523.25, 659.25, 587.33, 440.00, 349.23, 0
  ];

  function playAmbientNote() {
    if (!settings.music || !ctx || ctx.state !== 'running') return;
    const freq = MELODY[musicStep % MELODY.length];
    musicStep++;
    if (!freq) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, now);
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(1100, now);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.036, now + 0.08);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 1.35);
    osc.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 1.4);
  }

  function startMusic() {
    if (musicTimer) return;
    musicTimer = setInterval(playAmbientNote, 920);
  }

  function stopMusic() {
    if (musicTimer) {
      clearInterval(musicTimer);
      musicTimer = null;
    }
  }

  function setConfig(key, val) {
    settings[key] = !!val;
    if (key === 'music') {
      if (settings.music) { ensureCtx(); startMusic(); }
      else stopMusic();
    }
  }

  return { unlock, haptic, playTap, playGemStep, playPraise, playWrong, playVictory, setConfig, settings };
})();
