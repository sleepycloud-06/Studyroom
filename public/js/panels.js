// The task list and the background-sound picker in the Focus tab.

import { onLangChange, t } from './i18n.js';
import { icon } from './icons.js';
import { SOUND_TYPES } from './sounds.js';
import { loadProfile, loadTasks, saveProfile, saveTasks } from './store.js';
import { $, el } from './ui.js';

const MAX_TASKS = 50;

const newId = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);

/**
 * @param {object} options
 * @param {(task: object) => void} options.onComplete called when a task is checked off
 * @param {() => void} [options.onChange] called after any change
 * @param {AbortSignal} options.signal removes the listeners when aborted
 */
export function initTasks({ onComplete, onChange, signal }) {
  let tasks = loadTasks();
  const list = $('#task-list');
  const empty = $('#task-empty');
  const clearButton = $('#task-clear');
  const form = $('#task-form');
  const input = $('#task-input');

  const render = () => {
    list.replaceChildren(
      ...tasks.map((task) => {
        const box = el('input', { type: 'checkbox', checked: task.done, 'aria-label': task.text });
        box.addEventListener('change', () => setDone(task.id, box.checked));
        const remove = el('button', {
          type: 'button',
          className: 'icon-btn task-delete',
          title: t('tasks.delete'),
          'aria-label': t('tasks.delete'),
          innerHTML: icon('x'),
        });
        remove.addEventListener('click', () => {
          tasks = tasks.filter((x) => x.id !== task.id);
          commit();
        });
        return el('li', { className: task.done ? 'done' : '' }, box, el('span', { className: 'task-text', textContent: task.text }), remove);
      }),
    );
    empty.hidden = tasks.length > 0;
    clearButton.hidden = !tasks.some((task) => task.done);
  };

  const commit = () => {
    saveTasks(tasks);
    render();
    onChange?.();
  };

  const setDone = (id, done) => {
    const task = tasks.find((x) => x.id === id);
    if (!task || task.done === done) return;
    task.done = done;
    task.doneAt = done ? Date.now() : null;
    commit();
    if (done) onComplete(task);
  };

  form.addEventListener(
    'submit',
    (event) => {
      event.preventDefault();
      const text = input.value.trim().slice(0, 120);
      if (!text || tasks.length >= MAX_TASKS) return;
      tasks.push({ id: newId(), text, done: false, createdAt: Date.now() });
      input.value = '';
      commit();
    },
    { signal },
  );

  clearButton.addEventListener(
    'click',
    () => {
      tasks = tasks.filter((task) => !task.done);
      commit();
    },
    { signal },
  );

  signal.addEventListener('abort', onLangChange(render));
  render();

  return {
    nextTask: () => tasks.find((task) => !task.done)?.text ?? '',
  };
}

/**
 * @param {import('./sounds.js').AmbientSound} ambient
 * @param {AbortSignal} signal
 */
export function initSoundPanel(ambient, signal) {
  const chips = $('#sound-chips');
  const volume = $('#sound-volume');
  const saved = loadProfile().sound;

  const saveSound = (patch) => saveProfile({ sound: { ...loadProfile().sound, ...patch } });

  const render = () => {
    chips.replaceChildren(
      ...SOUND_TYPES.map((type) => {
        const button = el('button', {
          type: 'button',
          role: 'radio',
          textContent: t(`sound.${type}`),
          'aria-checked': String(ambient.type === type),
        });
        button.dataset.sound = type;
        button.addEventListener('click', () => {
          ambient.play(type);
          saveSound({ type });
          render();
        });
        return button;
      }),
    );
  };

  volume.value = String(saved.volume);
  ambient.setVolume(saved.volume);
  volume.addEventListener(
    'input',
    () => {
      ambient.setVolume(Number(volume.value));
      saveSound({ volume: Number(volume.value) });
    },
    { signal },
  );

  // Pick up where you left off (joining the room was a click, so the browser allows sound).
  if (saved.type !== 'off' && ambient.type === 'off') ambient.play(saved.type);

  signal.addEventListener('abort', onLangChange(render));
  render();
}
