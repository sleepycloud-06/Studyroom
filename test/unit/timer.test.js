import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_SETTINGS, RoomTimer, sanitizeSettings } from '../../server/timer.js';

const MIN = 1000; // a "minute" is one second in these tests

function makeTimer(settings) {
  return new RoomTimer({ minuteMs: MIN, settings });
}

test('starts idle', () => {
  const timer = makeTimer();
  const snap = timer.snapshot(0);
  assert.equal(snap.phase, 'idle');
  assert.equal(snap.running, false);
  assert.equal(snap.phaseId, null);
  assert.deepEqual(snap.settings, DEFAULT_SETTINGS);
});

test('start begins a running focus block', () => {
  const timer = makeTimer();
  assert.equal(timer.apply('start', 0), true);
  const snap = timer.snapshot(0);
  assert.equal(snap.phase, 'focus');
  assert.equal(snap.running, true);
  assert.equal(snap.remainingMs, 25 * MIN);
  assert.ok(snap.phaseId);
  assert.equal(timer.apply('start', 10), false, 'starting again changes nothing');
});

test('pause keeps the remaining time and start resumes it', () => {
  const timer = makeTimer();
  timer.apply('start', 0);
  timer.apply('pause', 5 * MIN);
  assert.equal(timer.snapshot(100 * MIN).remainingMs, 20 * MIN, 'time does not pass while paused');
  timer.apply('start', 100 * MIN);
  assert.equal(timer.snapshot(101 * MIN).remainingMs, 19 * MIN);
  assert.equal(timer.msUntilDue(101 * MIN), 19 * MIN);
});

test('a completed focus block moves to a short break and counts', () => {
  const timer = makeTimer();
  timer.apply('start', 0);
  const firstId = timer.phaseId;
  assert.equal(timer.tick(10 * MIN), null, 'not due yet');
  assert.equal(timer.tick(25 * MIN), 'focus');
  const snap = timer.snapshot(25 * MIN);
  assert.equal(snap.phase, 'shortBreak');
  assert.equal(snap.completedFocus, 1);
  assert.equal(snap.running, true);
  assert.notEqual(snap.phaseId, firstId);
});

test('every fourth completed block is followed by a long break', () => {
  const timer = makeTimer();
  timer.apply('start', 0);
  let now = 0;
  const phases = [];
  for (let i = 0; i < 8; i += 1) {
    now += timer.msUntilDue(now);
    timer.tick(now);
    phases.push(timer.phase);
  }
  assert.deepEqual(phases, ['shortBreak', 'focus', 'shortBreak', 'focus', 'shortBreak', 'focus', 'longBreak', 'focus']);
  assert.equal(timer.completedFocus, 4);
});

test('skipping a focus block does not count it', () => {
  const timer = makeTimer();
  timer.apply('start', 0);
  timer.apply('skip', 3 * MIN);
  assert.equal(timer.phase, 'shortBreak');
  assert.equal(timer.completedFocus, 0);
  assert.equal(timer.running, true, 'keeps running because it was running');
});

test('skipping while paused leaves the next phase paused', () => {
  const timer = makeTimer();
  timer.apply('start', 0);
  timer.apply('pause', MIN);
  timer.apply('skip', 2 * MIN);
  assert.equal(timer.phase, 'shortBreak');
  assert.equal(timer.running, false);
  assert.equal(timer.snapshot(50 * MIN).remainingMs, 5 * MIN);
});

test('with autoStartNext off, the next phase waits for start', () => {
  const timer = makeTimer({ autoStartNext: false });
  timer.apply('start', 0);
  timer.tick(25 * MIN);
  assert.equal(timer.phase, 'shortBreak');
  assert.equal(timer.running, false);
  assert.equal(timer.msUntilDue(30 * MIN), null);
});

test('reset returns to idle', () => {
  const timer = makeTimer();
  timer.apply('start', 0);
  timer.tick(25 * MIN);
  assert.equal(timer.apply('reset', 26 * MIN), true);
  assert.equal(timer.phase, 'idle');
  assert.equal(timer.completedFocus, 0);
  assert.equal(timer.apply('reset', 27 * MIN), false);
});

test('changing settings mid-block keeps the time already spent', () => {
  const timer = makeTimer();
  timer.apply('start', 0);
  timer.updateSettings({ focusMin: 50 }, 10 * MIN);
  assert.equal(timer.snapshot(10 * MIN).remainingMs, 40 * MIN);
  assert.equal(timer.durationMs, 50 * MIN);
  timer.updateSettings({ focusMin: 5 }, 20 * MIN);
  assert.equal(timer.snapshot(20 * MIN).remainingMs, 0, 'already past the new length');
  assert.equal(timer.tick(20 * MIN), 'focus');
});

test('sanitizeSettings clamps numbers and ignores junk', () => {
  const s = sanitizeSettings({ focusMin: 999, shortBreakMin: -3, longBreakMin: '20', longBreakEvery: 'x', autoMute: 'yes', autoStartNext: false });
  assert.equal(s.focusMin, 180);
  assert.equal(s.shortBreakMin, 1);
  assert.equal(s.longBreakMin, 20);
  assert.equal(s.longBreakEvery, DEFAULT_SETTINGS.longBreakEvery);
  assert.equal(s.autoMute, DEFAULT_SETTINGS.autoMute);
  assert.equal(s.autoStartNext, false);
  assert.deepEqual(sanitizeSettings(null), DEFAULT_SETTINGS);
});
