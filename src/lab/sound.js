const prepare = { noise: [0.045, 580, 0.18] };
const impact = { noise: [0.19, 420, 0.17], tones: [[105, 58, 0.1, 0.075, 0, 'triangle']] };
const heavyImpact = { noise: [0.23, 220, 0.21], tones: [[90, 42, 0.13, 0.15, 0, 'triangle']] };
const guard = { noise: [0.12, 2750, 0.13], tones: [[460, 315, 0.075, 0.04]] };
const rangedImpact = { noise: [0.086, 1180, 0.12] };
const ray = {
  noise: [0.065, 3600, 0.12, 860],
  tones: [[1450, 330, 0.125, 0.095, 0, 'triangle'], [540, 216, 0.17, 0.05, 0.017]],
};
const kinetic = {
  noise: [0.26, 3100, 0.105, 510],
  tones: [[145, 43, 0.125, 0.17, 0, 'triangle']],
};
const profiles = {
  prepare,
  burst: { noise: [0.25, 590, 0.25], tones: [[100, 45, 0.21, 0.13, 0, 'triangle']] },
  reaction: { noise: [0.18, 1400, 0.29], tones: [[420, 210, 0.29, 0.09, 0, 'triangle']] },
  evade: { noise: [0.065, 840, 0.16] },
  parry: {
    noise: [0.12, 5350, 0.09, 2700],
    tones: [[988, 930, 0.21, 0.095], [1480, 1410, 0.22, 0.062, 0.028], [1976, 1830, 0.14, 0.04, 0.066]],
  },
  counter: {
    noise: [0.15, 2100, 0.16, 390],
    tones: [[190, 78, 0.16, 0.13, 0, 'triangle'], [557, 830, 0.13, 0.055, 0.041]],
  },
  poise: { noise: [0.09, 860, 0.16], tones: [[230, 100, 0.16, 0.08, 0, 'triangle']] },
  reload: { noise: [0.052, 2860, 0.075], tones: [[330, 270, 0.045, 0.036, 0.06, 'triangle']] },
  empty: { tones: [[200, 84, 0.065, 0.06, 0, 'triangle']] },
  vault: { noise: [0.082, 680, 0.2, 2150], tones: [[150, 245, 0.15, 0.037]] },
  skid: { noise: [0.13, 1800, 0.28, 490] },
  surge: { noise: [0.105, 1100, 0.24, 380], tones: [[195, 82, 0.14, 0.072, 0, 'triangle']] },
  land: { noise: [0.09, 330, 0.15], tones: [[102, 52, 0.135, 0.072, 0, 'triangle']] },
};

function profileFor(event) {
  if (event.kind === 'shot') return event.weapon === 'kinetic' ? kinetic : ray;
  if (event.kind === 'hit') {
    if (event.guard) return guard;
    if (event.weapon === 'ray' || event.weapon === 'kinetic') return rangedImpact;
    return event.heavy ? heavyImpact : impact;
  }
  if (event.kind === 'traversal') {
    const action = { jump: 'vault', dash: 'surge', slide: 'skid' }[event.action] ?? event.action;
    return profiles[action];
  }
  return profiles[event.kind];
}

// [combat-dynamics] One sound system for the ring: the duel's cue synth and the
// combat-dynamics Foley (72-recipe audio layer) share this context, bus and toggle.
import { Foley } from '../fx/audio/Foley.js';

export function createSound() {
  let context;
  let master;
  let noise;
  let enabled = false;
  const foley = new Foley();
  foley.enabled = false;

  async function toggle() {
    enabled = !enabled;
    foley.enabled = enabled;
    if (!enabled) {
      if (master) master.gain.value = 0;
      foley.stopAll();
      return false;
    }
    const Audio = window.AudioContext ?? window.webkitAudioContext;
    if (!Audio) return (enabled = false);
    try {
      context ??= new Audio();
      if (!noise) {
        master = context.createGain();
        master.connect(context.destination);
        noise = context.createBuffer(1, Math.floor(context.sampleRate / 3), context.sampleRate);
        const data = noise.getChannelData(0);
        for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
      }
      foley.unlock(context, master);
      await context.resume();
      master.gain.value = enabled ? 0.86 : 0;
    } catch {
      enabled = false;
    }
    foley.enabled = enabled;
    return enabled;
  }

  function envelope(level, time, duration, output) {
    const gain = context.createGain();
    gain.gain.setValueAtTime(0.001, time);
    gain.gain.exponentialRampToValueAtTime(level, time + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.001, time + duration);
    gain.connect(output);
    return gain;
  }

  function playNoise([level, frequency, duration, end = frequency * 0.36], time, output, finish) {
    const source = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const gain = envelope(level, time, duration, output);
    source.buffer = noise;
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(frequency, time);
    filter.frequency.exponentialRampToValueAtTime(end, time + duration);
    source.connect(filter).connect(gain);
    source.onended = () => {
      source.disconnect();
      filter.disconnect();
      gain.disconnect();
      finish();
    };
    source.start(time);
    source.stop(time + duration);
  }

  function playTone([frequency, end, duration, level, delay = 0, type = 'sine'], time, output, finish) {
    const tone = context.createOscillator();
    const start = time + delay;
    const gain = envelope(level, start, duration, output);
    tone.type = type;
    tone.frequency.setValueAtTime(frequency, start);
    tone.frequency.exponentialRampToValueAtTime(end, start + duration);
    tone.connect(gain);
    tone.onended = () => {
      tone.disconnect();
      gain.disconnect();
      finish();
    };
    tone.start(start);
    tone.stop(start + duration);
  }

  function cue(event) {
    if (!enabled || !noise || context.state !== 'running') return;
    const profile = profileFor(event);
    if (!profile) return;
    const x = (event.kind === 'shot' ? event.from?.[0] : event.x) ?? event.position?.[0] ?? 0;
    const pan = context.createStereoPanner();
    pan.pan.value = Math.max(-0.8, Math.min(0.8, x / 7));
    pan.connect(master);
    const time = context.currentTime;
    const tones = profile.tones ?? [];
    let playing = tones.length + Number(Boolean(profile.noise));
    const finish = () => {
      playing--;
      if (playing === 0) pan.disconnect();
    };
    if (profile.noise) playNoise(profile.noise, time, pan, finish);
    for (const tone of tones) playTone(tone, time, pan, finish);
  }

  return { toggle, cue, foley, get enabled() { return enabled; } };
}
