// One shared Web Audio context for the whole app (mic level meters,
// background sounds and chimes). Browsers keep it suspended until the
// person clicks or types something, so we resume it on the first gesture.

let ctx = null;

export function getAudioContext() {
  if (!ctx) {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    ctx = new AudioContextClass();
  }
  return ctx;
}

export function resumeAudio() {
  if (ctx && ctx.state === 'suspended') ctx.resume().catch(() => {});
}

// iOS only unlocks audio on some of these, so listen to all of them.
for (const type of ['pointerdown', 'keydown', 'click', 'touchend']) {
  window.addEventListener(type, resumeAudio, { capture: true });
}

/**
 * Watch the loudness of an audio track. Calls onLevel(rms) about 10 times a
 * second, where rms is roughly 0 (silence) to 0.3 (loud speech).
 * Returns a function that stops watching.
 */
export function watchLevel(track, onLevel) {
  const audio = getAudioContext();
  const source = audio.createMediaStreamSource(new MediaStream([track]));
  const analyser = audio.createAnalyser();
  analyser.fftSize = 1024;
  source.connect(analyser);
  const samples = new Float32Array(analyser.fftSize);
  const timer = setInterval(() => {
    analyser.getFloatTimeDomainData(samples);
    let sum = 0;
    for (const v of samples) sum += v * v;
    onLevel(Math.sqrt(sum / samples.length));
  }, 100);
  return () => {
    clearInterval(timer);
    source.disconnect();
    analyser.disconnect();
  };
}
