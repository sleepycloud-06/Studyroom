// Your own camera and microphone.
//
// The camera is fully stopped when you turn it off (so the camera light goes
// out). The microphone stays open but silent while muted, so unmuting is
// instant, the same way most video-call apps work.

import { watchLevel } from './audio.js';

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
    this.level = 0;
    this.speaking = false;
    this.listeners = new Set();
    this.stopLevel = null;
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
      this.stopLevel?.();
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
      this.stopLevel?.();
      this.audioTrack = null;
      this.micOn = false;
      this.emit({ type: 'track', kind, track: null });
    }
    this.emit({ type: 'state' });
  }

  watchSpeaking() {
    try {
      this.stopLevel = watchLevel(this.audioTrack, (rms) => this.updateLevel(rms));
    } catch {
      this.stopLevel = null;
    }
  }

  updateLevel(rms) {
    this.level = this.micOn ? rms : 0;
    const now = performance.now();
    const loud = this.level > 0.018;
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
    this.emit({ type: 'level', level: this.level });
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
    this.stopLevel?.();
    this.audioTrack?.stop();
    this.videoTrack?.stop();
    this.audioTrack = null;
    this.videoTrack = null;
    this.micOn = false;
    this.camOn = false;
    this.listeners.clear();
  }
}
