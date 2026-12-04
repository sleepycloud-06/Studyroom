import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  RULES,
  addFocusTime,
  canEarn,
  claimPending,
  dayKey,
  emptyProgress,
  finishSession,
  getDay,
  normalizeProgress,
  pendingTotal,
  sessionPoints,
  startSession,
  streak,
} from '../../public/js/points.js';

const MIN = 60_000;
const NOW = new Date(2026, 11, 4, 15, 0, 0).getTime(); // Dec 4 2026, 3 pm local

function newSession(progress, { durationMin = 25, now = NOW } = {}) {
  return startSession(progress, { roomId: 'quiet-fox-42', phaseId: 'p1', durationMs: durationMin * MIN, minuteMs: MIN, now, owner: 'tab' });
}

/** Add `minutes` of focus time in one-minute ticks. */
function focus(progress, minutes, start = NOW) {
  for (let i = 1; i <= minutes; i += 1) addFocusTime(progress, MIN, start + i * MIN);
}

test('focus time adds up and shows live points', () => {
  const p = emptyProgress();
  newSession(p);
  focus(p, 12);
  addFocusTime(p, 30_000, NOW + 13 * MIN);
  assert.equal(p.session.focusedMs, 12.5 * MIN);
  assert.equal(sessionPoints(p.session), 12, 'only full minutes count');
  assert.equal(getDay(p, dayKey(new Date(NOW))).focusMs, 12.5 * MIN);
});

test('a gap longer than the tick limit (e.g. the computer slept) is ignored', () => {
  const p = emptyProgress();
  newSession(p);
  assert.equal(addFocusTime(p, RULES.maxTickMs + 1, NOW), 0);
  assert.equal(p.session.focusedMs, 0);
});

test('finishing a whole block earns minutes plus the full-block bonus', () => {
  const p = emptyProgress();
  newSession(p);
  focus(p, 21); // 84% of 25 minutes
  const items = finishSession(p, { completed: true, now: NOW + 25 * MIN, dailyGoalMin: 120 });
  assert.deepEqual(items, [
    { reason: 'focus', minutes: 21, points: 21 },
    { reason: 'fullBlock', points: RULES.fullBlockBonus },
  ]);
  assert.equal(pendingTotal(p), 21 + RULES.fullBlockBonus);
  assert.equal(p.session, null);
  assert.equal(getDay(p, dayKey(new Date(NOW))).blocks, 1);
});

test('no full-block bonus below 80% or when the block was skipped', () => {
  const short = emptyProgress();
  newSession(short);
  focus(short, 19); // 76%
  assert.deepEqual(finishSession(short, { completed: true, now: NOW, dailyGoalMin: 120 }), [{ reason: 'focus', minutes: 19, points: 19 }]);

  const skipped = emptyProgress();
  newSession(skipped);
  focus(skipped, 25);
  assert.deepEqual(finishSession(skipped, { completed: false, now: NOW, dailyGoalMin: 120 }), [{ reason: 'focus', minutes: 25, points: 25 }]);
});

test('nothing earned means no reward', () => {
  const p = emptyProgress();
  newSession(p);
  addFocusTime(p, 30_000, NOW);
  assert.equal(finishSession(p, { completed: false, now: NOW }), null);
  assert.equal(p.pending, null);
});

test('time does not count while a reward waits to be claimed', () => {
  const p = emptyProgress();
  newSession(p);
  focus(p, 25);
  finishSession(p, { completed: true, now: NOW + 25 * MIN, dailyGoalMin: 120 });
  newSession(p, { now: NOW + 30 * MIN });
  assert.equal(canEarn(p), false);
  focus(p, 10, NOW + 30 * MIN);
  assert.equal(p.session.focusedMs, 0);

  const added = claimPending(p, NOW + 41 * MIN);
  assert.equal(added, 25 + RULES.fullBlockBonus);
  assert.equal(canEarn(p), true);
  focus(p, 3, NOW + 41 * MIN);
  assert.equal(p.session.focusedMs, 3 * MIN);
});

test('claiming moves the reward into the balance and history', () => {
  const p = emptyProgress();
  newSession(p);
  focus(p, 10);
  finishSession(p, { completed: false, now: NOW, dailyGoalMin: 120 });
  assert.equal(claimPending(p, NOW), 10);
  assert.equal(p.balance, 10);
  assert.equal(p.pending, null);
  assert.equal(p.ledger.length, 1);
  assert.equal(p.ledger[0].delta, 10);
  assert.equal(claimPending(p, NOW), 0, 'nothing left to claim');
});

test('the daily goal bonus is given once per day', () => {
  const p = emptyProgress();
  newSession(p);
  focus(p, 25);
  const first = finishSession(p, { completed: true, now: NOW + 25 * MIN, dailyGoalMin: 30 });
  assert.equal(first.some((i) => i.reason === 'dailyGoal'), false);
  claimPending(p);

  newSession(p, { now: NOW + 30 * MIN });
  focus(p, 25, NOW + 30 * MIN);
  const second = finishSession(p, { completed: true, now: NOW + 55 * MIN, dailyGoalMin: 30 });
  assert.deepEqual(second.find((i) => i.reason === 'dailyGoal'), { reason: 'dailyGoal', goalMin: 30, points: RULES.dailyGoalBonus });
  claimPending(p);

  newSession(p, { now: NOW + 60 * MIN });
  focus(p, 25, NOW + 60 * MIN);
  const third = finishSession(p, { completed: true, now: NOW + 85 * MIN, dailyGoalMin: 30 });
  assert.equal(third.some((i) => i.reason === 'dailyGoal'), false);
});

test('streak counts consecutive days with a full block', () => {
  const p = emptyProgress();
  const day = (offset) => {
    const d = new Date(NOW);
    d.setDate(d.getDate() + offset);
    return d;
  };
  for (const offset of [-4, -2, -1]) getDay(p, dayKey(day(offset))).blocks = 1;
  assert.equal(streak(p, day(0)), 2, 'today not done yet: yesterday and the day before');
  getDay(p, dayKey(day(0))).blocks = 1;
  assert.equal(streak(p, day(0)), 3);
  assert.equal(streak(p, day(2)), 0, 'missed a day');
});

test('normalizeProgress repairs bad data', () => {
  assert.deepEqual(normalizeProgress(null), emptyProgress());
  const p = normalizeProgress({ balance: -5, ledger: [{ delta: 3 }, null, { delta: 'x' }], days: 'nope', pending: { items: [] } });
  assert.equal(p.balance, 0);
  assert.equal(p.ledger.length, 1);
  assert.deepEqual(p.days, {});
  assert.equal(p.pending, null);
});
