// The "get ready" screen: check your camera and mic, pick devices and
// your name, then join.

import { onLangChange, t } from './i18n.js';
import { icon } from './icons.js';
import { LocalMedia } from './media.js';
import { mediaMessage } from './room.js';
import { chime } from './sounds.js';
import { loadProfile, saveProfile } from './store.js';
import { $, el, setAvatar, showView } from './ui.js';

// Which problem to explain first when both camera and mic have one.
const ERROR_PRIORITY = ['insecure', 'denied', 'inuse', 'unknown', 'notfound'];

/**
 * @param {object} options
 * @param {string} options.roomId
 * @param {(info: { roomId, name, media }) => Promise<void>} options.onJoin throws if joining fails
 * @returns {() => void} cleanup
 */
export function showLobby({ roomId, onJoin }) {
  showView('lobby');
  const ac = new AbortController();
  const { signal } = ac;
  const on = (target, type, handler) => target?.addEventListener(type, handler, { signal });

  const profile = loadProfile();
  const media = new LocalMedia({ devices: profile.devices });
  let handedOff = false;
  let stopped = false;

  const video = $('#lobby-video');
  const off = $('#lobby-off');
  const micButton = $('#lobby-mic');
  const camButton = $('#lobby-cam');
  const level = $('#lobby-level');
  const mediaError = $('#lobby-media-error');
  const joinError = $('#lobby-error');
  const joinButton = $('#lobby-join');
  const nameInput = $('#lobby-name');
  const camSelect = $('#lobby-camera-select');
  const micSelect = $('#lobby-mic-select');
  const micHint = $('#lobby-mic-hint');
  let heard = false; // has the mic picked up a voice yet?

  $('#lobby-room').textContent = roomId;
  document.title = `Studyroom · ${roomId}`;
  nameInput.value = profile.name;
  joinError.hidden = true;
  joinButton.disabled = false;
  joinButton.textContent = t('lobby.join');

  const setButton = (button, isOn, onIcon, offIcon, onKey, offKey) => {
    button.innerHTML = icon(isOn ? onIcon : offIcon);
    button.classList.toggle('off', !isOn);
    button.title = t(isOn ? onKey : offKey);
    button.setAttribute('aria-label', button.title);
  };

  const render = () => {
    const track = media.videoTrack;
    if (track) {
      if (video.srcObject?.getVideoTracks()[0] !== track) video.srcObject = new MediaStream([track]);
      video.play().catch(() => {});
    } else {
      video.srcObject = null;
    }
    off.hidden = Boolean(track);
    setAvatar($('#lobby-avatar'), nameInput.value.trim() || '?');
    setButton(micButton, media.micOn, 'mic', 'micOff', 'controls.micOn', 'controls.micOff');
    setButton(camButton, media.camOn, 'cam', 'camOff', 'controls.camOn', 'controls.camOff');
    renderMicHint();

    const reasons = [media.errors.audio, media.errors.video].filter(Boolean);
    const worst = ERROR_PRIORITY.find((reason) => reasons.includes(reason));
    // A missing camera alone isn't worth a warning; the camera menu already says so.
    const show = worst && (worst !== 'notfound' || (!media.audioTrack && !media.videoTrack));
    mediaError.hidden = !show;
    if (show) mediaError.textContent = mediaMessage(worst);
  };

  function renderMicHint() {
    micHint.textContent = t(media.micOn ? 'lobby.mic.on' : heard ? 'lobby.mic.heard' : 'lobby.mic.muted');
  }

  const fillSelect = (select, devices, current, emptyKey) => {
    if (devices.length === 0) {
      select.replaceChildren(el('option', { value: '', textContent: t(emptyKey) }));
      select.disabled = true;
      return;
    }
    select.disabled = false;
    select.replaceChildren(
      ...devices.map((device, i) =>
        el('option', {
          value: device.deviceId,
          textContent: device.label || t('lobby.device', { n: i + 1 }),
          selected: device.deviceId === current,
        }),
      ),
    );
  };

  const fillDevices = async () => {
    const devices = await media.listDevices();
    if (stopped) return;
    fillSelect(camSelect, devices.videoinput, media.deviceIds.videoinput, 'lobby.noCamera');
    fillSelect(micSelect, devices.audioinput, media.deviceIds.audioinput, 'lobby.noMicrophone');
  };

  const saveDevices = () => saveProfile({ devices: { ...media.deviceIds } });

  const offMedia = media.onChange((event) => {
    if (handedOff || stopped) return;
    if (event.type === 'level') {
      // The meter works while muted, so you can test the mic before talking to anyone.
      level.style.width = `${Math.min(100, event.raw * 600)}%`;
      if (!heard && event.raw > 0.03) {
        heard = true;
        renderMicHint();
      }
    } else if (event.type !== 'speaking' && event.type !== 'muted-speech') {
      render();
    }
  });

  on(micButton, 'click', () => media.setMic(!media.micOn));
  on(camButton, 'click', async () => {
    await media.setCam(!media.camOn);
    saveProfile({ join: { camOn: media.camOn } });
  });
  on(camSelect, 'change', async () => {
    await media.useDevice('videoinput', camSelect.value);
    saveDevices();
  });
  on(micSelect, 'change', async () => {
    await media.useDevice('audioinput', micSelect.value);
    saveDevices();
  });
  on(navigator.mediaDevices, 'devicechange', fillDevices);
  on($('#lobby-speaker'), 'click', () => chime('reward'));
  on(nameInput, 'input', render);

  const join = async () => {
    if (joinButton.disabled) return;
    const typed = nameInput.value.trim().slice(0, 32);
    if (typed) saveProfile({ name: typed });
    joinButton.disabled = true;
    joinButton.textContent = t('lobby.joining');
    joinError.hidden = true;
    handedOff = true;
    try {
      await onJoin({ roomId, name: typed || t('common.guest'), media });
      ac.abort();
      offMedia();
    } catch (error) {
      handedOff = false;
      joinButton.disabled = false;
      joinButton.textContent = t('lobby.join');
      joinError.textContent = error.code === 'room-full' ? t('lobby.roomFull', { max: 8 }) : t('lobby.joinFailed');
      joinError.hidden = false;
      render();
    }
  };
  on(joinButton, 'click', join);
  on(nameInput, 'keydown', (event) => {
    if (event.key === 'Enter') join();
  });

  signal.addEventListener(
    'abort',
    onLangChange(() => {
      render();
      fillDevices();
      if (!joinButton.disabled) joinButton.textContent = t('lobby.join');
    }),
  );

  render();
  media.start({ wantVideo: profile.join.camOn }).then(() => {
    if (stopped || handedOff) return;
    render();
    fillDevices();
  });

  return () => {
    stopped = true;
    ac.abort();
    offMedia();
    if (!handedOff) media.stop();
    video.srcObject = null;
  };
}
