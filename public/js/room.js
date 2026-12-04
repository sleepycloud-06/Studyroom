// The study room itself: connects to the server, shows everyone's video,
// and wires up the timer, controls, chat and focus tools.

import { resumeAudio } from './audio.js';
import { FocusTracker, initProgressPanel } from './focus.js';
import { locale, onLangChange, t, tList, tn } from './i18n.js';
import { icon } from './icons.js';
import { closeNetCheck, openNetCheck } from './netcheck.js';
import { initSoundPanel, initTasks } from './panels.js';
import { pendingTotal } from './points.js';
import { Mesh } from './rtc.js';
import { chime } from './sounds.js';
import { loadProfile, loadProgress, saveProfile } from './store.js';
import { $, $$, bump, confetti, el, formatClock, notify, setAvatar, showView, toast } from './ui.js';
import { VoiceMeter } from './voice.js';

const STATUS_EMOJI = { focusing: '🎯', break: '☕', brb: '🚶' };
/** After this long without a video connection, offer the connection check. */
const CONNECT_HELP_MS = 15_000;
const isBreak = (phase) => phase === 'shortBreak' || phase === 'longBreak';

const DEFAULT_TIMER = {
  phase: 'idle',
  phaseId: null,
  running: false,
  durationMs: 0,
  remainingMs: 0,
  completedFocus: 0,
  settings: { focusMin: 25, shortBreakMin: 5, longBreakMin: 15, longBreakEvery: 4, autoMute: true, autoStartNext: true },
};

/** Message for a camera/mic error code from media.js. */
export function mediaMessage(reason) {
  return reason ? t(`media.${reason}`) : '';
}

export class StudyRoom {
  /**
   * @param {object} options
   * @param {string} options.roomId
   * @param {string} options.name
   * @param {import('./media.js').LocalMedia} options.media
   * @param {import('./sounds.js').AmbientSound} options.ambient
   * @param {() => void} options.onExit called when the person asks to leave
   */
  constructor({ roomId, name, media, ambient, onExit }) {
    this.roomId = roomId;
    this.name = name;
    this.media = media;
    this.ambient = ambient;
    this.onExit = onExit;

    this.socket = null;
    this.mesh = null;
    this.focus = null;
    this.tasks = null;
    this.config = null;
    this.minuteMs = 60_000;
    this.selfId = null;
    this.participants = new Map();
    this.tiles = new Map();
    this.streams = new Map();
    this.peerStates = new Map();
    this.peerSince = new Map(); // when we started (re)trying to connect to someone
    this.connectHelpOffered = false;
    this.lastMutedHint = 0;
    this.mutedHintPhase = null;
    this.iceTimer = null;
    this.levelTimer = null;

    this.timer = DEFAULT_TIMER;
    this.timerEndsAt = 0;
    this.status = 'focusing';
    this.camBeforeBrb = false;
    this.goal = loadProfile().goal || '';
    this.joined = false;
    this.left = false;
    this.unread = 0;
    this.activeTab = 'focus';
    this.focusMode = false;
    this.tipIndex = null;
    this.hasPending = false;
  }

  // ------------------------------------------------------------ joining

  async join() {
    this.socket = window.io({ reconnectionDelayMax: 5000 });
    this.bindSocket();

    let ack;
    try {
      ack = await this.requestJoin();
    } catch (error) {
      this.socket.disconnect();
      throw error;
    }
    if (!ack?.ok) {
      this.socket.disconnect();
      const error = new Error(ack?.error || 'join-failed');
      error.code = ack?.error;
      error.max = ack?.max;
      throw error;
    }

    this.config = ack.config;
    this.minuteMs = ack.config.minuteMs;
    this.mesh = new Mesh({
      iceServers: ack.config.iceServers,
      iceTransportPolicy: ack.config.iceTransportPolicy,
      sendSignal: (to, data) => this.socket.emit('signal', { to, data }),
      getTrack: (kind) => (kind === 'audio' ? this.media.audioTrack : this.media.videoTrack),
      onStream: (id, stream) => {
        this.streams.set(id, stream);
        const p = this.participants.get(id);
        if (p) this.renderTile(p);
      },
      onState: (id, state) => this.onPeerState(id, state),
    });

    this.ac = new AbortController();
    this.bindUI();
    showView('room');
    this.applyJoin(ack);
    this.joined = true;

    this.focus = new FocusTracker({ getState: () => this.focusState(), minuteMs: this.minuteMs });
    this.focus.start();
    this.clock = setInterval(() => this.renderClock(), 250);
    this.levelTimer = setInterval(() => this.updateLevels(), 100);
  }

  requestJoin() {
    const payload = {
      room: this.roomId,
      name: this.name,
      goal: this.goal,
      status: this.status,
      micOn: this.media.micOn,
      camOn: this.media.camOn,
    };
    return new Promise((resolve, reject) => {
      this.socket.timeout(12_000).emit('join', payload, (error, ack) => {
        if (error) reject(new Error('timeout'));
        else resolve(ack);
      });
    });
  }

  async rejoin() {
    try {
      const ack = await this.requestJoin();
      if (!ack?.ok) {
        toast(ack?.error === 'room-full' ? t('lobby.roomFull', { max: this.config.maxParticipants }) : t('lobby.joinFailed'));
        this.onExit();
        return;
      }
      this.hideBanner();
      this.focus?.beforeChange();
      this.applyJoin(ack);
      this.focus?.afterChange({});
    } catch {
      // Socket.IO keeps retrying; the next "connect" event tries again.
    }
  }

  /** Reset the room from the server's snapshot (first join and after reconnecting). */
  applyJoin(ack) {
    this.selfId = ack.selfId;
    this.config = ack.config;
    this.mesh.closeAll();
    this.mesh.iceTransportPolicy = ack.config.iceTransportPolicy ?? 'all';
    this.mesh.setIceServers(ack.config.iceServers);
    this.scheduleIceRefresh(ack.config.iceRefreshMs);
    for (const id of [...this.tiles.keys()]) this.removeTile(id);
    this.participants.clear();
    this.streams.clear();
    this.peerStates.clear();
    this.peerSince.clear();

    for (const p of ack.participants) this.participants.set(p.id, { ...p });
    for (const p of this.participants.values()) this.renderTile(p);
    // We are the newcomer, so we send the offers.
    for (const p of this.participants.values()) {
      if (p.id !== this.selfId) this.mesh.connect(p.id, { initiator: true });
    }

    this.setTimer(ack.timer);
    if (this.status !== 'brb') this.setStatus(isBreak(ack.timer.phase) ? 'break' : 'focusing');
    if (isBreak(ack.timer.phase)) this.showBreakTip();
    else this.hideBreakTip();

    $('#chat-list').replaceChildren();
    for (const message of ack.chat) this.addChatMessage(message, { live: false });
    this.renderChatEmpty();

    $('#room-code').textContent = this.roomId;
    this.updatePeopleCount();
    this.renderControls();
    this.renderFocusView();
    this.layout();
  }

  bindSocket() {
    const s = this.socket;
    s.on('connect', () => {
      if (this.joined && !this.left) this.rejoin();
    });
    s.on('disconnect', () => {
      if (this.left || !this.joined) return;
      this.showBanner(t('room.reconnecting'));
      this.dropPeers();
    });
    s.on('participant-joined', (p) => this.onParticipantJoined(p));
    s.on('participant-left', ({ id }) => this.onParticipantLeft(id));
    s.on('participant-updated', ({ id, patch }) => this.onParticipantUpdated(id, patch));
    s.on('signal', ({ from, data }) => this.mesh?.handleSignal(from, data));
    s.on('timer', (payload) => this.onTimer(payload));
    s.on('chat', (message) => this.addChatMessage(message, { live: true }));
    s.on('celebrate', (payload) => this.onCelebrate(payload));
    s.on('notice', ({ key }) => {
      if (key === 'chatTooFast') toast(t('chat.tooFast'));
    });
  }

  focusState() {
    return {
      inRoom: this.joined && !this.left,
      connected: Boolean(this.socket?.connected),
      roomId: this.roomId,
      timer: this.timer,
      status: this.status,
      remainingMs: this.remainingMs(),
    };
  }

  // ------------------------------------------------------------ people

  self() {
    return this.participants.get(this.selfId);
  }

  updateSelf(patch) {
    const me = this.self();
    if (!me) return;
    const changed = {};
    for (const [key, value] of Object.entries(patch)) {
      if (me[key] !== value) {
        me[key] = value;
        changed[key] = value;
      }
    }
    if (Object.keys(changed).length === 0) return;
    this.socket.emit('update', changed);
    this.renderTile(me);
    if ('goal' in changed) this.renderFocusView();
  }

  onParticipantJoined(p) {
    this.participants.set(p.id, { ...p });
    this.renderTile(p);
    this.mesh?.connect(p.id, { initiator: false }); // they will send us an offer
    this.addSystemChat(t('room.joined', { name: p.name }));
    this.updatePeopleCount();
    this.layout();
  }

  onParticipantLeft(id) {
    const p = this.participants.get(id);
    if (!p) return;
    this.participants.delete(id);
    this.mesh?.remove(id);
    this.streams.delete(id);
    this.peerStates.delete(id);
    this.peerSince.delete(id);
    this.removeTile(id);
    this.addSystemChat(t('room.left', { name: p.name }));
    this.updatePeopleCount();
    this.layout();
  }

  onParticipantUpdated(id, patch) {
    const p = this.participants.get(id);
    if (!p) return;
    Object.assign(p, patch);
    this.renderTile(p);
  }

  dropPeers() {
    this.mesh?.closeAll();
    for (const id of [...this.participants.keys()]) {
      if (id === this.selfId) continue;
      this.participants.delete(id);
      this.removeTile(id);
    }
    this.streams.clear();
    this.peerStates.clear();
    this.peerSince.clear();
    this.updatePeopleCount();
    this.layout();
  }

  /** A video connection changed state: 'connecting', 'connected', 'failed', ... */
  onPeerState(id, state) {
    if (this.left) return;
    this.peerStates.set(id, state);
    if (state === 'connected') {
      this.peerSince.delete(id);
    } else if (!this.peerSince.has(id)) {
      this.peerSince.set(id, performance.now());
      // Check back later: still not connected means it probably never will.
      setTimeout(() => this.checkSlowPeer(id), CONNECT_HELP_MS + 50);
    }
    if (state === 'failed') this.offerConnectHelp(id);
    const p = this.participants.get(id);
    if (p) this.renderTile(p);
  }

  isSlow(id) {
    const state = this.peerStates.get(id);
    if (state === 'connected') return false;
    if (state === 'failed') return true;
    const since = this.peerSince.get(id);
    return since !== undefined && performance.now() - since >= CONNECT_HELP_MS;
  }

  checkSlowPeer(id) {
    const p = this.participants.get(id);
    if (this.left || !p || !this.isSlow(id)) return;
    this.renderTile(p);
    this.offerConnectHelp(id);
  }

  /** Once per visit, explain why someone's video doesn't come through. */
  offerConnectHelp(id) {
    if (this.connectHelpOffered || this.left) return;
    const p = this.participants.get(id);
    if (!p) return;
    this.connectHelpOffered = true;
    toast(t('room.connectToast', { name: p.name }), {
      timeout: 15_000,
      action: { label: t('room.check'), onClick: () => this.openNetCheck() },
    });
  }

  openNetCheck() {
    openNetCheck({
      getIceServers: () => this.config?.iceServers ?? [],
      isServerConnected: () => Boolean(this.socket?.connected),
      getPeers: () =>
        [...this.participants.values()]
          .filter((p) => p.id !== this.selfId)
          .map((p) => ({ id: p.id, name: p.name, state: this.peerStates.get(p.id) ?? 'new', slow: this.isSlow(p.id) })),
      routeInfo: async (id) => this.mesh?.routeInfo(id) ?? null,
    });
  }

  /** TURN logins expire after a few hours; get new ones before that. */
  scheduleIceRefresh(ms) {
    clearTimeout(this.iceTimer);
    this.iceTimer = ms && !this.left ? setTimeout(() => this.refreshIce(), ms) : null;
  }

  refreshIce() {
    if (this.left) return;
    if (!this.socket?.connected) {
      this.scheduleIceRefresh(60_000);
      return;
    }
    this.socket.timeout(10_000).emit('ice-servers', {}, (error, res) => {
      if (error || !res?.ok) {
        this.scheduleIceRefresh(60_000);
        return;
      }
      this.config = { ...this.config, iceServers: res.iceServers };
      this.mesh?.setIceServers(res.iceServers);
      this.scheduleIceRefresh(res.iceRefreshMs);
    });
  }

  updatePeopleCount() {
    $('#people-count').textContent = tn('room.people', this.participants.size);
  }

  // ------------------------------------------------------------ video tiles

  tileFor(p) {
    let tile = this.tiles.get(p.id);
    if (tile) return tile;
    const node = $('#tile-template').content.firstElementChild.cloneNode(true);
    node.dataset.id = p.id;
    tile = {
      node,
      video: $('video', node),
      audio: $('audio', node),
      avatar: $('.avatar', node),
      status: $('.tile-status', node),
      name: $('.tile-name', node),
      mic: $('.tile-mic', node),
      goal: $('.tile-goal', node),
      notice: $('.tile-notice', node),
      brbText: $('.tile-brb-text', node),
      noticeMode: null,
      meter: new VoiceMeter(),
      speaking: false,
      level: 0,
    };
    const isSelf = p.id === this.selfId;
    if (isSelf) {
      node.classList.add('self');
      tile.video.muted = true; // never play your own voice back
      $('#grid').prepend(node);
    } else {
      $('#grid').append(node);
    }
    this.tiles.set(p.id, tile);
    if (isSelf) this.refreshSelfVideo();
    return tile;
  }

  removeTile(id) {
    const tile = this.tiles.get(id);
    if (!tile) return;
    tile.video.srcObject = null;
    tile.audio.srcObject = null;
    tile.node.remove();
    this.tiles.delete(id);
  }

  refreshSelfVideo() {
    const tile = this.tiles.get(this.selfId);
    if (!tile) return;
    const track = this.media.videoTrack;
    tile.video.srcObject = track ? new MediaStream([track]) : null;
    if (track) tile.video.play().catch(() => {});
  }

  renderTile(p) {
    const tile = this.tileFor(p);
    const isSelf = p.id === this.selfId;
    tile.node.classList.toggle('cam-off', !p.camOn);
    tile.node.classList.toggle('brb', p.status === 'brb');
    tile.status.textContent = `${STATUS_EMOJI[p.status] ?? ''} ${t(`status.${p.status}`)}`;
    tile.name.textContent = isSelf ? t('room.you', { name: p.name }) : p.name;
    tile.mic.className = `tile-mic${p.micOn ? '' : ' off'}`;
    tile.mic.innerHTML = icon(p.micOn ? 'mic' : 'micOff');
    tile.goal.textContent = p.goal ? `📌 ${p.goal}` : '';
    tile.goal.title = p.goal || '';
    tile.brbText.textContent = t('room.brb');
    setAvatar(tile.avatar, p.name);

    if (!isSelf) {
      this.renderNotice(tile, p.id);
      // Video and sound play in separate elements: a muted video may always
      // start on its own, so a browser that blocks sound can't also hide the video.
      const stream = this.streams.get(p.id);
      this.attach(tile.video, stream?.getVideoTracks()[0] ?? null);
      this.attach(tile.audio, stream?.getAudioTracks()[0] ?? null);
    }
  }

  renderNotice(tile, id) {
    const state = this.peerStates.get(id);
    const mode = state === 'connected' ? 'none' : this.isSlow(id) ? 'help' : 'connecting';
    if (tile.noticeMode !== mode) {
      tile.noticeMode = mode;
      tile.notice.replaceChildren();
      if (mode === 'help') {
        tile.notice.append(el('button', { type: 'button', className: 'tile-help', onclick: () => this.openNetCheck() }));
      }
    }
    if (mode === 'help') tile.notice.firstChild.textContent = t('room.connectHelp');
    else if (mode === 'connecting') tile.notice.textContent = t('room.connecting');
  }

  /** Show one remote track in a media element (or nothing). */
  attach(element, track) {
    const current = element.srcObject?.getTracks()[0] ?? null;
    if (current === track) return;
    element.srcObject = track ? new MediaStream([track]) : null;
    if (track) element.play().catch((error) => this.onPlayBlocked(error));
  }

  onPlayBlocked(error) {
    if (error?.name === 'NotAllowedError') $('#sound-banner').hidden = false;
  }

  /** The person clicked "Turn on sound": try every audio element again. */
  async enableSound() {
    resumeAudio();
    const playing = [...this.tiles.values()].filter((tile) => tile.audio.srcObject).map((tile) => tile.audio.play());
    const results = await Promise.allSettled(playing);
    if (results.every((result) => result.status === 'fulfilled')) $('#sound-banner').hidden = true;
  }

  /**
   * Light up the frame of whoever is talking, about ten times a second.
   * Other people's loudness comes from their audio packets (so it works even
   * before their own browser reports "speaking"); yours from your mic.
   */
  updateLevels() {
    if (document.hidden || this.focusMode) return;
    for (const [id, tile] of this.tiles) {
      const p = this.participants.get(id);
      if (!p) continue;
      let level;
      if (id === this.selfId) level = this.media.micOn ? this.media.level : 0;
      else if (!p.micOn || this.peerStates.get(id) !== 'connected') level = 0;
      else level = this.mesh?.audioLevel(id) ?? null;

      let speaking;
      let intensity;
      if (level === null) {
        // This browser can't measure it; go by what their browser reports.
        tile.meter.reset();
        speaking = Boolean(p.speaking && p.micOn);
        intensity = speaking ? 0.6 : 0;
      } else {
        ({ speaking, intensity } = tile.meter.push(level));
      }
      if (speaking !== tile.speaking) {
        tile.speaking = speaking;
        tile.node.classList.toggle('speaking', speaking);
      }
      const rounded = Math.round(intensity * 20) / 20;
      if (rounded !== tile.level) {
        tile.level = rounded;
        tile.node.style.setProperty('--level', String(rounded));
      }
    }
  }

  /** Size the tiles so they all fit the space, as large as possible at 16:9. */
  layout() {
    const grid = $('#grid');
    const n = Math.max(1, this.tiles.size);
    const { width, height } = grid.getBoundingClientRect();
    if (!width || !height) return;
    const gap = 12;
    let best = { w: 0, cols: n };
    // Start from the widest arrangement; only stack into fewer columns when
    // that makes tiles clearly bigger (side by side reads better on wide screens).
    for (let cols = n; cols >= 1; cols -= 1) {
      const rows = Math.ceil(n / cols);
      const w = Math.min((width - gap * (cols - 1)) / cols, ((height - gap * (rows - 1)) / rows) * (16 / 9));
      if (w > best.w * 1.12) best = { w, cols };
    }
    grid.style.setProperty('--cols', String(best.cols));
    grid.style.setProperty('--tile-w', `${Math.floor(Math.max(140, best.w))}px`);
  }

  // ------------------------------------------------------------ your status and controls

  async setStatus(next) {
    if (next === this.status) return;
    this.focus?.beforeChange();
    const prev = this.status;
    this.status = next;
    if (next === 'brb') {
      this.camBeforeBrb = this.media.camOn;
      if (this.media.camOn) await this.media.setCam(false);
      if (this.media.micOn) await this.media.setMic(false);
    } else if (prev === 'brb' && this.camBeforeBrb) {
      this.camBeforeBrb = false;
      await this.media.setCam(true);
    }
    this.updateSelf({ status: next, micOn: this.media.micOn, camOn: this.media.camOn });
    this.renderControls();
    this.focus?.afterChange({});
  }

  /** The status that fits the current timer phase. */
  phaseStatus() {
    return isBreak(this.timer.phase) ? 'break' : 'focusing';
  }

  async toggleMic() {
    const want = !this.media.micOn;
    const on = await this.media.setMic(want);
    if (want && !on) toast(mediaMessage(this.media.errors.audio) || t('media.micFailed'));
  }

  async toggleCam() {
    const want = !this.media.camOn;
    if (want && this.status === 'brb') {
      this.camBeforeBrb = false;
      await this.setStatus(this.phaseStatus());
    }
    const on = await this.media.setCam(want);
    if (want && !on) toast(mediaMessage(this.media.errors.video) || t('media.camFailed'));
  }

  onMediaChange(event) {
    if (event.type === 'track') {
      this.mesh?.replaceTrack(event.kind, event.track);
      if (event.kind === 'video') this.refreshSelfVideo();
    } else if (event.type === 'speaking') {
      this.updateSelf({ speaking: event.speaking });
    } else if (event.type === 'muted-speech') {
      this.onMutedSpeech();
    } else if (event.type === 'state') {
      this.updateSelf({ micOn: this.media.micOn, camOn: this.media.camOn });
      this.renderControls();
    }
  }

  /** You started talking while muted: say so (but don't nag). */
  onMutedSpeech() {
    if (this.status === 'brb' || this.media.micOn) return;
    const now = Date.now();
    const inFocus = this.timer.phase === 'focus' && this.timer.running;
    // During focus at most once per block (being muted is the point); otherwise every 45 s.
    if (inFocus ? this.mutedHintPhase === this.timer.phaseId : now - this.lastMutedHint < 45_000) return;
    this.lastMutedHint = now;
    if (inFocus) this.mutedHintPhase = this.timer.phaseId;
    bump($('#btn-mic'));
    toast(t('room.mutedHint'), {
      timeout: 6000,
      action: {
        label: t('room.unmute'),
        onClick: () => {
          if (!this.media.micOn) this.toggleMic();
        },
      },
    });
  }

  renderControls() {
    const mic = $('#btn-mic');
    const micOn = this.media.micOn;
    mic.innerHTML = icon(micOn ? 'mic' : 'micOff');
    mic.classList.toggle('off', !micOn);
    mic.title = t(micOn ? 'controls.micOn' : 'controls.micOff');
    mic.setAttribute('aria-label', mic.title);

    const cam = $('#btn-cam');
    const camOn = this.media.camOn;
    cam.innerHTML = icon(camOn ? 'cam' : 'camOff');
    cam.classList.toggle('off', !camOn);
    cam.title = t(camOn ? 'controls.camOn' : 'controls.camOff');
    cam.setAttribute('aria-label', cam.title);

    for (const button of $$('#status-switch button')) {
      button.setAttribute('aria-checked', String(button.dataset.status === this.status));
    }
    $('#btn-focus-view').setAttribute('aria-pressed', String(this.focusMode));
  }

  toggleFocusMode() {
    this.focusMode = !this.focusMode;
    $('#stage').classList.toggle('focus-mode', this.focusMode);
    $('#focus-view').hidden = !this.focusMode;
    this.renderControls();
    this.renderFocusView();
    if (!this.focusMode) requestAnimationFrame(() => this.layout());
  }

  renderFocusView() {
    if (!this.focusMode) return;
    const me = this.self();
    $('#fv-phase').textContent = this.phaseLabel();
    $('#fv-goal').textContent = me?.goal ? t('focusView.working', { goal: me.goal }) : t('focusView.noGoal');
    const next = this.tasks?.nextTask();
    $('#fv-task').textContent = next ? t('focusView.nextTask', { task: next }) : '';
    $('#fv-note').textContent = tn('focusView.note', this.participants.size);
  }

  // ------------------------------------------------------------ timer

  setTimer(timer) {
    this.timer = timer;
    this.timerEndsAt = timer.running ? performance.now() + timer.remainingMs : 0;
    this.renderTimer();
  }

  remainingMs() {
    if (this.timer.phase === 'idle') return 0;
    return this.timer.running ? Math.max(0, this.timerEndsAt - performance.now()) : this.timer.remainingMs;
  }

  phaseLabel() {
    const { phase, running } = this.timer;
    const label = t(`phase.${phase}`);
    return phase !== 'idle' && !running ? `${label} · ${t('timer.paused')}` : label;
  }

  onTimer({ timer, reason, prev, by }) {
    const phaseChanged = Boolean(prev) && prev.phaseId !== timer.phaseId;
    this.focus?.beforeChange();
    this.setTimer(timer);
    const rewardItems = this.focus?.afterChange({ prev, reason }) ?? null;
    if (by && by.id !== this.selfId) toast(t(`timer.by.${reason}`, { name: by.name }));
    if (phaseChanged) this.onPhaseStart(timer.phase, rewardItems);
  }

  onPhaseStart(phase, rewardItems) {
    const settings = this.timer.settings;
    if (phase === 'focus') {
      chime('focus');
      this.hideBreakTip();
      if (this.status !== 'brb') this.setStatus('focusing');
      if (settings.autoMute && this.media.micOn) {
        this.media.setMic(false);
        toast(t('timer.focusMuted'));
      } else {
        toast(t('timer.focusStarted'));
      }
      if (document.hidden) notify(t('notify.focusTitle'), t('notify.focusBody', { min: settings.focusMin }));
    } else if (isBreak(phase)) {
      chime('break');
      this.showBreakTip();
      if (this.status !== 'brb') this.setStatus('break');
      toast(t('timer.breakStarted'));
      if (document.hidden) {
        if (rewardItems?.length) {
          notify(t('notify.rewardTitle'), t('notify.rewardBody', { points: pendingTotal(loadProgress()) }));
        } else {
          notify(t('notify.breakTitle'), t('notify.breakBody', { min: Math.round(this.timer.durationMs / this.minuteMs) }));
        }
      }
    } else {
      this.hideBreakTip();
      if (this.status === 'break') this.setStatus('focusing');
    }
    this.renderFocusView();
  }

  renderTimer() {
    const { phase, running, settings, completedFocus } = this.timer;
    const bar = $('#timer-bar');
    bar.dataset.phase = phase;
    bar.classList.toggle('paused', phase !== 'idle' && !running);
    $('#focus-view').dataset.phase = phase;
    $('#timer-phase').textContent = this.phaseLabel();
    $('#timer-toggle').textContent = t(phase === 'idle' ? 'timer.start' : running ? 'timer.pause' : 'timer.resume');
    $('#timer-skip').disabled = phase === 'idle';
    $('#timer-reset').disabled = phase === 'idle';
    $('#timer-meta').textContent =
      phase === 'idle'
        ? t('timer.metaIdle', { focus: settings.focusMin, short: settings.shortBreakMin })
        : t('timer.meta', { done: completedFocus, every: settings.longBreakEvery });
    this.renderClock();
    this.renderFocusView();
  }

  renderClock() {
    const { phase, durationMs, settings } = this.timer;
    const remaining = phase === 'idle' ? settings.focusMin * this.minuteMs : this.remainingMs();
    const text = formatClock(remaining);
    $('#timer-clock').textContent = text;
    $('#fv-clock').textContent = text;
    const done = phase === 'idle' || !durationMs ? 0 : 1 - remaining / durationMs;
    $('#timer-progress').style.width = `${Math.min(100, Math.max(0, done * 100))}%`;
    const prefix = this.hasPending ? '⭐ ' : '';
    document.title = phase === 'idle' ? `${prefix}Studyroom · ${this.roomId}` : `${prefix}${text} ${t(`phase.${phase}`)} · Studyroom`;
  }

  timerAction(action) {
    if (action === 'skip' && this.timer.phase === 'focus' && !window.confirm(t('timer.confirmSkip'))) return;
    if (action === 'reset' && this.timer.phase !== 'idle' && !window.confirm(t('timer.confirmReset'))) return;
    this.socket.emit('timer-action', { action });
  }

  openTimerSettings() {
    const s = this.timer.settings;
    $('#set-focus').value = s.focusMin;
    $('#set-short').value = s.shortBreakMin;
    $('#set-long').value = s.longBreakMin;
    $('#set-every').value = s.longBreakEvery;
    $('#set-automute').checked = s.autoMute;
    $('#set-autostart').checked = s.autoStartNext;
    $('#timer-settings').hidden = false;
    $('#timer-settings-btn').setAttribute('aria-expanded', 'true');
    $('#set-focus').focus();
  }

  closeTimerSettings() {
    $('#timer-settings').hidden = true;
    $('#timer-settings-btn').setAttribute('aria-expanded', 'false');
  }

  showBreakTip(another = false) {
    const tips = tList('breakTips.items');
    if (tips.length === 0) return;
    if (another || this.tipIndex === null) {
      let next = Math.floor(Math.random() * tips.length);
      if (tips.length > 1 && next === this.tipIndex) next = (next + 1) % tips.length;
      this.tipIndex = next;
    }
    $('#break-tip-text').textContent = `${t('breakTips.label')} ${tips[this.tipIndex]}`;
    $('#break-tip').hidden = false;
  }

  hideBreakTip() {
    $('#break-tip').hidden = true;
    this.tipIndex = null;
  }

  // ------------------------------------------------------------ chat

  addChatMessage(message, { live }) {
    const mine = message.from === this.selfId;
    const time = new Date(message.ts).toLocaleTimeString(locale(), { hour: 'numeric', minute: '2-digit' });
    const item = el(
      'li',
      { className: mine ? 'mine' : '' },
      el('div', { className: 'chat-meta' }, el('b', { textContent: message.name }), el('span', { textContent: time })),
      el('div', { className: 'chat-text', textContent: message.text }),
    );
    this.appendChat(item, mine);
    if (live && !mine && this.activeTab !== 'chat') {
      this.unread += 1;
      this.renderBadge();
    }
  }

  addSystemChat(text) {
    this.appendChat(el('li', { className: 'system', textContent: text }));
  }

  appendChat(item, forceScroll = false) {
    const list = $('#chat-list');
    const nearBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 80;
    list.querySelector('.chat-empty')?.remove();
    list.append(item);
    while (list.children.length > 200) list.firstElementChild.remove();
    if (nearBottom || forceScroll) list.scrollTop = list.scrollHeight;
  }

  renderChatEmpty() {
    const list = $('#chat-list');
    if (list.children.length === 0) list.append(el('li', { className: 'system chat-empty', textContent: t('chat.empty') }));
  }

  renderBadge() {
    const badge = $('#chat-badge');
    badge.textContent = this.unread > 9 ? '9+' : String(this.unread);
    badge.hidden = this.unread === 0;
  }

  selectTab(name) {
    this.activeTab = name;
    for (const tab of $$('.tab')) {
      const on = tab.dataset.tab === name;
      tab.classList.toggle('active', on);
      tab.setAttribute('aria-selected', String(on));
    }
    for (const panel of $$('.tab-panel')) panel.hidden = panel.dataset.panel !== name;
    if (name === 'chat') {
      this.unread = 0;
      this.renderBadge();
      const list = $('#chat-list');
      list.scrollTop = list.scrollHeight;
    }
  }

  onCelebrate({ from, name, kind }) {
    if (kind !== 'task') return;
    toast(t('tasks.celebrate', { name }));
    confetti(this.tiles.get(from)?.node);
  }

  // ------------------------------------------------------------ wiring

  bindUI() {
    const { signal } = this.ac;
    const on = (target, type, handler) => target?.addEventListener(type, handler, { signal });

    this.offMedia = this.media.onChange((event) => this.onMediaChange(event));

    on($('#btn-mic'), 'click', () => this.toggleMic());
    on($('#btn-cam'), 'click', () => this.toggleCam());
    for (const button of $$('#status-switch button')) on(button, 'click', () => this.setStatus(button.dataset.status));
    on($('#btn-focus-view'), 'click', () => this.toggleFocusMode());
    on($('#btn-leave'), 'click', () => this.onExit());
    on($('#btn-netcheck'), 'click', () => this.openNetCheck());
    on($('#sound-banner-btn'), 'click', () => this.enableSound());
    on($('#points-chip'), 'click', () => this.selectTab('progress'));
    for (const tab of $$('.tab')) on(tab, 'click', () => this.selectTab(tab.dataset.tab));

    on($('#copy-link'), 'click', async () => {
      const url = `${location.origin}/r/${this.roomId}`;
      try {
        await navigator.clipboard.writeText(url);
        toast(t('room.linkCopied'));
      } catch {
        toast(t('room.copyFailed', { url }), { timeout: 12_000 });
      }
    });

    // Timer
    on($('#timer-toggle'), 'click', () => {
      const { phase, running } = this.timer;
      this.timerAction(phase === 'idle' || !running ? 'start' : 'pause');
    });
    on($('#timer-skip'), 'click', () => this.timerAction('skip'));
    on($('#timer-reset'), 'click', () => this.timerAction('reset'));
    on($('#timer-settings-btn'), 'click', () => {
      if ($('#timer-settings').hidden) this.openTimerSettings();
      else this.closeTimerSettings();
    });
    on($('#timer-settings-cancel'), 'click', () => this.closeTimerSettings());
    on($('#timer-settings'), 'submit', (event) => {
      event.preventDefault();
      this.socket.emit('timer-settings', {
        focusMin: Number($('#set-focus').value),
        shortBreakMin: Number($('#set-short').value),
        longBreakMin: Number($('#set-long').value),
        longBreakEvery: Number($('#set-every').value),
        autoMute: $('#set-automute').checked,
        autoStartNext: $('#set-autostart').checked,
      });
      this.closeTimerSettings();
    });
    on(document, 'pointerdown', (event) => {
      const popover = $('#timer-settings');
      if (!popover.hidden && !popover.contains(event.target) && !$('#timer-settings-btn').contains(event.target)) {
        this.closeTimerSettings();
      }
    });
    on(document, 'keydown', (event) => {
      if (event.key === 'Escape') this.closeTimerSettings();
    });
    on($('#break-tip-next'), 'click', () => this.showBreakTip(true));

    // Goal
    const goalInput = $('#goal-input');
    goalInput.value = this.goal;
    let goalTimer = null;
    const saveGoal = () => {
      clearTimeout(goalTimer);
      this.goal = goalInput.value.trim().slice(0, 80);
      saveProfile({ goal: this.goal });
      this.updateSelf({ goal: this.goal });
    };
    on(goalInput, 'input', () => {
      clearTimeout(goalTimer);
      goalTimer = setTimeout(saveGoal, 700);
    });
    on(goalInput, 'change', saveGoal);

    // Chat
    on($('#chat-form'), 'submit', (event) => {
      event.preventDefault();
      const input = $('#chat-input');
      const text = input.value.trim();
      if (!text) return;
      this.socket.emit('chat', { text });
      input.value = '';
    });

    // Focus tools
    this.tasks = initTasks({
      signal,
      onChange: () => this.renderFocusView(),
      onComplete: () => {
        toast(t('tasks.doneToast'));
        confetti(this.tiles.get(this.selfId)?.node);
        if (loadProfile().prefs.shareTasks) this.socket.emit('celebrate', { kind: 'task' });
      },
    });
    initSoundPanel(this.ambient, signal);
    initProgressPanel({ minuteMs: this.minuteMs, signal });

    // Points waiting to be claimed show up in the tab title.
    const refreshPending = () => {
      this.hasPending = Boolean(loadProgress().pending);
    };
    refreshPending();
    on(window, 'progress-changed', refreshPending);

    // Count focus time up to the moment the page goes away.
    on(window, 'pagehide', () => this.focus?.sync());

    this.resizeObserver = new ResizeObserver(() => this.layout());
    this.resizeObserver.observe($('#grid'));

    this.offLang = onLangChange(() => this.renderAllText());
    this.selectTab('focus');
  }

  renderAllText() {
    for (const p of this.participants.values()) this.renderTile(p);
    this.renderTimer();
    this.renderControls();
    this.updatePeopleCount();
    if (!$('#break-tip').hidden) this.showBreakTip();
    const empty = $('#chat-list .chat-empty');
    if (empty) empty.textContent = t('chat.empty');
  }

  showBanner(text) {
    const banner = $('#connection-banner');
    banner.textContent = text;
    banner.hidden = false;
  }

  hideBanner() {
    $('#connection-banner').hidden = true;
  }

  // ------------------------------------------------------------ leaving

  leave() {
    if (this.left) return;
    this.left = true;
    this.focus?.leave();
    clearInterval(this.clock);
    clearInterval(this.levelTimer);
    clearTimeout(this.iceTimer);
    closeNetCheck();
    $('#sound-banner').hidden = true;
    try {
      this.socket?.emit('leave');
    } catch {
      // ignore
    }
    this.socket?.disconnect();
    this.mesh?.closeAll();
    this.resizeObserver?.disconnect();
    this.ac?.abort();
    this.offLang?.();
    this.offMedia?.();
    for (const id of [...this.tiles.keys()]) this.removeTile(id);
    this.media.stop();
    this.ambient.stop();
    this.closeTimerSettings();
    this.hideBanner();
    this.hideBreakTip();
    if (this.focusMode) this.toggleFocusMode();
    $('#chat-list').replaceChildren();
    this.unread = 0;
    this.renderBadge();
    document.title = 'Studyroom';
  }
}
