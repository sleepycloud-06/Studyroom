// Background sounds and chimes, all generated in the browser with the
// Web Audio API (no audio files, nothing streamed). Only you hear them;
// they are never sent to the room.

import { getAudioContext, resumeAudio } from './audio.js';

export const SOUND_TYPES = ['off', 'white', 'pink', 'brown', 'rain', 'waves'];

// Pink noise filter (Julius O. Smith, "Spectral Audio Signal Processing").
const PINK = { feedforward: [0.049922035, -0.095993537, 0.050612699, -0.004408786], feedback: [1, -2.494956002, 2.017265875, -0.5221894] };
// Brown (red) noise: a leaky integrator.
const BROWN = { feedforward: [0.03], feedback: [1, -0.995] };

const BUFFER_SECONDS = 10;
let whiteBuffer = null;

function whiteNoiseBuffer(ctx) {
  if (!whiteBuffer || whiteBuffer.sampleRate !== ctx.sampleRate) {
    const length = ctx.sampleRate * BUFFER_SECONDS;
    whiteBuffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = whiteBuffer.getChannelData(0);
    for (let i = 0; i < length; i += 1) data[i] = Math.random() * 2 - 1;
  }
  return whiteBuffer;
}

function noise(ctx) {
  const source = ctx.createBufferSource();
  source.buffer = whiteNoiseBuffer(ctx);
  source.loop = true;
  source.start(0, Math.random() * BUFFER_SECONDS);
  return source;
}

const gainNode = (ctx, value) => new GainNode(ctx, { gain: value });
const filter = (ctx, type, frequency, Q = 0.7) => new BiquadFilterNode(ctx, { type, frequency, Q });

/** Build one sound. Returns the nodes to stop and any timers to clear. */
function buildSound(type, ctx, out) {
  const sources = [];
  const timers = [];
  const src = () => {
    const s = noise(ctx);
    sources.push(s);
    return s;
  };

  switch (type) {
    case 'white':
      src().connect(gainNode(ctx, 0.14)).connect(out);
      break;
    case 'pink':
      src().connect(new IIRFilterNode(ctx, PINK)).connect(gainNode(ctx, 2.4)).connect(out);
      break;
    case 'brown':
      src().connect(new IIRFilterNode(ctx, BROWN)).connect(gainNode(ctx, 1.1)).connect(out);
      break;
    case 'rain': {
      // Steady hiss of falling rain...
      src()
        .connect(new IIRFilterNode(ctx, PINK))
        .connect(filter(ctx, 'highpass', 500))
        .connect(filter(ctx, 'lowpass', 7000))
        .connect(gainNode(ctx, 2.6))
        .connect(out);
      // ...a soft low rumble...
      src()
        .connect(new IIRFilterNode(ctx, BROWN))
        .connect(filter(ctx, 'lowpass', 320))
        .connect(gainNode(ctx, 0.6))
        .connect(out);
      // ...and individual drops.
      let nextDrop = ctx.currentTime + 0.1;
      const dropsPerSecond = 16;
      timers.push(
        setInterval(() => {
          while (nextDrop < ctx.currentTime + 0.3) {
            scheduleDrop(ctx, out, nextDrop);
            nextDrop += -Math.log(1 - Math.random()) / dropsPerSecond;
          }
          if (nextDrop < ctx.currentTime) nextDrop = ctx.currentTime + 0.05;
        }, 100),
      );
      break;
    }
    case 'waves': {
      const swell = gainNode(ctx, 0.5);
      const tone = filter(ctx, 'lowpass', 550);
      src().connect(new IIRFilterNode(ctx, BROWN)).connect(tone).connect(swell).connect(gainNode(ctx, 1.6)).connect(out);
      // Two slow, unrelated oscillations make the waves rise and fall unevenly.
      for (const [rate, depth, toneDepth] of [[0.075, 0.33, 380], [0.047, 0.15, 160]]) {
        const lfo = new OscillatorNode(ctx, { frequency: rate });
        lfo.connect(gainNode(ctx, depth)).connect(swell.gain);
        lfo.connect(gainNode(ctx, toneDepth)).connect(tone.frequency);
        lfo.start();
        sources.push(lfo);
      }
      break;
    }
    default:
      break;
  }
  return { sources, timers };
}

function scheduleDrop(ctx, out, time) {
  const source = ctx.createBufferSource();
  source.buffer = whiteNoiseBuffer(ctx);
  const band = filter(ctx, 'bandpass', 1800 + Math.random() * 4500, 2 + Math.random() * 6);
  const env = gainNode(ctx, 0);
  const peak = 0.08 + Math.random() * 0.3;
  env.gain.setValueAtTime(0, time);
  env.gain.linearRampToValueAtTime(peak, time + 0.002);
  env.gain.exponentialRampToValueAtTime(0.0001, time + 0.03 + Math.random() * 0.06);
  source.connect(band).connect(env).connect(out);
  source.start(time, Math.random() * (BUFFER_SECONDS - 0.2), 0.12);
}

export class AmbientSound {
  constructor() {
    this.type = 'off';
    this.volume = 40; // 0-100
    this.current = null;
  }

  levelFor(volume) {
    return Math.pow(volume / 100, 1.6) * 1.2;
  }

  setVolume(volume) {
    this.volume = Math.min(100, Math.max(0, Number(volume) || 0));
    if (this.current) {
      const ctx = getAudioContext();
      this.current.master.gain.setTargetAtTime(this.levelFor(this.volume), ctx.currentTime, 0.08);
    }
  }

  play(type) {
    if (!SOUND_TYPES.includes(type)) type = 'off';
    this.stop();
    this.type = type;
    if (type === 'off') return;
    const ctx = getAudioContext();
    resumeAudio();
    const master = gainNode(ctx, 0);
    master.connect(ctx.destination);
    master.gain.setTargetAtTime(this.levelFor(this.volume), ctx.currentTime, 0.4);
    this.current = { master, ...buildSound(type, ctx, master) };
  }

  stop() {
    const current = this.current;
    this.current = null;
    this.type = 'off';
    if (!current) return;
    const ctx = getAudioContext();
    current.master.gain.setTargetAtTime(0, ctx.currentTime, 0.15);
    for (const timer of current.timers) clearInterval(timer);
    setTimeout(() => {
      for (const source of current.sources) {
        try {
          source.stop();
        } catch {
          // already stopped
        }
      }
      current.master.disconnect();
    }, 700);
  }
}

const CHIMES = {
  focus: [523.25, 659.25, 783.99], // rising: time to focus
  break: [783.99, 659.25, 523.25], // falling: time to rest
  reward: [659.25, 987.77, 1318.51],
};

/** A short bell. kind: 'focus' | 'break' | 'reward' */
export function chime(kind) {
  const notes = CHIMES[kind];
  if (!notes) return;
  const ctx = getAudioContext();
  resumeAudio();
  const out = gainNode(ctx, 0.16);
  out.connect(ctx.destination);
  notes.forEach((frequency, i) => {
    const start = ctx.currentTime + 0.05 + i * 0.17;
    for (const [multiple, amplitude] of [[1, 1], [2, 0.3], [3.01, 0.1]]) {
      const osc = new OscillatorNode(ctx, { frequency: frequency * multiple });
      const env = gainNode(ctx, 0);
      env.gain.setValueAtTime(0, start);
      env.gain.linearRampToValueAtTime(amplitude, start + 0.01);
      env.gain.exponentialRampToValueAtTime(0.0001, start + 1.3 / multiple);
      osc.connect(env).connect(out);
      osc.start(start);
      osc.stop(start + 1.5);
    }
  });
  setTimeout(() => out.disconnect(), 3000);
}
