// The shared Pomodoro timer for one room.
//
// This file is pure logic: callers pass in `now` (milliseconds) and are
// responsible for scheduling a call to `tick(now)` when the phase ends.
// That keeps it deterministic and easy to unit test.

import { randomUUID } from 'node:crypto';

export const DEFAULT_SETTINGS = Object.freeze({
  focusMin: 25,
  shortBreakMin: 5,
  longBreakMin: 15,
  longBreakEvery: 4,
  autoMute: true,
  autoStartNext: true,
});

const NUMBER_LIMITS = {
  focusMin: [1, 180],
  shortBreakMin: [1, 60],
  longBreakMin: [1, 90],
  longBreakEvery: [2, 12],
};

const BOOLEAN_KEYS = ['autoMute', 'autoStartNext'];

export const PHASES = ['idle', 'focus', 'shortBreak', 'longBreak'];

/** Merge user-supplied settings into `base`, clamping every value. */
export function sanitizeSettings(input, base = DEFAULT_SETTINGS) {
  const out = { ...base };
  if (!input || typeof input !== 'object') return out;
  for (const [key, [min, max]] of Object.entries(NUMBER_LIMITS)) {
    if (input[key] === undefined || input[key] === null || input[key] === '') continue;
    const n = Math.round(Number(input[key]));
    if (Number.isFinite(n)) out[key] = Math.min(max, Math.max(min, n));
  }
  for (const key of BOOLEAN_KEYS) {
    if (typeof input[key] === 'boolean') out[key] = input[key];
  }
  return out;
}

export class RoomTimer {
  /**
   * @param {object} [options]
   * @param {number} [options.minuteMs] length of one "minute"; tests shrink it.
   * @param {object} [options.settings]
   */
  constructor({ minuteMs = 60_000, settings } = {}) {
    this.minuteMs = minuteMs;
    this.settings = sanitizeSettings(settings);
    this.phase = 'idle';
    this.phaseId = null;
    this.running = false;
    this.durationMs = 0;
    this.endsAt = 0; // only meaningful while running
    this.remainingMs = 0; // only meaningful while paused
    this.completedFocus = 0;
  }

  phaseDurationMs(phase) {
    const s = this.settings;
    const minutes = {
      focus: s.focusMin,
      shortBreak: s.shortBreakMin,
      longBreak: s.longBreakMin,
    }[phase] ?? 0;
    return minutes * this.minuteMs;
  }

  remaining(now) {
    if (this.phase === 'idle') return 0;
    return this.running ? Math.max(0, this.endsAt - now) : this.remainingMs;
  }

  enterPhase(phase, now, running) {
    this.phase = phase;
    this.phaseId = phase === 'idle' ? null : randomUUID();
    this.durationMs = this.phaseDurationMs(phase);
    this.running = phase !== 'idle' && running;
    this.remainingMs = this.durationMs;
    this.endsAt = this.running ? now + this.durationMs : 0;
  }

  nextPhase() {
    if (this.phase !== 'focus') return 'focus';
    const every = this.settings.longBreakEvery;
    return this.completedFocus > 0 && this.completedFocus % every === 0 ? 'longBreak' : 'shortBreak';
  }

  /**
   * Move on to the next phase.
   * `completed` is true when the countdown ran out, false when someone skipped.
   * Returns the phase that just ended.
   */
  advance(now, { completed }) {
    const ended = this.phase;
    const wasRunning = this.running;
    if (ended === 'focus' && completed) this.completedFocus += 1;
    const next = this.nextPhase();
    const run = completed ? this.settings.autoStartNext : wasRunning;
    this.enterPhase(next, now, run);
    return ended;
  }

  /**
   * Apply a user action. Returns true if anything changed.
   * Actions: start (also resumes), pause, skip, reset.
   */
  apply(action, now) {
    switch (action) {
      case 'start':
        if (this.phase === 'idle') {
          this.completedFocus = 0;
          this.enterPhase('focus', now, true);
          return true;
        }
        if (!this.running) {
          this.endsAt = now + this.remainingMs;
          this.running = true;
          return true;
        }
        return false;
      case 'pause':
        if (this.phase === 'idle' || !this.running) return false;
        this.remainingMs = this.remaining(now);
        this.running = false;
        return true;
      case 'skip':
        if (this.phase === 'idle') return false;
        this.advance(now, { completed: false });
        return true;
      case 'reset':
        if (this.phase === 'idle' && this.completedFocus === 0) return false;
        this.completedFocus = 0;
        this.enterPhase('idle', now, false);
        return true;
      default:
        return false;
    }
  }

  /**
   * Change settings. The current phase keeps the time already spent in it,
   * so changing focus from 25 to 50 minutes mid-session adds 25 minutes.
   */
  updateSettings(input, now) {
    const elapsed = this.durationMs - this.remaining(now);
    this.settings = sanitizeSettings(input, this.settings);
    if (this.phase === 'idle') return;
    this.durationMs = this.phaseDurationMs(this.phase);
    const left = Math.max(0, this.durationMs - elapsed);
    if (this.running) this.endsAt = now + left;
    else this.remainingMs = left;
  }

  /**
   * Call when the scheduled timeout fires. If the phase is over, advances
   * and returns the phase that ended; otherwise returns null.
   */
  tick(now) {
    if (this.phase === 'idle' || !this.running) return null;
    if (this.endsAt - now > 25) return null; // fired early; caller reschedules
    return this.advance(now, { completed: true });
  }

  /** Milliseconds until `tick` should be called, or null if nothing is due. */
  msUntilDue(now) {
    if (this.phase === 'idle' || !this.running) return null;
    return Math.max(0, this.endsAt - now);
  }

  snapshot(now) {
    return {
      phase: this.phase,
      phaseId: this.phaseId,
      running: this.running,
      durationMs: this.durationMs,
      remainingMs: this.remaining(now),
      completedFocus: this.completedFocus,
      settings: { ...this.settings },
    };
  }
}
