export function createSound() {
  let context;
  let enabled = false;
  let noise;

  async function toggle() {
    enabled = !enabled;
    if (!enabled) return false;
    const Audio = window.AudioContext ?? window.webkitAudioContext;
    if (!Audio) return (enabled = false);
    try {
      context ??= new Audio();
      await context.resume();
      if (!noise) {
        noise = context.createBuffer(1, context.sampleRate / 3, context.sampleRate);
        const data = noise.getChannelData(0);
        for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
      }
    } catch {
      enabled = false;
    }
    return enabled;
  }

  function cue(event) {
    if (!enabled || !noise || context.state !== 'running') return;
    const profile = {
      prepare: [0.045, 580, 0.18],
      hit: event.guard ? [0.15, 2750, 0.13] : [0.22, event.heavy ? 180 : 420, 0.19],
      burst: [0.25, 590, 0.25],
      reaction: [0.18, 1400, 0.29],
      evade: [0.065, 840, 0.16],
    }[event.kind];
    if (!profile) return;
    const [level, cutoff, length] = profile;
    const time = context.currentTime;
    const source = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const gain = context.createGain();
    const pan = context.createStereoPanner();
    source.buffer = noise;
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(cutoff, time);
    filter.frequency.exponentialRampToValueAtTime(cutoff * 0.36, time + length);
    gain.gain.setValueAtTime(level, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + length);
    pan.pan.value = Math.max(-0.8, Math.min(0.8, (event.x ?? 0) / 7));
    source.connect(filter).connect(gain).connect(pan).connect(context.destination);
    source.start(time);
    source.stop(time + length);
  }

  return { toggle, cue };
}
