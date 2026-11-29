/**
 * Lumiya v1.1 «Живой кристалл» Sound & Ambient Melody Engine
 * - Crisp water-crystal pop-pop-pop marimba cascades synced to 18-22ms stagger
 * - Toggleable calm background ambient piano/kalimba chord loop
 * - iOS Safari & Android Chrome lifecycle hardening (touchend unlock, visibility suspend)
 */

const PENTATONIC_SEMITONES = [0, 2, 4, 7, 9, 12, 14, 16, 19, 16, 14, 12];
const BASE_FREQ_HZ = 440.0; // A4 — crisp crystal register

// Calm G-major / E-minor / C-maj7 / D-add9 ambient progression (Hz)
const AMBIENT_CHORDS = [
  [196.0, 246.94, 293.66, 369.99, 440.0], // Gmaj9
  [164.81, 246.94, 293.66, 329.63, 392.0], // Em7
  [130.81, 196.0, 246.94, 293.66, 329.63], // Cmaj9
  [146.83, 220.0, 293.66, 329.63, 369.99]  // Dadd9
];

class SoundEngine {
  constructor() {
    this.ctx = null;
    this.inputNode = null;
    this.musicBus = null;
    this.masterGain = null;
    this.compressor = null;
    this.convolver = null;
    this.wetGain = null;
    this.noiseBuffer = null;

    this.enabled = true;
    this.musicEnabled = true;
    this.silentModeAudio = false;
    this.hapticsEnabled = true;

    this.activeVoices = 0;
    this.maxVoices = 14;
    this.lastPlayTime = 0;
    this.rebuildCount = 0;
    this.rebuildWindowStart = Date.now();
    this.lastHeartbeatTime = -1;
    this.heartbeatTimer = null;

    // Calm background melody scheduler
    this.musicTimer = null;
    this.musicChordIdx = 0;
    this.musicStep = 0;
    this.unlocked = false;

    this._bindLifecycle();
  }

  setSettings({ soundEnabled, musicEnabled, silentModeAudio, hapticsEnabled }) {
    if (typeof soundEnabled === 'boolean') this.enabled = soundEnabled;
    if (typeof musicEnabled === 'boolean') {
      this.musicEnabled = musicEnabled;
      this._syncMusicLoop();
    }
    if (typeof hapticsEnabled === 'boolean') this.hapticsEnabled = hapticsEnabled;
    if (typeof silentModeAudio === 'boolean') {
      this.silentModeAudio = silentModeAudio;
      this._applyAudioSession();
    }
  }

  _applyAudioSession() {
    if ('audioSession' in navigator) {
      try {
        navigator.audioSession.type = this.silentModeAudio ? 'playback' : 'ambient';
      } catch (_) {}
    }
  }

  _bindLifecycle() {
    const unlockHandler = () => {
      this.unlock();
    };
    window.addEventListener('touchend', unlockHandler, { passive: true });
    window.addEventListener('pointerdown', unlockHandler, { passive: true });
    window.addEventListener('click', unlockHandler, { passive: true });

    document.addEventListener('visibilitychange', () => {
      if (!this.ctx) return;
      if (document.hidden) {
        this._stopMusicLoop();
        if (this.ctx.state === 'running') {
          this.ctx.suspend().catch(() => {});
        }
      } else {
        this._resumeIfNeeded();
        this._syncMusicLoop();
      }
    });
  }

  _createContext() {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;

    this._applyAudioSession();
    const ctx = new AudioCtx({ latencyHint: 'interactive' });

    const lowpass = ctx.createBiquadFilter();
    lowpass.type = 'lowpass';
    lowpass.frequency.value = 6200;
    lowpass.Q.value = 0.65;

    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -10;
    compressor.knee.value = 10;
    compressor.ratio.value = 5;
    compressor.attack.value = 0.002;
    compressor.release.value = 0.09;

    const shaper = ctx.createWaveShaper();
    shaper.curve = this._makeSoftClipCurve();
    shaper.oversample = '2x';

    const masterGain = ctx.createGain();
    masterGain.gain.value = 0.8;

    const convolver = ctx.createConvolver();
    convolver.buffer = this._makeRoomImpulse(ctx, 1.05, 2.7);
    const wetGain = ctx.createGain();
    wetGain.gain.value = 0.2;

    // Dedicated warm bus for ambient melody
    const musicBus = ctx.createGain();
    musicBus.gain.value = this.musicEnabled ? 0.28 : 0.0001;
    const musicFilter = ctx.createBiquadFilter();
    musicFilter.type = 'lowpass';
    musicFilter.frequency.value = 1950;
    musicBus.connect(musicFilter);
    musicFilter.connect(convolver);
    musicFilter.connect(compressor);

    lowpass.connect(compressor);
    lowpass.connect(convolver);
    convolver.connect(wetGain);
    wetGain.connect(compressor);

    compressor.connect(shaper);
    shaper.connect(masterGain);
    masterGain.connect(ctx.destination);

    this.ctx = ctx;
    this.inputNode = lowpass;
    this.musicBus = musicBus;
    this.masterGain = masterGain;
    this.compressor = compressor;
    this.convolver = convolver;
    this.wetGain = wetGain;
    this.noiseBuffer = this._makeNoiseBuffer(ctx, 0.025);

    ctx.addEventListener('statechange', () => {
      if (!document.hidden && (ctx.state === 'interrupted' || ctx.state === 'suspended')) {
        ctx.resume().catch(() => {});
      }
    });

    this._startZombieHeartbeat();
    return ctx;
  }

  _makeSoftClipCurve() {
    const samples = 512;
    const curve = new Float32Array(samples);
    for (let i = 0; i < samples; i++) {
      const x = (i * 2) / samples - 1;
      curve[i] = Math.tanh(x * 1.12);
    }
    return curve;
  }

  _makeNoiseBuffer(ctx, durationSec) {
    const length = Math.max(1, Math.floor(ctx.sampleRate * durationSec));
    const buf = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buf;
  }

  _makeRoomImpulse(ctx, durationSec, decay) {
    const rate = ctx.sampleRate;
    const length = Math.floor(rate * durationSec);
    const impulse = ctx.createBuffer(2, length, rate);
    for (let ch = 0; ch < 2; ch++) {
      const data = impulse.getChannelData(ch);
      let prev = 0;
      for (let i = 0; i < length; i++) {
        const t = i / length;
        const env = Math.pow(1 - t, decay) * Math.min(1, t * 40);
        const raw = (Math.random() * 2 - 1) * env;
        prev = prev * 0.72 + raw * 0.28;
        data[i] = prev;
      }
    }
    return impulse;
  }

  _startZombieHeartbeat() {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    this.lastHeartbeatTime = -1;
    this.heartbeatTimer = setInterval(() => {
      if (!this.ctx || document.hidden) return;
      if (this.ctx.state === 'running') {
        const ct = this.ctx.currentTime;
        if (this.lastHeartbeatTime >= 0 && ct === this.lastHeartbeatTime && this.activeVoices > 0) {
          this._rebuildContextIfAllowed();
        }
        this.lastHeartbeatTime = ct;
      }
    }, 1600);
  }

  _rebuildContextIfAllowed() {
    const now = Date.now();
    if (now - this.rebuildWindowStart > 60000) {
      this.rebuildWindowStart = now;
      this.rebuildCount = 0;
    }
    if (this.rebuildCount >= 3) return;
    this.rebuildCount++;
    this._stopMusicLoop();
    try {
      this.ctx.close();
    } catch (_) {}
    this.ctx = null;
    this._createContext();
    this._syncMusicLoop();
  }

  unlock() {
    if (!this.ctx) {
      this._createContext();
    }
    if (!this.ctx) return;

    if (this.ctx.state === 'suspended' || this.ctx.state === 'interrupted') {
      this.ctx.resume().catch(() => {});
    }

    if (!this.unlocked) {
      this.unlocked = true;
      try {
        const silent = this.ctx.createBuffer(1, 1, this.ctx.sampleRate);
        const src = this.ctx.createBufferSource();
        src.buffer = silent;
        src.connect(this.ctx.destination);
        src.start(0);
      } catch (_) {}
      this._syncMusicLoop();
    }
  }

  _resumeIfNeeded() {
    if (!this.ctx) return;
    if (this.ctx.state === 'suspended' || this.ctx.state === 'interrupted') {
      this.ctx.resume().catch(() => {});
    }
  }

  // ============================================================================
  // Calm Ambient Background Piano / Kalimba Loop
  // ============================================================================

  _syncMusicLoop() {
    if (this.musicBus && this.ctx) {
      const now = this.ctx.currentTime;
      this.musicBus.gain.cancelScheduledValues(now);
      this.musicBus.gain.setTargetAtTime(this.musicEnabled ? 0.28 : 0.0001, now, 0.25);
    }

    if (this.musicEnabled && this.unlocked && !document.hidden) {
      if (!this.musicTimer) {
        this._playAmbientStep();
        this.musicTimer = setInterval(() => this._playAmbientStep(), 920);
      }
    } else {
      this._stopMusicLoop();
    }
  }

  _stopMusicLoop() {
    if (this.musicTimer) {
      clearInterval(this.musicTimer);
      this.musicTimer = null;
    }
  }

  _playAmbientStep() {
    if (!this.musicEnabled || !this.ctx || !this.musicBus || document.hidden) return;
    if (this.ctx.state !== 'running') return;

    const chord = AMBIENT_CHORDS[this.musicChordIdx % AMBIENT_CHORDS.length];
    const t0 = this.ctx.currentTime + 0.03;

    // On beat 0 of each 4-beat bar, gently strike the warm bass root + soft fifth
    if (this.musicStep % 4 === 0) {
      this._spawnAmbientTone(chord[0], t0, 0.14, 3.2);
      this._spawnAmbientTone(chord[1], t0 + 0.14, 0.09, 2.8);
    }

    // Gentle kalimba/piano melody arpeggio note
    const pattern = [2, 4, 3, 2, 1, 3, 4, 2];
    const noteFreq = chord[pattern[this.musicStep % pattern.length]];
    this._spawnAmbientTone(noteFreq, t0, 0.11, 2.1);

    this.musicStep++;
    if (this.musicStep % 4 === 0) {
      this.musicChordIdx = (this.musicChordIdx + 1) % AMBIENT_CHORDS.length;
    }
  }

  _spawnAmbientTone(freq, t0, peakGain, decaySec) {
    const osc = this.ctx.createOscillator();
    const osc2 = this.ctx.createOscillator();
    const gain = this.ctx.createGain();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, t0);
    osc2.type = 'triangle';
    osc2.frequency.setValueAtTime(freq * 2, t0);

    const g2 = this.ctx.createGain();
    g2.gain.value = 0.09;

    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(peakGain, t0 + 0.045);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + decaySec);

    osc.connect(gain);
    osc2.connect(g2);
    g2.connect(gain);
    gain.connect(this.musicBus);

    osc.start(t0);
    osc2.start(t0);
    osc.stop(t0 + decaySec + 0.05);
    osc2.stop(t0 + decaySec + 0.05);
  }

  // ============================================================================
  // Tactile Effects & Crisp 18-22ms Water-Crystal Cascades
  // ============================================================================

  vibrate(pattern) {
    if (!this.hapticsEnabled) return;
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      try {
        navigator.vibrate(pattern);
      } catch (_) {}
    }
  }

  /**
   * Crisp water-crystal pop-pop-pop marimba note synced to 18-22ms stagger.
   */
  playBeadNote(stepIndex = 0, isLock = false) {
    if (!this.enabled) return;
    if (!this.ctx) this._createContext();
    if (!this.ctx || document.hidden) return;
    this._resumeIfNeeded();

    const now = this.ctx.currentTime;
    if (now - this.lastPlayTime < 0.015) return; // Syncs cleanly with 18-22ms stream
    if (this.activeVoices >= this.maxVoices) return;
    this.lastPlayTime = now;

    const semi = PENTATONIC_SEMITONES[stepIndex % PENTATONIC_SEMITONES.length];
    const detuneCents = (Math.random() - 0.5) * 10;
    const baseFreq = BASE_FREQ_HZ * Math.pow(2, (semi + (isLock ? 5 : -2)) / 12);
    const freq = baseFreq * Math.pow(2, detuneCents / 1200);

    const t0 = now + Math.random() * 0.002;
    const voiceScale = 0.25 / Math.sqrt(Math.max(1, this.activeVoices * 0.7 + 1));

    // Crisp water-droplet upward pitch pop into resonant crystal body
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq * (isLock ? 0.92 : 0.86), t0);
    osc.frequency.exponentialRampToValueAtTime(freq, t0 + 0.016);

    const decay = isLock ? 0.24 : 0.14;
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, voiceScale), t0 + 0.003);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + decay);

    osc.connect(gain);
    gain.connect(this.inputNode);
    osc.start(t0);
    osc.stop(t0 + decay + 0.02);

    // Crystal overtone shimmer for locked gems
    this._spawnPartial(freq * (isLock ? 2.998 : 2.0), t0, voiceScale * (isLock ? 0.22 : 0.14), isLock ? 0.09 : 0.055);
    this._spawnClickTransient(t0, isLock ? 3600 : 2100, voiceScale * 0.26);

    this.activeVoices++;
    setTimeout(() => {
      this.activeVoices = Math.max(0, this.activeVoices - 1);
    }, isLock ? 240 : 150);
  }

  playDirectCallout() {
    this.vibrate([10, 18, 14]);
    if (!this.enabled) return;
    if (!this.ctx) this._createContext();
    if (!this.ctx || document.hidden) return;
    this._resumeIfNeeded();
    const t0 = this.ctx.currentTime;
    this._spawnPartial(659.25, t0, 0.16, 0.28);
    this._spawnPartial(987.77, t0 + 0.055, 0.18, 0.36);
  }

  _spawnPartial(freq, t0, peakGain, decaySec) {
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, t0);

    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, peakGain), t0 + 0.003);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + decaySec);

    osc.connect(gain);
    gain.connect(this.inputNode);
    osc.start(t0);
    osc.stop(t0 + decaySec + 0.02);
  }

  _spawnClickTransient(t0, centerFreq, peakGain) {
    if (!this.noiseBuffer) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(centerFreq, t0);
    filter.Q.setValueAtTime(3.6, t0);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, peakGain), t0 + 0.0015);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.014);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.inputNode);
    src.start(t0);
    src.stop(t0 + 0.02);
  }

  playSoftTap() {
    this.vibrate(7);
    if (!this.enabled) return;
    if (!this.ctx) this._createContext();
    if (!this.ctx || document.hidden) return;
    this._resumeIfNeeded();
    const t0 = this.ctx.currentTime;
    this._spawnPartial(392, t0, 0.12, 0.08);
    this._spawnClickTransient(t0, 1800, 0.14);
  }

  playBlockedThud() {
    this.vibrate([12, 22, 12]);
    if (!this.enabled) return;
    if (!this.ctx) this._createContext();
    if (!this.ctx || document.hidden) return;
    this._resumeIfNeeded();
    const t0 = this.ctx.currentTime;
    this._spawnPartial(165, t0, 0.2, 0.13);
    this._spawnPartial(118, t0 + 0.028, 0.14, 0.14);
  }

  playWinChord() {
    this.vibrate([15, 36, 18, 36, 28]);
    if (!this.enabled) return;
    if (!this.ctx) this._createContext();
    if (!this.ctx || document.hidden) return;
    this._resumeIfNeeded();

    const chord = [0, 4, 7, 11, 12, 16];
    const t0 = this.ctx.currentTime;
    chord.forEach((semi, idx) => {
      const f = BASE_FREQ_HZ * Math.pow(2, semi / 12);
      const start = t0 + idx * 0.068;
      this._spawnPartial(f, start, 0.17, 0.9);
      this._spawnPartial(f * 2, start, 0.05, 0.36);
    });
  }
}

export const soundEngine = new SoundEngine();
