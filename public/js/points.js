// Points and focus statistics.
//
// Everything here is a pure function over a plain "progress" object, so it
// can be unit tested in Node. The browser saves that object in localStorage
// (see store.js).
//
// How points work:
//   - While a shared focus block is running and your status is "Focusing",
//     your focus time is counted: 1 point per full minute.
//   - Finish a whole focus block (at least 80% of it counted) for a bonus.
//   - Reach your daily focus goal for a bonus, once per day.
//   - When a block ends, its points wait in a reward card. You claim them
//     with one click. Until you claim, new focus time is not counted, so the
//     room cannot keep earning points for someone who walked away.

export const RULES = Object.freeze({
  pointsPerMinute: 1,
  fullBlockBonus: 5,
  fullBlockRatio: 0.8,
  dailyGoalBonus: 20,
  ledgerSize: 200,
  daysKept: 400,
  // Longest gap between two counting ticks that still counts. Background tabs
  // may only tick once a minute; a longer gap usually means the computer slept.
  maxTickMs: 65_000,
});

export const DAILY_GOAL_OPTIONS = [30, 60, 90, 120, 180, 240, 300];

/** Local calendar day as YYYY-MM-DD. */
export function dayKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function emptyProgress() {
  return { version: 1, balance: 0, ledger: [], days: {}, pending: null, session: null };
}

/** Repair whatever was loaded from storage into a valid progress object. */
export function normalizeProgress(raw) {
  const p = emptyProgress();
  if (!raw || typeof raw !== 'object') return p;
  if (Number.isFinite(raw.balance)) p.balance = Math.max(0, Math.floor(raw.balance));
  if (Array.isArray(raw.ledger)) p.ledger = raw.ledger.filter((e) => e && Number.isFinite(e.delta)).slice(-RULES.ledgerSize);
  if (raw.days && typeof raw.days === 'object') p.days = raw.days;
  if (raw.pending && Array.isArray(raw.pending.items) && raw.pending.items.length) p.pending = raw.pending;
  if (raw.session && typeof raw.session === 'object' && Number.isFinite(raw.session.focusedMs)) p.session = raw.session;
  return p;
}

export function getDay(progress, key) {
  const day = progress.days[key] ?? (progress.days[key] = {});
  day.focusMs ??= 0;
  day.blocks ??= 0;
  day.tabAways ??= 0;
  day.goalBonus ??= false;
  return day;
}

/** Drop very old days so storage does not grow forever. */
export function pruneDays(progress, now = new Date()) {
  const cutoff = new Date(now);
  cutoff.setDate(cutoff.getDate() - RULES.daysKept);
  const cutoffKey = dayKey(cutoff);
  for (const key of Object.keys(progress.days)) {
    if (key < cutoffKey) delete progress.days[key];
  }
}

/**
 * Begin tracking a focus block.
 * @param {object} info { roomId, phaseId, durationMs, minuteMs, now, owner }
 */
export function startSession(progress, { roomId, phaseId, durationMs, minuteMs, now = Date.now(), owner = '' }) {
  progress.session = {
    roomId,
    phaseId,
    durationMs,
    minuteMs,
    focusedMs: 0,
    startedAt: now,
    updatedAt: now,
    owner,
  };
  return progress.session;
}

/** Whether new focus time can be counted right now. */
export function canEarn(progress) {
  return Boolean(progress.session) && !progress.pending;
}

/** Count `ms` of focus time. Returns how much was actually counted. */
export function addFocusTime(progress, ms, now = Date.now()) {
  const s = progress.session;
  if (!s) return 0;
  s.updatedAt = now;
  if (progress.pending || !(ms > 0) || ms > RULES.maxTickMs) return 0;
  s.focusedMs += ms;
  getDay(progress, dayKey(new Date(now))).focusMs += ms;
  return ms;
}

/** Points earned so far in the current block (shown live, granted at the end). */
export function sessionPoints(session) {
  if (!session || !session.minuteMs) return 0;
  return Math.floor(session.focusedMs / session.minuteMs) * RULES.pointsPerMinute;
}

/**
 * End the current block and turn it into a reward waiting to be claimed.
 * @param {object} info
 * @param {boolean} info.completed the block ran to the end (not skipped or left early)
 * @param {number} [info.dailyGoalMin]
 * @returns the new reward items, or null if nothing was earned
 */
export function finishSession(progress, { completed, now = Date.now(), dailyGoalMin = 60 }) {
  const s = progress.session;
  progress.session = null;
  if (!s || !s.minuteMs) return null;

  const items = [];
  const minutes = Math.floor(s.focusedMs / s.minuteMs);
  if (minutes > 0) items.push({ reason: 'focus', minutes, points: minutes * RULES.pointsPerMinute });

  const day = getDay(progress, dayKey(new Date(now)));
  const fullBlock = completed && s.durationMs > 0 && s.focusedMs >= RULES.fullBlockRatio * s.durationMs;
  if (fullBlock) {
    day.blocks += 1;
    items.push({ reason: 'fullBlock', points: RULES.fullBlockBonus });
  }
  if (!day.goalBonus && day.focusMs >= dailyGoalMin * s.minuteMs) {
    day.goalBonus = true;
    items.push({ reason: 'dailyGoal', goalMin: dailyGoalMin, points: RULES.dailyGoalBonus });
  }

  if (items.length === 0) return null;
  if (progress.pending) progress.pending.items.push(...items);
  else progress.pending = { items, createdAt: now };
  return items;
}

export function pendingTotal(progress) {
  return progress.pending ? progress.pending.items.reduce((sum, item) => sum + item.points, 0) : 0;
}

/** Move the waiting reward into the balance. Returns the points added. */
export function claimPending(progress, now = Date.now()) {
  if (!progress.pending) return 0;
  const total = pendingTotal(progress);
  progress.balance += total;
  progress.ledger.push({ ts: now, delta: total, items: progress.pending.items });
  if (progress.ledger.length > RULES.ledgerSize) {
    progress.ledger.splice(0, progress.ledger.length - RULES.ledgerSize);
  }
  progress.pending = null;
  return total;
}

/**
 * Consecutive days with at least one full focus block, ending today
 * (or yesterday, if today has none yet).
 */
export function streak(progress, today = new Date()) {
  const has = (date) => (progress.days[dayKey(date)]?.blocks ?? 0) > 0;
  const cursor = new Date(today);
  if (!has(cursor)) cursor.setDate(cursor.getDate() - 1);
  let count = 0;
  while (has(cursor) && count < RULES.daysKept) {
    count += 1;
    cursor.setDate(cursor.getDate() - 1);
  }
  return count;
}
