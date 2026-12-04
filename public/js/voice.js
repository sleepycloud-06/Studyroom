// Turns loudness readings (about ten a second) into "is this person
// talking?" plus a smooth 0..1 intensity that drives the glow around their
// video. Readings are linear levels: 0 is silence, 1 is as loud as possible,
// normal speech is roughly 0.03 to 0.3.

/** Above this level a reading counts as talking. */
export const TALKING_LEVEL = 0.02;

/** Map a linear level to 0..1 on a decibel scale (-45 dB is 0, -15 dB is 1). */
export function loudness(level) {
  if (!(level > 0)) return 0;
  const db = 20 * Math.log10(level);
  return Math.min(1, Math.max(0, (db + 45) / 30));
}

export class VoiceMeter {
  /**
   * @param {object} [options]
   * @param {number} [options.threshold] level that counts as talking
   * @param {number} [options.startAfter] loud readings in a row before it says "talking"
   * @param {number} [options.stopAfter] quiet readings in a row before it says "stopped"
   */
  constructor({ threshold = TALKING_LEVEL, startAfter = 2, stopAfter = 6 } = {}) {
    this.threshold = threshold;
    this.startAfter = startAfter;
    this.stopAfter = stopAfter;
    this.reset();
  }

  reset() {
    this.speaking = false;
    this.loud = 0;
    this.quiet = 0;
    this.intensity = 0;
  }

  /** Add a reading. Returns { speaking, intensity }. */
  push(level) {
    const value = Number.isFinite(level) && level > 0 ? level : 0;
    if (value > this.threshold) {
      this.loud += 1;
      this.quiet = 0;
    } else {
      this.quiet += 1;
      this.loud = 0;
    }
    if (!this.speaking && this.loud >= this.startAfter) this.speaking = true;
    else if (this.speaking && this.quiet >= this.stopAfter) this.speaking = false;

    // Rise quickly with the voice, fall back gently so the glow doesn't flicker.
    const target = this.speaking ? Math.max(0.15, loudness(value)) : 0;
    const rate = target > this.intensity ? 0.6 : 0.3;
    this.intensity += (target - this.intensity) * rate;
    if (this.intensity < 0.01) this.intensity = 0;
    return { speaking: this.speaking, intensity: this.intensity };
  }
}
