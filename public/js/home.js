// The start page: create a room or join one by code or invite link.

import { finalizeStaleSession } from './focus.js';
import { t } from './i18n.js';
import { parseRoomInput, randomRoomCode } from './names.js';
import { loadProfile, saveProfile } from './store.js';
import { $, showView } from './ui.js';

/**
 * @param {object} options
 * @param {(path: string) => void} options.navigate
 * @returns {() => void} cleanup
 */
export function showHome({ navigate }) {
  showView('home');
  document.title = 'Studyroom';
  const ac = new AbortController();
  const { signal } = ac;

  const nameInput = $('#home-name');
  const codeInput = $('#home-code');
  const error = $('#home-error');
  nameInput.value = loadProfile().name;
  error.hidden = true;

  const saveName = () => {
    const name = nameInput.value.trim().slice(0, 32);
    if (name) saveProfile({ name });
  };

  const showError = (text) => {
    error.textContent = text;
    error.hidden = false;
    codeInput.focus();
  };

  const join = () => {
    const raw = codeInput.value;
    if (!raw.trim()) return showError(t('home.needCode'));
    const code = parseRoomInput(raw);
    if (!code) return showError(t('home.badCode'));
    saveName();
    navigate(`/r/${code}`);
  };

  $('#home-form').addEventListener(
    'submit',
    (event) => {
      event.preventDefault();
      saveName();
      navigate(`/r/${randomRoomCode()}`);
    },
    { signal },
  );
  $('#home-join').addEventListener('click', join, { signal });
  codeInput.addEventListener(
    'keydown',
    (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        join();
      }
    },
    { signal },
  );

  // Points from a room you closed without pressing "Leave" can be claimed here.
  finalizeStaleSession();

  return () => ac.abort();
}
