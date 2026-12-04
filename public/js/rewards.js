// The "claim your points" card and the point/streak numbers shown around the
// app. Used on every page, so a reward left over from last time can be
// claimed from the home page too.

import { t, onLangChange } from './i18n.js';
import { claimPending, pendingTotal, streak } from './points.js';
import { chime } from './sounds.js';
import { loadProgress, updateProgress } from './store.js';
import { $, $$, bump, el, toast } from './ui.js';

export function rewardLabel(item) {
  switch (item.reason) {
    case 'focus':
      return t('reward.focus', { min: item.minutes });
    case 'fullBlock':
      return t('reward.fullBlock');
    case 'dailyGoal':
      return t('reward.dailyGoal', { min: item.goalMin });
    default:
      return item.reason;
  }
}

let started = false;

export function initRewardCard() {
  if (started) return;
  started = true;

  const card = $('#reward-card');
  const list = $('#reward-items');
  const button = $('#reward-claim');
  let shownKey = '';

  const render = () => {
    const progress = loadProgress();

    for (const node of $$('#points-balance, #progress-balance, #home-balance')) {
      node.textContent = progress.balance.toLocaleString();
    }
    const days = streak(progress);
    for (const node of $$('#streak-count, #home-streak')) node.textContent = days;
    const homeProgress = $('#home-progress');
    if (homeProgress) homeProgress.hidden = progress.balance === 0 && days === 0;

    const pending = progress.pending;
    if (!pending) {
      card.hidden = true;
      shownKey = '';
      return;
    }
    const key = JSON.stringify(pending.items);
    if (key !== shownKey) {
      list.replaceChildren(
        ...pending.items.map((item) =>
          el('li', {}, el('span', { textContent: rewardLabel(item) }), el('b', { textContent: `+${item.points} ⭐` })),
        ),
      );
      shownKey = key;
    }
    button.textContent = t('reward.claim', { points: pendingTotal(progress) });
    card.hidden = false;
  };

  button.addEventListener('click', () => {
    const added = updateProgress((progress) => claimPending(progress));
    if (added > 0) {
      chime('reward');
      toast(t('reward.claimed', { points: added }));
      bump($('#points-chip'));
    }
  });

  window.addEventListener('progress-changed', render);
  onLangChange(() => {
    shownKey = '';
    render();
  });
  render();
}

/** Draw attention to the reward card (used when someone clicks "claim" elsewhere). */
export function highlightRewardCard() {
  const card = $('#reward-card');
  if (card.hidden) return;
  bump(card);
  $('#reward-claim').focus();
}
