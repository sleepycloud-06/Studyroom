// Small DOM helpers shared by every view.

export const $ = (selector, root = document) => root.querySelector(selector);
export const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

/** Show one of the top-level views: 'home', 'lobby' or 'room'. */
export function showView(name) {
  for (const view of $$('.view')) view.hidden = view.id !== `view-${name}`;
  window.scrollTo(0, 0);
}

/** Create an element: el('li', { className: 'x', textContent: 'hi' }, child...) */
export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === 'dataset') Object.assign(node.dataset, value);
    else if (key in node) node[key] = value;
    else node.setAttribute(key, value);
  }
  for (const child of children) {
    if (child !== null && child !== undefined && child !== false) node.append(child);
  }
  return node;
}

/** 1500000 -> "25:00", 3725000 -> "1:02:05" */
export function formatClock(ms) {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(s).padStart(2, '0');
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

export function initials(name) {
  const parts = String(name || '?').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  const chars = parts.length === 1 ? Array.from(parts[0]).slice(0, 2) : [Array.from(parts[0])[0], Array.from(parts[1])[0]];
  return chars.join('').toUpperCase();
}

const AVATAR_COLORS = ['#5b7f95', '#7a6aa8', '#b0645a', '#4f8a6e', '#b8873a', '#5f7bb5', '#a35f86', '#3f8a8a'];

export function avatarColor(name) {
  let hash = 0;
  for (const ch of String(name || '')) hash = (hash * 31 + ch.codePointAt(0)) >>> 0;
  return AVATAR_COLORS[hash % AVATAR_COLORS.length];
}

export function setAvatar(node, name) {
  node.textContent = initials(name);
  node.style.setProperty('--avatar', avatarColor(name));
}

/**
 * Show a short message at the top of the screen.
 * @param {string} text
 * @param {object} [options] { timeout, action: { label, onClick } }
 */
export function toast(text, { timeout = 4000, action } = {}) {
  const container = $('#toasts');
  if (!container) return;
  const node = el('div', { className: 'toast', role: 'status' }, text);
  if (action) {
    node.append(
      el('button', {
        type: 'button',
        textContent: action.label,
        onclick: () => {
          action.onClick();
          dismiss();
        },
      }),
    );
  }
  container.append(node);
  while (container.children.length > 4) container.firstElementChild.remove();
  let gone = false;
  function dismiss() {
    if (gone) return;
    gone = true;
    node.classList.add('leaving');
    setTimeout(() => node.remove(), 220);
  }
  setTimeout(dismiss, timeout);
}

/** A little burst of emoji over an element. */
export function confetti(target, emojis = ['🎉', '⭐', '✨', '🌟']) {
  if (!target || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  for (let i = 0; i < 12; i += 1) {
    const piece = el('span', { className: 'confetti-piece', textContent: emojis[i % emojis.length] });
    const angle = (Math.PI * 2 * i) / 12 + Math.random() * 0.4;
    const distance = 50 + Math.random() * 60;
    piece.style.setProperty('--dx', `${Math.cos(angle) * distance}px`);
    piece.style.setProperty('--dy', `${Math.sin(angle) * distance - 30}px`);
    piece.style.setProperty('--rot', `${Math.round(Math.random() * 360 - 180)}deg`);
    target.append(piece);
    setTimeout(() => piece.remove(), 1300);
  }
}

/** Replay a CSS animation class on an element. */
export function bump(node) {
  if (!node) return;
  node.classList.remove('bump');
  void node.offsetWidth;
  node.classList.add('bump');
}

export function notify(title, body) {
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  try {
    const n = new Notification(title, { body, tag: 'studyroom', icon: '/favicon.svg' });
    n.onclick = () => {
      window.focus();
      n.close();
    };
  } catch {
    // Some browsers only allow notifications from a service worker.
  }
}
