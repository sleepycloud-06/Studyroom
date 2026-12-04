// Counting focus time in a room, the tab-switch reminder, and the
// Progress tab (points, stats, rules, history and preferences).

import { formatDuration, locale, onLangChange, t } from './i18n.js';
import {
  DAILY_GOAL_OPTIONS,
  RULES,
  addFocusTime,
  dayKey,
  finishSession,
  getDay,
  sessionPoints,
  startSession,
  streak,
} from './points.js';
import { highlightRewardCard } from './rewards.js';
import { TAB_ID, loadProfile, loadProgress, saveProfile, updateProgress } from './store.js';
import { $, el, formatClock, notify, toast } from './ui.js';

// A session last touched longer ago than this belongs to a tab that is gone.
// (Background tabs may only tick once a minute, so this must be over 60 s.)
const STALE_MS = 90_000;
const AWAY_NOTIFY_MS = 60_000;
const WELCOME_BACK_MS = 30_000;

const dailyGoalMin = () => loadProfile().dailyGoalMin;

/** On pages without a room: turn a session left behind by a closed tab into a reward. */
export function finalizeStaleSession(now = Date.now()) {
  const s = loadProgress().session;
  if (!s) return;
  if (s.owner === TAB_ID || now - s.updatedAt >= STALE_MS) {
    updateProgress((progress) => finishSession(progress, { completed: false, now, dailyGoalMin: dailyGoalMin() }));
  }
}

export class FocusTracker {
  /**
   * @param {object} options
   * @param {() => object} options.getState returns { inRoom, roomId, timer, status, remainingMs }
   * @param {number} options.minuteMs
   */
  constructor({ getState, minuteMs }) {
    this.getState = getState;
    this.minuteMs = minuteMs;
    this.lastTick = Date.now();
    this.otherTab = false;
    this.interval = null;
    this.awayStart = 0;
    this.awayTimer = null;
    this.onVisibility = this.onVisibility.bind(this);
    this.renderSession = this.renderSession.bind(this);
    this.offLang = null;
  }

  start() {
    this.lastTick = Date.now();
    this.afterChange({});
    this.interval = setInterval(() => this.sync(), 1000);
    document.addEventListener('visibilitychange', this.onVisibility);
    window.addEventListener('progress-changed', this.renderSession);
    this.offLang = onLangChange(this.renderSession);
    this.renderSession();
  }

  stop() {
    clearInterval(this.interval);
    clearTimeout(this.awayTimer);
    document.removeEventListener('visibilitychange', this.onVisibility);
    window.removeEventListener('progress-changed', this.renderSession);
    this.offLang?.();
  }

  counting(state, progress) {
    return (
      state.inRoom &&
      state.connected !== false &&
      state.timer.phase === 'focus' &&
      state.timer.running &&
      state.status === 'focusing' &&
      progress.session?.owner === TAB_ID &&
      !progress.pending
    );
  }

  /** Count the time since the last call, using the current room state. */
  sync() {
    const now = Date.now();
    const delta = now - this.lastTick;
    this.lastTick = now;
    const state = this.getState();
    updateProgress((progress) => {
      this.reconcile(progress, state, now);
      if (this.counting(state, progress)) addFocusTime(progress, delta, now);
      else if (progress.session?.owner === TAB_ID) progress.session.updatedAt = now;
    });
  }

  /** Call before the timer or your status changes, so time is counted under the old state. */
  beforeChange() {
    this.sync();
  }

  /**
   * Call after the timer or your status changed.
   * @returns the reward items earned if a focus block just ended, else null
   */
  afterChange({ prev, reason } = {}) {
    const now = Date.now();
    this.lastTick = now;
    const state = this.getState();
    let items = null;
    updateProgress((progress) => {
      const s = progress.session;
      const blockEnded =
        s && s.owner === TAB_ID && prev?.phase === 'focus' && prev.phaseId === s.phaseId && state.timer.phaseId !== s.phaseId;
      if (blockEnded) {
        items = finishSession(progress, { completed: reason === 'complete', now, dailyGoalMin: dailyGoalMin() });
      }
      this.reconcile(progress, state, now);
    });
    this.renderSession();
    return items;
  }

  /** Make the stored session match the block that is running now. */
  reconcile(progress, state, now) {
    const s = progress.session;
    if (s && s.owner !== TAB_ID && now - s.updatedAt < STALE_MS) {
      this.otherTab = true; // another open tab is counting
      return;
    }
    this.otherTab = false;
    const inFocus = state.inRoom && state.timer.phase === 'focus' && state.timer.phaseId;
    if (s && !(inFocus && s.roomId === state.roomId && s.phaseId === state.timer.phaseId)) {
      finishSession(progress, { completed: false, now, dailyGoalMin: dailyGoalMin() });
    }
    if (!inFocus) return;
    if (!progress.session) {
      startSession(progress, {
        roomId: state.roomId,
        phaseId: state.timer.phaseId,
        durationMs: state.timer.durationMs,
        minuteMs: this.minuteMs,
        now,
        owner: TAB_ID,
      });
    } else {
      progress.session.owner = TAB_ID;
      progress.session.durationMs = state.timer.durationMs;
    }
  }

  /** Leaving the room: whatever was counted becomes a reward to claim. */
  leave() {
    this.sync();
    this.stop();
    updateProgress((progress) => {
      if (progress.session?.owner === TAB_ID) {
        finishSession(progress, { completed: false, now: Date.now(), dailyGoalMin: dailyGoalMin() });
      }
    });
  }

  onVisibility() {
    const state = this.getState();
    if (document.hidden) {
      const focusing = state.inRoom && state.timer.phase === 'focus' && state.timer.running && state.status === 'focusing';
      if (!focusing) return;
      this.awayStart = Date.now();
      updateProgress((progress) => {
        getDay(progress, dayKey()).tabAways += 1;
      });
      if (loadProfile().prefs.tabNudge) {
        clearTimeout(this.awayTimer);
        this.awayTimer = setTimeout(() => {
          const now = this.getState();
          if (document.hidden && now.timer.phase === 'focus' && now.timer.running) {
            notify(t('notify.awayTitle'), t('notify.awayBody', { left: formatClock(now.remainingMs) }));
          }
        }, AWAY_NOTIFY_MS);
      }
      return;
    }

    clearTimeout(this.awayTimer);
    if (!this.awayStart) return;
    const away = Date.now() - this.awayStart;
    this.awayStart = 0;
    const prefs = loadProfile().prefs;
    if (prefs.tabNudge && away >= WELCOME_BACK_MS) {
      toast(t('focus.welcomeBack', { time: formatDuration(away) }), {
        timeout: 7000,
        action: {
          label: t('focus.dontRemind'),
          onClick: () => {
            saveProfile({ prefs: { ...loadProfile().prefs, tabNudge: false } });
            const box = $('#pref-tab-nudge');
            if (box) box.checked = false;
          },
        },
      });
    }
  }

  /** The "This block: 12 min · +12 ⭐" chip and the matching line in the Progress tab. */
  renderSession() {
    const chip = $('#session-chip');
    const line = $('#progress-session');
    if (!chip || !line) return;
    const state = this.getState();
    const progress = loadProgress();
    const s = progress.session;
    chip.onclick = null;
    chip.className = 'session-chip';

    let text = '';
    if (state.timer.phase !== 'focus') {
      text = progress.pending ? t('session.claim') : '';
      if (progress.pending) {
        chip.classList.add('claim');
        chip.onclick = highlightRewardCard;
      }
    } else if (this.otherTab) {
      text = t('session.otherTab');
    } else if (progress.pending) {
      text = t('session.claim');
      chip.classList.add('claim');
      chip.onclick = highlightRewardCard;
    } else {
      const minutes = s ? Math.floor(s.focusedMs / s.minuteMs) : 0;
      const earning = t('session.earning', { min: minutes, points: sessionPoints(s) });
      if (!state.timer.running) text = `${t('session.paused')} · ${earning}`;
      else if (state.status === 'brb') text = t('session.notEarningBrb');
      else if (state.status === 'break') text = t('session.notEarningBreak');
      else {
        text = earning;
        chip.classList.add('earning');
      }
    }
    chip.textContent = text;
    chip.hidden = !text;
    line.textContent = text || t('session.idle');
  }
}

/** Fill in and keep updating the Progress tab. */
export function initProgressPanel({ minuteMs, signal }) {
  const goalSelect = $('#daily-goal-select');
  const tabNudge = $('#pref-tab-nudge');
  const shareTasks = $('#pref-share-tasks');
  const notifyButton = $('#enable-notifications');

  const renderGoalOptions = () => {
    const current = loadProfile().dailyGoalMin;
    const options = DAILY_GOAL_OPTIONS.includes(current) ? DAILY_GOAL_OPTIONS : [...DAILY_GOAL_OPTIONS, current].sort((a, b) => a - b);
    goalSelect.replaceChildren(
      ...options.map((n) => el('option', { value: String(n), textContent: t('stats.minutes', { n }), selected: n === current })),
    );
  };

  const renderRules = () => {
    $('#points-rules').replaceChildren(
      el('li', { textContent: t('rules.perMinute', { n: RULES.pointsPerMinute }) }),
      el('li', { textContent: t('rules.fullBlock', { n: RULES.fullBlockBonus, pct: Math.round(RULES.fullBlockRatio * 100) }) }),
      el('li', { textContent: t('rules.dailyGoal', { n: RULES.dailyGoalBonus }) }),
      el('li', { textContent: t('rules.claim') }),
      el('li', { textContent: t('rules.status') }),
    );
  };

  const renderNotifyButton = () => {
    if (!('Notification' in window)) {
      notifyButton.disabled = true;
      notifyButton.textContent = t('prefs.notificationsUnsupported');
    } else if (Notification.permission === 'granted') {
      notifyButton.disabled = true;
      notifyButton.textContent = t('prefs.notificationsOn');
    } else if (Notification.permission === 'denied') {
      notifyButton.disabled = true;
      notifyButton.textContent = t('prefs.notificationsBlocked');
    } else {
      notifyButton.disabled = false;
      notifyButton.textContent = t('prefs.notifications');
    }
  };

  const ledgerText = (entry) =>
    (entry.items || [])
      .map((item) => (item.reason === 'focus' ? t('ledger.focus', { min: item.minutes }) : t(`ledger.${item.reason}`)))
      .join(' · ');

  const render = () => {
    const progress = loadProgress();
    const today = getDay(progress, dayKey());
    const goal = loadProfile().dailyGoalMin;
    const doneMin = Math.floor(today.focusMs / minuteMs);
    $('#stat-focus').textContent = doneMin;
    $('#stat-blocks').textContent = today.blocks;
    $('#stat-streak').textContent = streak(progress);
    $('#stat-away').textContent = today.tabAways;
    $('#daily-goal-bar').style.width = `${Math.min(100, (doneMin / goal) * 100)}%`;
    $('#daily-goal-text').textContent = doneMin >= goal ? t('stats.goalDone') : t('stats.goalText', { done: doneMin, goal });

    const entries = progress.ledger.slice(-8).reverse();
    $('#ledger-empty').hidden = entries.length > 0;
    $('#ledger').replaceChildren(
      ...entries.map((entry) =>
        el(
          'li',
          {},
          el(
            'div',
            {},
            el('span', { textContent: ledgerText(entry) }),
            el('small', {
              textContent: new Date(entry.ts).toLocaleString(locale(), { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }),
            }),
          ),
          el('span', { className: 'delta', textContent: `+${entry.delta} ⭐` }),
        ),
      ),
    );
  };

  const renderAll = () => {
    renderGoalOptions();
    renderRules();
    renderNotifyButton();
    render();
  };

  goalSelect.addEventListener(
    'change',
    () => {
      saveProfile({ dailyGoalMin: Number(goalSelect.value) });
      render();
    },
    { signal },
  );

  const prefs = loadProfile().prefs;
  tabNudge.checked = prefs.tabNudge;
  shareTasks.checked = prefs.shareTasks;
  tabNudge.addEventListener('change', () => saveProfile({ prefs: { ...loadProfile().prefs, tabNudge: tabNudge.checked } }), { signal });
  shareTasks.addEventListener('change', () => saveProfile({ prefs: { ...loadProfile().prefs, shareTasks: shareTasks.checked } }), { signal });

  notifyButton.addEventListener(
    'click',
    async () => {
      try {
        await Notification.requestPermission();
      } catch {
        // ignore
      }
      renderNotifyButton();
    },
    { signal },
  );

  window.addEventListener('progress-changed', render, { signal });
  signal.addEventListener('abort', onLangChange(renderAll));
  renderAll();
}
