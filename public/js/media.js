// Your own camera and microphone.
//
// The camera is fully stopped when you turn it off (so the camera light goes
// out). The microphone stays open but silent while muted, so unmuting is
// instant, the same way most video-call apps work.
//
// The mic level is measured on a private copy of the mic that stays on while
// you're muted. Nobody else gets it; it only drives the mic test in the lobby
// and the "you're muted" hint when you start talking while muted.

import { watchLevel } from './audio.js';

/** Loudness (RMS) above which we count it as talking. */
const SPEAKING_RMS = 0.018;
/** Talking while muted for about this long shows the "you're muted" hint. */
const MUTED_SPEECH_MS = 1200;

const VIDEO_CONSTRAINTS = {
  width: { ideal: 640 },
  height: { ideal: 360 },
  frameRate: { ideal: 15, max: 24 },
};

const AUDIO_CONSTRAINTS = {
  echoCancellation: true,
  noiseSuppression: true,
  autoGainControl: true,
};

/** Map a getUserMedia error to a short reason code used for messages. */
export function mediaErrorReason(error) {
  if (!navigator.mediaDevices?.getUserMedia) return 'insecure';
  switch (error?.name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return 'denied';
    case 'NotFoundError':
    case 'OverconstrainedError':
      return 'notfound';
    case 'NotReadableError':
    case 'AbortError':
      return 'inuse';
    default:
      return 'unknown';
  }
}

export class LocalMedia {
  constructor({ devices = {} } = {}) {
    this.audioTrack = null;
    this.videoTrack = null;
    this.micOn = false;
    this.camOn = false;
    this.deviceIds = { audioinput: devices.audioinput || '', videoinput: devices.videoinput || '' };
    this.errors = { audio: null, video: null };
    this.level = 0; // 0 while muted
    this.rawLevel = 0; // measured even while muted
    this.speaking = false;
    this.listeners = new Set();
    this.stopLevel = null;
    this.levelTrack = null;
    this.mutedLoudMs = 0;
    this.speakingSince = 0;
    this.quietSince = 0;
  }

  get supported() {
    return Boolean(navigator.mediaDevices?.getUserMedia);
  }

  /** Subscribe to changes. The callback gets { type, kind?, track? }. */
  onChange(callback) {
    this.listeners.add(callback);
    return () => this.listeners.delete(callback);
  }

  emit(event) {
    for (const callback of this.listeners) callback(event);
  }

  /** Stream holding whatever tracks are live, for a local preview element. */
  previewStream() {
    return new MediaStream([this.videoTrack].filter(Boolean));
  }

  /**
   * Ask for camera and microphone. If asking for both fails, try each one
   * on its own so a missing camera doesn't also block the microphone.
   */
  async start({ wantVideo = true } = {}) {
    if (!this.supported) {
      this.errors = { audio: 'insecure', video: 'insecure' };
      this.emit({ type: 'state' });
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: this.audioConstraints(),
        video: wantVideo ? this.videoConstraints() : false,
      });
      this.adoptTrack(stream.getAudioTracks()[0] ?? null, 'audio');
      if (wantVideo) this.adoptTrack(stream.getVideoTracks()[0] ?? null, 'video');
    } catch (error) {
      await this.startAudioOnly().catch(() => {});
      if (wantVideo) await this.startVideo().catch(() => {});
      if (!this.audioTrack && !this.errors.audio) this.errors.audio = mediaErrorReason(error);
    }
    this.emit({ type: 'state' });
  }

  async startAudioOnly() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: this.audioConstraints() });
      this.adoptTrack(stream.getAudioTracks()[0], 'audio');
    } catch (error) {
      this.errors.audio = mediaErrorReason(error);
      throw error;
    }
  }

  async startVideo() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: this.videoConstraints() });
      this.adoptTrack(stream.getVideoTracks()[0], 'video');
    } catch (error) {
      this.errors.video = mediaErrorReason(error);
      throw error;
    }
  }

  audioConstraints() {
    const id = this.deviceIds.audioinput;
    return { ...AUDIO_CONSTRAINTS, ...(id ? { deviceId: { ideal: id } } : {}) };
  }

  videoConstraints() {
    const id = this.deviceIds.videoinput;
    return { ...VIDEO_CONSTRAINTS, ...(id ? { deviceId: { ideal: id } } : {}) };
  }

  adoptTrack(track, kind) {
    if (!track) return;
    if (kind === 'audio') {
      this.audioTrack?.stop();
      this.stopWatching();
      this.audioTrack = track;
      this.errors.audio = null;
      track.enabled = this.micOn;
      this.deviceIds.audioinput = track.getSettings().deviceId || this.deviceIds.audioinput;
      this.watchSpeaking();
    } else {
      this.videoTrack?.stop();
      this.videoTrack = track;
      this.errors.video = null;
      this.camOn = true;
      this.deviceIds.videoinput = track.getSettings().deviceId || this.deviceIds.videoinput;
    }
    track.addEventListener('ended', () => this.handleEnded(track, kind));
    this.emit({ type: 'track', kind, track });
  }

  handleEnded(track, kind) {
    // A device was unplugged or the browser revoked access.
    if (kind === 'video' && this.videoTrack === track) {
      this.videoTrack = null;
      this.camOn = false;
      this.emit({ type: 'track', kind, track: null });
    }
    if (kind === 'audio' && this.audioTrack === track) {
      this.stopWatching();
      this.audioTrack = null;
      this.micOn = false;
      this.emit({ type: 'track', kind, track: null });
    }
    this.emit({ type: 'state' });
  }

  watchSpeaking() {
    try {
      this.levelTrack = this.audioTrack.clone();
      this.levelTrack.enabled = true;
      this.stopLevel = watchLevel(this.levelTrack, (rms) => this.updateLevel(rms));
    } catch {
      this.stopWatching();
    }
  }

  stopWatching() {
    this.stopLevel?.();
    this.stopLevel = null;
    this.levelTrack?.stop();
    this.levelTrack = null;
    this.rawLevel = 0;
    this.level = 0;
  }

  updateLevel(rms) {
    this.rawLevel = rms;
    this.level = this.micOn ? rms : 0;
    const now = performance.now();
    const loud = this.level > SPEAKING_RMS;
    if (loud) {
      this.quietSince = 0;
      if (!this.speakingSince) this.speakingSince = now;
    } else {
      this.speakingSince = 0;
      if (!this.quietSince) this.quietSince = now;
    }
    const speaking = this.speaking
      ? !(this.quietSince && now - this.quietSince > 600)
      : Boolean(this.speakingSince && now - this.speakingSince > 150);
    if (speaking !== this.speaking) {
      this.speaking = speaking;
      this.emit({ type: 'speaking', speaking });
    }

    // Talking while muted? Pauses between words count against it, so a
    // cough or a door doesn't trigger it, but a sentence does.
    if (!this.micOn && this.audioTrack && rms > SPEAKING_RMS * 1.5) this.mutedLoudMs += 100;
    else this.mutedLoudMs = Math.max(0, this.mutedLoudMs - 50);
    if (this.mutedLoudMs >= MUTED_SPEECH_MS) {
      this.mutedLoudMs = 0;
      this.emit({ type: 'muted-speech' });
    }

    this.emit({ type: 'level', level: this.level, raw: rms });
  }

  /** Turn the microphone on or off. Returns the new state. */
  async setMic(on) {
    if (on && !this.audioTrack) {
      try {
        await this.startAudioOnly();
      } catch {
        this.emit({ type: 'state' });
        return false;
      }
    }
    this.micOn = Boolean(on && this.audioTrack);
    if (this.audioTrack) this.audioTrack.enabled = this.micOn;
    this.emit({ type: 'state' });
    return this.micOn;
  }

  /** Turn the camera on or off. Returns the new state. */
  async setCam(on) {
    if (on) {
      if (!this.videoTrack) {
        try {
          await this.startVideo();
        } catch {
          this.emit({ type: 'state' });
          return false;
        }
      }
      this.camOn = true;
    } else {
      if (this.videoTrack) {
        const track = this.videoTrack;
        this.videoTrack = null;
        track.stop();
        this.emit({ type: 'track', kind: 'video', track: null });
      }
      this.camOn = false;
    }
    this.emit({ type: 'state' });
    return this.camOn;
  }

  /** Switch to another camera or microphone. */
  async useDevice(kind, deviceId) {
    this.deviceIds[kind] = deviceId;
    if (kind === 'videoinput' && this.camOn) {
      const old = this.videoTrack;
      this.videoTrack = null;
      old?.stop();
      await this.startVideo().catch(() => {
        this.camOn = false;
        this.emit({ type: 'track', kind: 'video', track: null });
      });
    }
    if (kind === 'audioinput' && this.audioTrack) {
      await this.startAudioOnly().catch(() => {});
    }
    this.emit({ type: 'state' });
  }

  async listDevices() {
    if (!navigator.mediaDevices?.enumerateDevices) return { audioinput: [], videoinput: [] };
    const all = await navigator.mediaDevices.enumerateDevices();
    return {
      audioinput: all.filter((d) => d.kind === 'audioinput' && d.deviceId),
      videoinput: all.filter((d) => d.kind === 'videoinput' && d.deviceId),
    };
  }

  stop() {
    this.stopWatching();
    this.audioTrack?.stop();
    this.videoTrack?.stop();
    this.audioTrack = null;
    this.videoTrack = null;
    this.micOn = false;
    this.camOn = false;
    this.listeners.clear();
  }
}
