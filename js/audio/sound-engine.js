/**
 * Lumiya Warm Sound Engine
 * - Modal marimba/kalimba synthesis (1 : 4 : 10 sine partials + soft wood/ceramic click transient)
 * - Pentatonic cascade stepping capped at +14 semitones
 * - Master low-pass warmth, synthetic room ConvolverNode, DynamicsCompressorNode + soft tanh limiter
 * - iOS 26+ Safari hardening: touchend unlock, visibilitychange suspend, zombie AudioContext heartbeat,
 *   optional audioSession 'playback' toggle, and gentle Android vibrate() haptics.
 */

const PENTATONIC_SEMITONES = [0, 2, 4, 7, 9, 12, 14, 12, 14, 16, 14, 12];
const BASE_FREQ_HZ = 392.0; // G4 — warm, woody mid-register

class SoundEngine {
  constructor() {
    this.ctx = null;
    this.masterGain = null;
    this.compressor = null;
    this.convolver = null;
    this.wetGain = null;
    this.noiseBuffer = null;

    this.enabled = true;
    this.silentModeAudio = false;
    this.hapticsEnabled = true;

    this.activeVoices = 0;
    this.maxVoices = 10;
    this.lastPlayTime = 0;
    this.rebuildCount = 0;
    this.rebuildWindowStart = Date.now();
    this.lastHeartbeatTime = -1;
    this.heartbeatTimer = null;

    this._bindLifecycle();
  }

  setSettings({ soundEnabled, silentModeAudio, hapticsEnabled }) {
    if (typeof soundEnabled === 'boolean') this.enabled = soundEnabled;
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
        // Clean suspend prevents Safari 26.5 idle buffer catch-up bursts
        if (this.ctx.state === 'running') {
          this.ctx.suspend().catch(() => {});
        }
      } else {
        this._resumeIfNeeded();
      }
    });
  }

  _createContext() {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;

    this._applyAudioSession();
    const ctx = new AudioCtx({ latencyHint: 'interactive' });

    // Master warmth low-pass -> Compressor -> Soft tanh shaper -> Destination
    const lowpass = ctx.createBiquadFilter();
    lowpass.type = 'lowpass';
    lowpass.frequency.value = 4600;
    lowpass.Q.value = 0.7;

    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -10;
    compressor.knee.value = 10;
    compressor.ratio.value = 6;
    compressor.attack.value = 0.003;
    compressor.release.value = 0.1;

    const shaper = ctx.createWaveShaper();
    shaper.curve = this._makeSoftClipCurve();
    shaper.oversample = '2x';

    const masterGain = ctx.createGain();
    masterGain.gain.value = 0.78;

    // Subtle synthetic room reverb
    const convolver = ctx.createConvolver();
    convolver.buffer = this._makeRoomImpulse(ctx, 0.85, 2.8);
    const wetGain = ctx.createGain();
    wetGain.gain.value = 0.16;

    lowpass.connect(compressor);
    lowpass.connect(convolver);
    convolver.connect(wetGain);
    wetGain.connect(compressor);

    compressor.connect(shaper);
    shaper.connect(masterGain);
    masterGain.connect(ctx.destination);

    this.ctx = ctx;
    this.inputNode = lowpass;
    this.masterGain = masterGain;
    this.compressor = compressor;
    this.convolver = convolver;
    this.wetGain = wetGain;
    this.noiseBuffer = this._makeNoiseBuffer(ctx, 0.035);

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
      curve[i] = Math.tanh(x * 1.15);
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
        // Progressive gentle low-pass smoothing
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
    try {
      this.ctx.close();
    } catch (_) {}
    this.ctx = null;
    this._createContext();
  }

  unlock() {
    if (!this.ctx) {
      this._createContext();
    }
    if (!this.ctx) return;

    if (this.ctx.state === 'suspended' || this.ctx.state === 'interrupted') {
      this.ctx.resume().catch(() => {});
    }

    // 1-sample silent primer unlocks iOS Safari reliably inside gesture stack
    try {
      const silent = this.ctx.createBuffer(1, 1, this.ctx.sampleRate);
      const src = this.ctx.createBufferSource();
      src.buffer = silent;
      src.connect(this.ctx.destination);
      src.start(0);
    } catch (_) {}
  }

  _resumeIfNeeded() {
    if (!this.ctx) return;
    if (this.ctx.state === 'suspended' || this.ctx.state === 'interrupted') {
      this.ctx.resume().catch(() => {});
    }
  }

  vibrate(pattern) {
    if (!this.hapticsEnabled) return;
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      try {
        navigator.vibrate(pattern);
      } catch (_) {}
    }
  }

  /**
   * Plays a single warm ceramic/wood marimba note for a landing or lifted bead.
   */
  playBeadNote(stepIndex = 0, isLock = false) {
    if (!this.enabled) return;
    if (!this.ctx) this._createContext();
    if (!this.ctx || document.hidden) return;
    this._resumeIfNeeded();

    const now = this.ctx.currentTime;
    if (now - this.lastPlayTime < 0.022) return; // Soft cooldown
    if (this.activeVoices >= this.maxVoices) return;
    this.lastPlayTime = now;

    const semi = PENTATONIC_SEMITONES[stepIndex % PENTATONIC_SEMITONES.length];
    const detuneCents = (Math.random() - 0.5) * 14;
    const baseFreq = BASE_FREQ_HZ * Math.pow(2, (semi + (isLock ? 5 : 0)) / 12);
    const freq = baseFreq * Math.pow(2, detuneCents / 1200);

    const t0 = now + Math.random() * 0.004;
    const voiceScale = 0.24 / Math.sqrt(Math.max(1, this.activeVoices + 1));

    // Fundamental sine (warm woody body)
    this._spawnPartial(freq, t0, voiceScale, isLock ? 0.36 : 0.22);
    // 2nd / 4th harmonic partial (marimba/kalimba character)
    this._spawnPartial(freq * (isLock ? 4 : 2), t0, voiceScale * 0.22, 0.085);
    // Soft mallet click transient (filtered noise burst)
    this._spawnClickTransient(t0, isLock ? 2800 : 1650, voiceScale * 0.28);

    this.activeVoices++;
    setTimeout(() => {
      this.activeVoices = Math.max(0, this.activeVoices - 1);
    }, isLock ? 380 : 250);
  }

  _spawnPartial(freq, t0, peakGain, decaySec) {
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, t0);

    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, peakGain), t0 + 0.004);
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
    filter.Q.setValueAtTime(3.2, t0);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, peakGain), t0 + 0.002);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.018);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.inputNode);
    src.start(t0);
    src.stop(t0 + 0.025);
  }

  playSoftTap() {
    this.vibrate(8);
    if (!this.enabled) return;
    if (!this.ctx) this._createContext();
    if (!this.ctx || document.hidden) return;
    this._resumeIfNeeded();
    const t0 = this.ctx.currentTime;
    this._spawnPartial(330, t0, 0.12, 0.09);
    this._spawnClickTransient(t0, 1400, 0.14);
  }

  playBlockedThud() {
    this.vibrate([12, 24, 12]);
    if (!this.enabled) return;
    if (!this.ctx) this._createContext();
    if (!this.ctx || document.hidden) return;
    this._resumeIfNeeded();
    const t0 = this.ctx.currentTime;
    this._spawnPartial(165, t0, 0.18, 0.14);
    this._spawnPartial(120, t0 + 0.03, 0.12, 0.14);
  }

  playWinChord() {
    this.vibrate([15, 40, 20, 40, 30]);
    if (!this.enabled) return;
    if (!this.ctx) this._createContext();
    if (!this.ctx || document.hidden) return;
    this._resumeIfNeeded();

    const chord = [0, 4, 7, 11, 12, 16]; // Warm major 7th arpeggio
    const t0 = this.ctx.currentTime;
    chord.forEach((semi, idx) => {
      const f = BASE_FREQ_HZ * Math.pow(2, semi / 12);
      const start = t0 + idx * 0.075;
      this._spawnPartial(f, start, 0.16, 0.85);
      this._spawnPartial(f * 2, start, 0.04, 0.35);
    });
  }
}

export const soundEngine = new SoundEngine();
