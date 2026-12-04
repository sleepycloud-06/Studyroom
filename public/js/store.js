// Everything this app remembers lives in the browser's localStorage:
// your name and preferences, your tasks, and your points and stats.

import { normalizeProgress, pruneDays } from './points.js';

const PREFIX = 'studyroom.v1.';

/**
 * Identifies this browser tab, so two open tabs don't both count focus time.
 * Kept in sessionStorage so it survives a page reload in the same tab.
 */
export const TAB_ID = (() => {
  try {
    let id = sessionStorage.getItem(PREFIX + 'tab');
    if (!id) {
      id = Math.random().toString(36).slice(2, 10);
      sessionStorage.setItem(PREFIX + 'tab', id);
    }
    return id;
  } catch {
    return Math.random().toString(36).slice(2, 10);
  }
})();

function read(key, fallback) {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function write(key, value) {
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify(value));
  } catch {
    // Storage full or disabled (private mode); the app still works without saving.
  }
}

const DEFAULT_PROFILE = {
  name: '',
  lang: null,
  dailyGoalMin: 60,
  sound: { type: 'off', volume: 40 },
  prefs: { tabNudge: true, shareTasks: true },
  devices: { audioinput: '', videoinput: '' },
  join: { camOn: true },
};

export function loadProfile() {
  const saved = read('profile', {});
  return {
    ...DEFAULT_PROFILE,
    ...saved,
    sound: { ...DEFAULT_PROFILE.sound, ...saved.sound },
    prefs: { ...DEFAULT_PROFILE.prefs, ...saved.prefs },
    devices: { ...DEFAULT_PROFILE.devices, ...saved.devices },
    join: { ...DEFAULT_PROFILE.join, ...saved.join },
  };
}

/** Shallow-merge `patch` into the saved profile and return the result. */
export function saveProfile(patch) {
  const next = { ...loadProfile(), ...patch };
  write('profile', next);
  return next;
}

export function loadProgress() {
  return normalizeProgress(read('progress', null));
}

export function saveProgress(progress) {
  pruneDays(progress);
  write('progress', progress);
  window.dispatchEvent(new CustomEvent('progress-changed'));
}

/** Load progress, let `fn` change it, save it, and return whatever `fn` returned. */
export function updateProgress(fn) {
  const progress = loadProgress();
  const result = fn(progress);
  saveProgress(progress);
  return result;
}

export function loadTasks() {
  const tasks = read('tasks', []);
  return Array.isArray(tasks) ? tasks.filter((t) => t && typeof t.text === 'string') : [];
}

export function saveTasks(tasks) {
  write('tasks', tasks);
}

// Other tabs changing progress should refresh this tab's numbers too.
window.addEventListener('storage', (event) => {
  if (event.key === PREFIX + 'progress') window.dispatchEvent(new CustomEvent('progress-changed'));
});
