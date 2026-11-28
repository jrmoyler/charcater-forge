/**
 * Ported from jrmoyler/combat-dynamics@3e82488 (src/audio/Foley.js). [combat-dynamics]
 * `unlock(context, output)` can join Character Forge's existing AudioContext and
 * master bus (src/lab/sound.js), so the duel and the gauntlet share one sound
 * toggle and one context instead of two.
 *
 * Synthesised, layered, spatial combat Foley (Web Audio).
 *
 * Every sound is built from physical layers rather than a tone: an attack
 * transient (filtered noise), a body (modal partials with their own decays,
 * inharmonic for metal, damped for wood), a low-frequency thump, and a
 * granular tail (crumble, crunch, crackle, bubbles). Each voice goes through
 * an HRTF panner with distance falloff and air absorption, with a per-voice
 * dry/wet variance into a generated room reverb.
 *
 * Honest status: synthesised, not recorded. It is designed to be replaced
 * layer-by-layer with recorded Foley without changing any call site.
 */
export class Foley {
  constructor() {
    this.ctx = null;
    this.enabled = true;
    this.volume = 0.8;
    this.voices = 0;
    this.maxVoices = 36;
    this.loops = new Map();
    this._seed = 3;
  }

  rnd() { this._seed = (this._seed * 16807) % 2147483647; return this._seed / 2147483647; }

  /** Create the context on a user gesture (autoplay policy). */
  unlock(shared = null, output = null) {
    if (this.ctx) { this.ctx.resume?.(); return; }
    const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!shared && !AC) return;
    const ctx = shared ?? new AC();
    this.ctx = ctx;
    this.master = ctx.createGain(); this.master.gain.value = this.volume;
    const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -14; comp.knee.value = 8; comp.ratio.value = 4; comp.attack.value = 0.003; comp.release.value = 0.12;
    this.master.connect(comp).connect(output ?? ctx.destination);
    this.reverb = ctx.createConvolver(); this.reverb.buffer = this._impulse(2.2, 2.6);
    this.wet = ctx.createGain(); this.wet.gain.value = 0.55;
    this.reverb.connect(this.wet).connect(this.master);
    const len = ctx.sampleRate * 2;
    this.white = ctx.createBuffer(1, len, ctx.sampleRate);
    const w = this.white.getChannelData(0);
    for (let i = 0; i < len; i++) w[i] = Math.random() * 2 - 1;
    this.pink = ctx.createBuffer(1, len, ctx.sampleRate);
    const p = this.pink.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0;
    for (let i = 0; i < len; i++) { const x = w[i]; b0 = 0.997 * b0 + x * 0.029591; b1 = 0.985 * b1 + x * 0.032534; b2 = 0.95 * b2 + x * 0.048056; p[i] = (b0 + b1 + b2 + x * 0.05) * 0.9; }
  }

  _impulse(seconds, decay) {
    const ctx = this.ctx, n = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(2, n, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = buf.getChannelData(c);
      for (let i = 0; i < n; i++) { const t = i / n; d[i] = (Math.random() * 2 - 1) * Math.pow(1 - t, decay) * (i < 400 ? i / 400 : 1); }
    }
    return buf;
  }

  setVolume(v) { this.volume = v; if (this.master) this.master.gain.value = v; }

  setListener(camera) {
    if (!this.ctx) return;
    const L = this.ctx.listener, p = camera.position;
    const f = [0, 0, -1], u = [0, 1, 0];
    const e = camera.matrixWorld.elements;
    f[0] = -e[8]; f[1] = -e[9]; f[2] = -e[10]; u[0] = e[4]; u[1] = e[5]; u[2] = e[6];
    if (L.positionX) { L.positionX.value = p.x; L.positionY.value = p.y; L.positionZ.value = p.z; L.forwardX.value = f[0]; L.forwardY.value = f[1]; L.forwardZ.value = f[2]; L.upX.value = u[0]; L.upY.value = u[1]; L.upZ.value = u[2]; }
    else { L.setPosition(p.x, p.y, p.z); L.setOrientation(...f, ...u); }
    this._cam = p.clone();
  }

  /** A spatial voice: returns its input node, or null when over budget. */
  _voice(pos, { reverb = 0.3, gain = 1, life = 2 } = {}) {
    if (!this.ctx || !this.enabled || this.voices >= this.maxVoices) return null;
    const ctx = this.ctx;
    const input = ctx.createGain(); input.gain.value = gain;
    const air = ctx.createBiquadFilter(); air.type = 'lowpass';
    const dist = this._cam && pos ? Math.hypot(pos[0] - this._cam.x, pos[1] - this._cam.y, pos[2] - this._cam.z) : 3;
    air.frequency.value = 20000 * Math.exp(-dist * 0.045);
    const pan = ctx.createPanner();
    pan.panningModel = 'HRTF'; pan.distanceModel = 'inverse'; pan.refDistance = 1.8; pan.rolloffFactor = 1.1; pan.maxDistance = 60;
    if (pos) { if (pan.positionX) { pan.positionX.value = pos[0]; pan.positionY.value = pos[1]; pan.positionZ.value = pos[2]; } else pan.setPosition(...pos); }
    const send = ctx.createGain(); send.gain.value = reverb * (0.8 + this.rnd() * 0.4) * (1 + dist * 0.03);
    input.connect(air).connect(pan).connect(this.master);
    pan.connect(send).connect(this.reverb);
    this.voices++;
    setTimeout(() => { this.voices--; try { input.disconnect(); } catch { /* already gone */ } }, life * 1000 + 200);
    return input;
  }

  /* ---------------- layers ---------------- */

  _noise(dest, { t = 0, dur = 0.1, type = 'bandpass', freq = 2000, freqEnd = null, q = 1, gain = 0.5, attack = 0.002, pink = false, curve = 4 }) {
    const ctx = this.ctx, t0 = ctx.currentTime + t;
    const src = ctx.createBufferSource(); src.buffer = pink ? this.pink : this.white;
    src.playbackRate.value = 0.9 + this.rnd() * 0.2;
    const f = ctx.createBiquadFilter(); f.type = type; f.Q.value = q; f.frequency.setValueAtTime(freq, t0);
    if (freqEnd) f.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), t0 + dur);
    const g = ctx.createGain(); g.gain.setValueAtTime(0, t0); g.gain.linearRampToValueAtTime(gain, t0 + attack);
    g.gain.setTargetAtTime(0, t0 + attack, dur / curve);
    src.connect(f).connect(g).connect(dest);
    src.start(t0, this.rnd() * 1.5); src.stop(t0 + dur * 2 + 0.1);
  }

  _modal(dest, { t = 0, freqs, decays, gains, gain = 0.3, detune = 0.004 }) {
    const ctx = this.ctx, t0 = ctx.currentTime + t;
    freqs.forEach((fr, i) => {
      const o = ctx.createOscillator(); o.type = 'sine';
      o.frequency.value = fr * (1 + (this.rnd() - 0.5) * 2 * detune);
      const g = ctx.createGain(); const a = gain * (gains?.[i] ?? 1 / (i + 1));
      g.gain.setValueAtTime(0, t0); g.gain.linearRampToValueAtTime(a, t0 + 0.0015); g.gain.setTargetAtTime(0, t0 + 0.0015, (decays?.[i] ?? 0.3) / 4);
      o.connect(g).connect(dest); o.start(t0); o.stop(t0 + (decays?.[i] ?? 0.3) * 1.5 + 0.05);
    });
  }

  _thump(dest, { t = 0, f0 = 120, f1 = 45, dur = 0.18, gain = 0.6 }) {
    const ctx = this.ctx, t0 = ctx.currentTime + t;
    const o = ctx.createOscillator(); o.type = 'sine';
    o.frequency.setValueAtTime(f0, t0); o.frequency.exponentialRampToValueAtTime(f1, t0 + dur);
    const g = ctx.createGain(); g.gain.setValueAtTime(0, t0); g.gain.linearRampToValueAtTime(gain, t0 + 0.004); g.gain.setTargetAtTime(0, t0 + 0.01, dur / 3);
    o.connect(g).connect(dest); o.start(t0); o.stop(t0 + dur * 2);
  }

  _grains(dest, { t = 0, count = 20, spread = 0.3, freq = [1500, 5000], gain = 0.15, len = 0.012, type = 'bandpass', q = 3 }) {
    for (let i = 0; i < count; i++) {
      const tt = t + Math.pow(this.rnd(), 1.6) * spread;
      this._noise(dest, { t: tt, dur: len * (0.6 + this.rnd()), freq: freq[0] + (freq[1] - freq[0]) * this.rnd(), q, gain: gain * (1 - (tt - t) / (spread + 0.01)) * (0.5 + this.rnd()), type, attack: 0.0008, curve: 3 });
    }
  }

  _chirps(dest, { t = 0, count = 5, spread = 0.25, f0 = 500, f1 = 1600, gain = 0.08 }) {
    const ctx = this.ctx;
    for (let i = 0; i < count; i++) {
      const t0 = ctx.currentTime + t + this.rnd() * spread;
      const o = ctx.createOscillator(); o.type = 'sine';
      const a = f0 * (0.7 + this.rnd() * 0.6);
      o.frequency.setValueAtTime(a, t0); o.frequency.exponentialRampToValueAtTime(a * f1 / f0, t0 + 0.03);
      const g = ctx.createGain(); g.gain.setValueAtTime(0, t0); g.gain.linearRampToValueAtTime(gain, t0 + 0.004); g.gain.setTargetAtTime(0, t0 + 0.006, 0.012);
      o.connect(g).connect(dest); o.start(t0); o.stop(t0 + 0.08);
    }
  }

  _swell(dest, { t = 0, dur = 0.6, freq = 600, freqEnd = 4000, gain = 0.3, q = 2 }) {
    const ctx = this.ctx, t0 = ctx.currentTime + t;
    const src = ctx.createBufferSource(); src.buffer = this.pink;
    const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = q; f.frequency.setValueAtTime(freq, t0); f.frequency.exponentialRampToValueAtTime(freqEnd, t0 + dur);
    const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(gain, t0 + dur * 0.92); g.gain.linearRampToValueAtTime(0, t0 + dur);
    src.connect(f).connect(g).connect(dest); src.start(t0); src.stop(t0 + dur + 0.05);
  }

  /* ---------------- named sounds ---------------- */

  play(name, { pos = [0, 1, 0], energy = 1, element = null, surface = null, dur = null } = {}) {
    if (!this.ctx) return;
    const e = Math.max(0.2, Math.min(2, energy));
    const v = (o) => this._voice(pos, o);
    const metal = (d, base, decay = 0.9, g = 0.25) => this._modal(d, { freqs: [1, 2.32, 3.85, 5.34, 6.81, 8.93].map((r) => r * base), decays: [decay, decay * 0.8, decay * 0.6, decay * 0.45, decay * 0.3, decay * 0.2], gains: [1, 0.7, 0.55, 0.4, 0.25, 0.15], gain: g * e });
    let d;
    switch (name) {
      case 'clash':
        if (!(d = v({ reverb: 0.35, life: 1.6 }))) return;
        this._noise(d, { dur: 0.02, type: 'highpass', freq: 3000, gain: 0.9 * e });
        metal(d, 1180 + this.rnd() * 160, 0.45, 0.2);
        this._thump(d, { f0: 220, f1: 110, dur: 0.06, gain: 0.25 * e });
        this._grains(d, { count: 8, spread: 0.06, freq: [4000, 9000], gain: 0.1 });
        break;
      case 'ring':
        if (!(d = v({ reverb: 0.45, life: 2.2 }))) return;
        metal(d, 1240 + this.rnd() * 220, 1.7, 0.14);
        metal(d, 2010 + this.rnd() * 160, 1.1, 0.06);
        break;
      case 'pierce':
        if (!(d = v({ reverb: 0.25 }))) return;
        this._noise(d, { dur: 0.13, freq: 2200, freqEnd: 5200, q: 4, gain: 0.5 * e });
        metal(d, 2100, 0.35, 0.12);
        this._thump(d, { f0: 160, f1: 70, dur: 0.1, gain: 0.35 * e });
        break;
      case 'blunt-stone':
        if (!(d = v({ reverb: 0.45, life: 2 }))) return;
        this._noise(d, { dur: 0.12, type: 'lowpass', freq: 1400, freqEnd: 300, gain: 1 * e, pink: true });
        this._thump(d, { f0: 90, f1: 38, dur: 0.35, gain: 0.9 * e });
        this._grains(d, { t: 0.02, count: 40, spread: 0.6, freq: [500, 3000], gain: 0.16, len: 0.02, q: 1.5 });
        break;
      case 'wood':
        if (!(d = v({ reverb: 0.3 }))) return;
        this._noise(d, { dur: 0.015, type: 'highpass', freq: 2500, gain: 0.7 * e });
        this._modal(d, { freqs: [410, 980, 1640, 2300], decays: [0.16, 0.09, 0.06, 0.04], gain: 0.35 * e });
        this._grains(d, { t: 0.01, count: 16, spread: 0.35, freq: [1500, 4500], gain: 0.12, len: 0.008, q: 4 });
        break;
      case 'flesh':
        if (!(d = v({ reverb: 0.18 }))) return;
        this._thump(d, { f0: 130, f1: 55, dur: 0.16, gain: 0.85 * e });
        this._noise(d, { dur: 0.09, freq: 800, freqEnd: 420, q: 1.4, gain: 0.45 * e, pink: true });
        this._noise(d, { t: 0.01, dur: 0.14, type: 'highpass', freq: 4000, gain: 0.08 });
        break;
      case 'shield':
        if (!(d = v({ reverb: 0.4, life: 1.5 }))) return;
        this._thump(d, { f0: 150, f1: 80, dur: 0.22, gain: 0.8 * e });
        this._modal(d, { freqs: [182, 377, 611, 905], decays: [0.32, 0.22, 0.14, 0.09], gain: 0.3 * e });
        metal(d, 1550, 0.45, 0.08);
        this._noise(d, { dur: 0.03, type: 'highpass', freq: 2500, gain: 0.5 });
        break;
      case 'whoosh': {
        const dd = dur ?? 0.22;
        if (!(d = v({ reverb: 0.15, life: dd + 0.5 }))) return;
        this._swell(d, { dur: dd * 0.65, freq: 300 * e, freqEnd: 1600 * e, gain: 0.32 * Math.min(1.4, e), q: 1.6 });
        this._noise(d, { t: dd * 0.6, dur: dd * 0.6, freq: 1500 * e, freqEnd: 500, q: 1.2, gain: 0.2 });
        break;
      }
      case 'parry-perfect':
        if (!(d = v({ reverb: 0.55, life: 2.2 }))) return;
        this._noise(d, { dur: 0.015, type: 'highpass', freq: 4000, gain: 0.9 });
        metal(d, 1420, 1.6, 0.2);
        this._modal(d, { t: 0.02, freqs: [2637, 3951, 5274], decays: [1.4, 1.1, 0.8], gains: [1, 0.7, 0.4], gain: 0.12 });
        this._grains(d, { t: 0.01, count: 14, spread: 0.12, freq: [5000, 10000], gain: 0.12, len: 0.006 });
        break;
      case 'counter':
        if (!(d = v({ reverb: 0.5, life: 1.8 }))) return;
        this._modal(d, { freqs: [880, 1318, 1760], decays: [0.9, 0.8, 0.7], gains: [1, 0.8, 0.6], gain: 0.1 });
        this._modal(d, { t: 0.09, freqs: [1174, 1760, 2349], decays: [0.9, 0.7, 0.6], gains: [1, 0.8, 0.5], gain: 0.1 });
        this._swell(d, { dur: 0.3, freq: 1200, freqEnd: 7000, gain: 0.07 });
        break;
      case 'guard-crush':
        if (!(d = v({ reverb: 0.5, life: 2 }))) return;
        metal(d, 760, 1.2, 0.26);
        this._thump(d, { f0: 110, f1: 40, dur: 0.4, gain: 1 * e });
        this._noise(d, { dur: 0.35, type: 'lowpass', freq: 900, freqEnd: 120, gain: 0.6, pink: true });
        break;
      case 'heavy-recoil':
        if (!(d = v({ reverb: 0.55, life: 2 }))) return;
        this._thump(d, { f0: 75, f1: 32, dur: 0.6, gain: 1 * e });
        this._noise(d, { dur: 0.5, type: 'lowpass', freq: 400, freqEnd: 80, gain: 0.5, pink: true });
        this._modal(d, { t: 0.05, freqs: [3100, 4700, 6200], decays: [0.7, 0.5, 0.35], gain: 0.04 });
        break;
      case 'crumble':
        if (!(d = v({ reverb: 0.5, life: 2.6 }))) return;
        this._noise(d, { dur: 0.3, type: 'lowpass', freq: 700, freqEnd: 150, gain: 0.7, pink: true });
        this._grains(d, { count: 70, spread: 1.4, freq: [300, 2500], gain: 0.18, len: 0.025, q: 1.2 });
        this._thump(d, { t: 0.15, f0: 70, f1: 35, dur: 0.4, gain: 0.5 });
        break;
      case 'shatter':
        if (!(d = v({ reverb: 0.55, life: 2.4 }))) return;
        this._noise(d, { dur: 0.04, type: 'highpass', freq: 3500, gain: 0.8 });
        this._grains(d, { count: 60, spread: 0.9, freq: [3000, 11000], gain: 0.13, len: 0.006, q: 6 });
        for (let i = 0; i < 6; i++) this._modal(d, { t: this.rnd() * 0.6, freqs: [2800 + this.rnd() * 3500], decays: [0.25], gain: 0.05 });
        break;
      case 'armor-break':
        if (!(d = v({ reverb: 0.4, life: 2 }))) return;
        metal(d, 640, 0.6, 0.25); metal(d, 1210, 0.4, 0.14);
        this._noise(d, { dur: 0.08, freq: 2500, q: 2, gain: 0.5 });
        for (let i = 0; i < 4; i++) metal(d, 900 + this.rnd() * 900, 0.2, 0.05);
        break;
      case 'fire-whoomp':
        if (!(d = v({ reverb: 0.35, life: 2 }))) return;
        this._swell(d, { dur: 0.25, freq: 150, freqEnd: 900, gain: 0.5, q: 0.8 });
        this._noise(d, { t: 0.2, dur: 0.6, type: 'lowpass', freq: 1200, freqEnd: 300, gain: 0.35, pink: true });
        this._grains(d, { t: 0.15, count: 30, spread: 1.0, freq: [1500, 6000], gain: 0.06, len: 0.004, q: 5 });
        break;
      case 'zap':
        if (!(d = v({ reverb: 0.4, life: 1.6 }))) return;
        this._noise(d, { dur: 0.03, type: 'highpass', freq: 2000, gain: 1 });
        this._grains(d, { count: 40, spread: 0.5, freq: [2000, 9000], gain: 0.16, len: 0.004, q: 2, type: 'highpass' });
        this._thump(d, { t: 0.02, f0: 180, f1: 60, dur: 0.2, gain: 0.5 });
        break;
      case 'hiss':
        if (!(d = v({ reverb: 0.3, life: (dur ?? 2) + 0.5 }))) return;
        this._noise(d, { dur: dur ?? 1.6, type: 'highpass', freq: 3500, gain: 0.25, attack: 0.08, curve: 2 });
        this._chirps(d, { count: 6, spread: 0.6, f0: 900, f1: 2200, gain: 0.04 });
        break;
      case 'ice-crack':
        if (!(d = v({ reverb: 0.5, life: 2 }))) return;
        this._noise(d, { dur: 0.01, type: 'highpass', freq: 5000, gain: 1 });
        this._modal(d, { freqs: [1900, 3340, 5120, 7020], decays: [0.6, 0.45, 0.3, 0.2], gain: 0.13 });
        this._grains(d, { t: 0.03, count: 30, spread: 0.5, freq: [4000, 10000], gain: 0.1, len: 0.005, q: 5 });
        break;
      case 'resonance':
        if (!(d = v({ reverb: 0.6, life: 2.4 }))) return;
        this._modal(d, { freqs: [660, 990, 1485, 2227], decays: [1.6, 1.3, 1.0, 0.7], gain: 0.14, detune: 0.012 });
        this._modal(d, { t: 0.25, freqs: [700, 1050], decays: [1.0, 0.8], gain: 0.1, detune: 0.02 });
        this._grains(d, { t: 0.3, count: 30, spread: 0.6, freq: [3000, 9000], gain: 0.1, len: 0.006, q: 5 });
        break;
      case 'orbital':
        if (!(d = v({ reverb: 0.5, life: 2.8 }))) return;
        this._thump(d, { f0: 60, f1: 30, dur: 1.6, gain: 0.5 });
        this._swell(d, { dur: 1.2, freq: 200, freqEnd: 1400, gain: 0.18, q: 6 });
        break;
      case 'step': {
        const m = surface?.material ?? 'stone';
        if (!(d = v({ reverb: 0.12, gain: 0.7 * e, life: 0.8 }))) return;
        if (m === 'snow') this._grains(d, { count: 26, spread: 0.12, freq: [1800, 6000], gain: 0.16, len: 0.006, q: 2 });
        else if (m === 'water') { this._noise(d, { dur: 0.16, freq: 600, freqEnd: 2200, q: 1.2, gain: 0.35 }); this._chirps(d, { t: 0.04, count: 5, spread: 0.2 }); }
        else if (m === 'ice') { this._noise(d, { dur: 0.008, type: 'highpass', freq: 4000, gain: 0.6 }); this._modal(d, { freqs: [3100, 4400], decays: [0.12, 0.08], gain: 0.05 }); }
        else if (m === 'soil' && (surface?.wetness ?? 0) > 0.45) { this._noise(d, { dur: 0.18, type: 'lowpass', freq: 500, freqEnd: 140, q: 3, gain: 0.55, pink: true }); this._chirps(d, { t: 0.12, count: 1, f0: 220, f1: 90, gain: 0.08 }); }
        else if (m === 'ash') this._noise(d, { dur: 0.12, type: 'lowpass', freq: 1100, gain: 0.3, pink: true });
        else if (m === 'sand' || m === 'soil') this._noise(d, { dur: 0.09, type: 'lowpass', freq: 3200, gain: 0.3 });
        else if (m === 'wood') { this._modal(d, { freqs: [165, 340, 610], decays: [0.18, 0.1, 0.06], gain: 0.4 }); this._noise(d, { dur: 0.01, type: 'highpass', freq: 2000, gain: 0.3 }); }
        else if (m === 'vegetation') this._grains(d, { count: 14, spread: 0.15, freq: [2000, 7000], gain: 0.08, len: 0.01, q: 1 });
        else { this._noise(d, { dur: 0.01, type: 'highpass', freq: 2500, gain: 0.4 }); this._thump(d, { f0: 140, f1: 80, dur: 0.05, gain: 0.25 }); }
        break;
      }
      case 'land':
        if (!(d = v({ reverb: 0.4, life: 1.5 }))) return;
        this._thump(d, { f0: 95, f1: 40, dur: 0.28, gain: 0.9 });
        this._noise(d, { dur: 0.2, type: 'lowpass', freq: 900, freqEnd: 200, gain: 0.45, pink: true });
        this.play('step', { pos, surface, energy: 1.6 });
        break;
      case 'telegraph':
        if (!(d = v({ reverb: 0.3, life: (dur ?? 0.5) + 0.4 }))) return;
        this._swell(d, { dur: dur ?? 0.5, freq: 250, freqEnd: 2400, gain: 0.16, q: 3 });
        break;
      case 'finisher':
        if (!(d = this._voice(null, { reverb: 0.7, life: 2.6 }))) return;
        this._thump(d, { f0: 70, f1: 24, dur: 1.4, gain: 0.9 });
        this._swell(d, { dur: 0.5, freq: 3000, freqEnd: 200, gain: 0.1, q: 0.7 });
        break;
      case 'slowmo':
        if (!(d = this._voice(null, { reverb: 0.6, life: 1.6 }))) return;
        this._noise(d, { dur: 0.9, type: 'lowpass', freq: 2400, freqEnd: 120, gain: 0.25, attack: 0.05, curve: 2, pink: true });
        break;
      case 'launch':
        if (!(d = v({ reverb: 0.2 }))) return;
        this._thump(d, { f0: 200, f1: 90, dur: 0.06, gain: 0.5 });
        this._noise(d, { dur: 0.08, freq: 1800, freqEnd: 600, q: 2, gain: 0.25 });
        break;
      case 'impact-far':
        if (!(d = v({ reverb: 0.8, life: 2.4 }))) return;
        this._thump(d, { f0: 80, f1: 35, dur: 0.5, gain: 0.8 });
        this._noise(d, { dur: 0.4, type: 'lowpass', freq: 600, freqEnd: 150, gain: 0.5, pink: true });
        break;
      case 'chime':
        if (!(d = v({ reverb: 0.6, life: 2 }))) return;
        this._modal(d, { freqs: [523, 1046, 1568, 2093].map((f) => f * (element === 'void' ? 0.75 : 1)), decays: [1.2, 0.9, 0.7, 0.5], gain: 0.08 });
        break;
      case 'overload':
        if (!(d = v({ reverb: 0.6, life: 3 }))) return;
        this._swell(d, { dur: 0.35, freq: 400, freqEnd: 6000, gain: 0.2, q: 6 });
        this._thump(d, { t: 0.33, f0: 90, f1: 30, dur: 0.7, gain: 1 });
        this._noise(d, { t: 0.33, dur: 0.6, type: 'lowpass', freq: 1500, freqEnd: 200, gain: 0.6, pink: true });
        break;
      case 'glitch':
        if (!(d = v({ reverb: 0.3, life: 1.2 }))) return;
        this._grains(d, { count: 24, spread: 0.6, freq: [200, 8000], gain: 0.18, len: 0.03, q: 8 });
        break;
      // arena firearms (layered synthesis, original)
      case 'gun-breaker':
        if (!(d = v({ reverb: 0.5, life: 1.6 }))) return;
        this._thump(d, { f0: 140, f1: 38, dur: 0.22, gain: 1 });
        this._noise(d, { dur: 0.16, type: 'lowpass', freq: 5200, freqEnd: 300, gain: 0.85, attack: 0.001, curve: 3 });
        this._noise(d, { t: 0.01, dur: 0.35, type: 'bandpass', freq: 900, freqEnd: 200, q: 0.8, gain: 0.3, pink: true });
        this._grains(d, { t: 0.3, count: 3, spread: 0.12, freq: [2500, 6000], gain: 0.06, len: 0.01 });
        break;
      case 'gun-lancet':
        if (!(d = v({ reverb: 0.3, life: 0.8 }))) return;
        this._thump(d, { f0: 240, f1: 90, dur: 0.06, gain: 0.5 });
        this._noise(d, { dur: 0.06, type: 'bandpass', freq: 3200, freqEnd: 1200, q: 1.4, gain: 0.45, attack: 0.001, curve: 3 });
        this._chirps(d, { count: 1, spread: 0.01, f0: 1800, f1: 600, gain: 0.05 });
        break;
      case 'gun-arc':
        if (!(d = v({ reverb: 0.3, life: 0.8 }))) return;
        this._grains(d, { count: 10, spread: 0.08, freq: [1500, 9000], gain: 0.12, len: 0.012, q: 6 });
        this._chirps(d, { count: 2, spread: 0.04, f0: 900, f1: 2400, gain: 0.05 });
        break;
      case 'gun-havoc':
        if (!(d = v({ reverb: 0.6, life: 2 }))) return;
        this._thump(d, { f0: 90, f1: 30, dur: 0.4, gain: 0.9 });
        this._noise(d, { dur: 0.6, type: 'lowpass', freq: 1800, freqEnd: 200, gain: 0.6, attack: 0.004, curve: 2, pink: true });
        this._swell(d, { t: 0.02, dur: 0.3, freq: 3000, freqEnd: 600, gain: 0.08, q: 1 });
        break;
      case 'reload':
        if (!(d = v({ reverb: 0.15, life: 1.4 }))) return;
        this._modal(d, { freqs: [1800, 3400, 5200], decays: [0.06, 0.04, 0.03], gain: 0.08 });
        this._modal(d, { t: 0.45, freqs: [1400, 2900, 4700], decays: [0.08, 0.05, 0.04], gain: 0.1 });
        this._noise(d, { t: 0.46, dur: 0.05, freq: 2400, q: 2, gain: 0.15 });
        break;
      case 'empty':
        if (!(d = v({ reverb: 0.1, life: 0.5 }))) return;
        this._modal(d, { freqs: [2600, 5100], decays: [0.03, 0.02], gain: 0.07 });
        break;
      default: break;
    }
  }

  /** Sustained loop (elemental-loop, beam, stance). Returns a stop() handle. */
  loop(id, { pos = [0, 1, 0], element = 'arcane', kind = 'element' } = {}) {
    if (!this.ctx || this.loops.has(id)) return () => this.stop(id);
    const ctx = this.ctx;
    const d = this._voice(pos, { reverb: 0.4, gain: 0, life: 30 });
    if (!d) return () => {};
    const t0 = ctx.currentTime;
    d.gain.setValueAtTime(0, t0); d.gain.linearRampToValueAtTime(1, t0 + 0.3);
    const nodes = [];
    const src = ctx.createBufferSource(); src.buffer = this.pink; src.loop = true;
    const f = ctx.createBiquadFilter(); f.type = 'bandpass';
    const shapes = { fire: [700, 0.7, 0.18], storm: [3200, 2.5, 0.12], frost: [5200, 9, 0.07], water: [900, 1, 0.12], wind: [1300, 0.8, 0.16], void: [180, 4, 0.18], light: [2600, 6, 0.06], holy: [2100, 7, 0.06] };
    const [fr, q, g] = shapes[element] ?? [1100, 3, 0.1];
    f.frequency.value = fr; f.Q.value = q;
    const lfo = ctx.createOscillator(); lfo.frequency.value = element === 'storm' ? 13 : 0.7;
    const lg = ctx.createGain(); lg.gain.value = fr * 0.25; lfo.connect(lg).connect(f.frequency);
    const ng = ctx.createGain(); ng.gain.value = g * 2.5;
    src.connect(f).connect(ng).connect(d); src.start(); lfo.start();
    nodes.push(src, lfo);
    const drone = [ctx.createOscillator(), ctx.createOscillator()];
    const base = { fire: 82, storm: 110, frost: 330, void: 55, holy: 264, light: 392 }[element] ?? 147;
    drone.forEach((o, i) => { o.frequency.value = base * (i ? 1.502 : 1) * (1 + i * 0.003); const og = ctx.createGain(); og.gain.value = 0.035; o.connect(og).connect(d); o.start(); nodes.push(o); });
    let crackle = null;
    if (element === 'fire' || element === 'storm') crackle = setInterval(() => this._grains(d, { count: 6, spread: 0.25, freq: element === 'fire' ? [1500, 6000] : [3000, 9000], gain: element === 'fire' ? 0.08 : 0.12, len: 0.004, q: 4 }), 250);
    this.loops.set(id, { d, nodes, crackle });
    return () => this.stop(id);
  }

  stop(id) {
    const L = this.loops.get(id);
    if (!L) return;
    this.loops.delete(id);
    const t0 = this.ctx.currentTime;
    L.d.gain.cancelScheduledValues(t0); L.d.gain.setValueAtTime(L.d.gain.value, t0); L.d.gain.linearRampToValueAtTime(0, t0 + 0.5);
    if (L.crackle) clearInterval(L.crackle);
    setTimeout(() => { for (const n of L.nodes) { try { n.stop(); } catch { /* stopped */ } } }, 600);
  }

  stopAll() { for (const id of [...this.loops.keys()]) this.stop(id); }
}
