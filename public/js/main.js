// Entry point: picks the page to show from the address bar.
//   /          -> home
//   /r/<code>  -> lobby, then the room
// Moving between them happens without reloading the page, so the browser
// remembers that you clicked (which it requires before playing sound).

import { showHome } from './home.js';
import { applyI18n, toggleLang } from './i18n.js';
import { renderIcons } from './icons.js';
import { showLobby } from './lobby.js';
import { isValidRoomCode } from './names.js';
import { initRewardCard } from './rewards.js';
import { StudyRoom } from './room.js';
import { AmbientSound } from './sounds.js';

const ambient = new AmbientSound();
let cleanup = null;

function navigate(path, { replace = false } = {}) {
  if (replace) history.replaceState({}, '', path);
  else if (path !== location.pathname) history.pushState({}, '', path);
  route();
}

function route() {
  cleanup?.();
  cleanup = null;

  const match = location.pathname.match(/^\/r\/([^/]+)\/?$/);
  if (!match) {
    if (location.pathname !== '/') history.replaceState({}, '', '/');
    cleanup = showHome({ navigate });
    return;
  }

  const roomId = decodeURIComponent(match[1]).toLowerCase();
  if (!isValidRoomCode(roomId)) {
    navigate('/', { replace: true });
    return;
  }

  cleanup = showLobby({
    roomId,
    onJoin: async ({ name, media }) => {
      const room = new StudyRoom({ roomId, name, media, ambient, onExit: () => navigate('/') });
      await room.join(); // throws if the room is full or unreachable
      cleanup = () => room.leave();
    },
  });
}

renderIcons();
applyI18n();
initRewardCard();

for (const button of document.querySelectorAll('[data-lang-toggle]')) {
  button.addEventListener('click', toggleLang);
}

// Internal links switch pages without a reload.
document.addEventListener('click', (event) => {
  const link = event.target.closest('a[data-nav], a.brand');
  if (!link || link.origin !== location.origin) return;
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
  event.preventDefault();
  navigate(link.pathname);
});

window.addEventListener('popstate', route);
route();
