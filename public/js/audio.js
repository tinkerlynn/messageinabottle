// Gentle waves and a cork pop, synthesised with the Web Audio API
// so there are no sound files to load.

let ctx = null;
let master = null;
let started = false;
let muted = localStorage.getItem('mib_muted') === '1';

export function isMuted() {
  return muted;
}

function noiseBuffer(seconds, brown) {
  const length = Math.floor(ctx.sampleRate * seconds);
  const buffer = ctx.createBuffer(2, length, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch);
    let last = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      if (brown) {
        last = (last + 0.02 * white) / 1.02;
        data[i] = last * 3.2;
      } else {
        data[i] = white * 0.5;
      }
    }
    // fade the ends together so the loop has no click
    const fade = Math.floor(ctx.sampleRate * 0.5);
    for (let i = 0; i < fade; i++) {
      const t = i / fade;
      data[i] = data[i] * t + data[length - fade + i] * (1 - t);
    }
  }
  return buffer;
}

function swell(rate, depth, base, target) {
  const gain = ctx.createGain();
  gain.gain.value = base;
  const lfo = ctx.createOscillator();
  lfo.frequency.value = rate;
  const lfoGain = ctx.createGain();
  lfoGain.gain.value = depth;
  lfo.connect(lfoGain).connect(gain.gain);
  lfo.start();
  gain.connect(target);
  return gain;
}

function startWaves() {
  // deep rolling body of the sea
  const deep = ctx.createBufferSource();
  deep.buffer = noiseBuffer(9, true);
  deep.loop = true;
  const low = ctx.createBiquadFilter();
  low.type = 'lowpass';
  low.frequency.value = 520;
  deep.connect(low).connect(swell(0.085, 0.16, 0.24, master));
  deep.start();

  // the hiss of foam on sand, on a slower, offset swell
  const foam = ctx.createBufferSource();
  foam.buffer = noiseBuffer(7, false);
  foam.loop = true;
  const band = ctx.createBiquadFilter();
  band.type = 'bandpass';
  band.frequency.value = 1500;
  band.Q.value = 0.6;
  const soft = ctx.createBiquadFilter();
  soft.type = 'lowpass';
  soft.frequency.value = 3200;
  foam.connect(band).connect(soft).connect(swell(0.062, 0.035, 0.038, master));
  foam.start();
}

/** Starts the waves. Browsers only allow audio after a user gesture. */
export function startAudio() {
  if (started) {
    if (ctx?.state === 'suspended') ctx.resume();
    return;
  }
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) return;
  started = true;
  ctx = new AudioCtx();
  master = ctx.createGain();
  master.gain.value = 0;
  master.connect(ctx.destination);
  startWaves();
  if (!muted) master.gain.setTargetAtTime(0.9, ctx.currentTime, 2.5);
}

export function setMuted(value) {
  muted = value;
  localStorage.setItem('mib_muted', value ? '1' : '0');
  if (!ctx) return;
  master.gain.cancelScheduledValues(ctx.currentTime);
  master.gain.setTargetAtTime(value ? 0 : 0.9, ctx.currentTime, value ? 0.15 : 0.8);
}

export function corkPop() {
  if (!ctx || muted) return;
  const t = ctx.currentTime + 0.01;

  // the hollow "thup"
  const osc = ctx.createOscillator();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(520, t);
  osc.frequency.exponentialRampToValueAtTime(140, t + 0.09);
  const og = ctx.createGain();
  og.gain.setValueAtTime(0.0001, t);
  og.gain.exponentialRampToValueAtTime(0.55, t + 0.006);
  og.gain.exponentialRampToValueAtTime(0.0001, t + 0.14);
  osc.connect(og).connect(ctx.destination);
  osc.start(t);
  osc.stop(t + 0.16);

  // the little burst of air
  const burst = ctx.createBufferSource();
  const len = Math.floor(ctx.sampleRate * 0.05);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 2;
  burst.buffer = buf;
  const bp = ctx.createBiquadFilter();
  bp.type = 'bandpass';
  bp.frequency.value = 1800;
  bp.Q.value = 1.2;
  const bg = ctx.createGain();
  bg.gain.value = 0.35;
  burst.connect(bp).connect(bg).connect(ctx.destination);
  burst.start(t);
}
