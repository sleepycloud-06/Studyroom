// Room state kept in server memory: who is in each room, the shared timer,
// and recent chat. Nothing is written to disk; a restart clears every room.

import { RoomTimer } from './timer.js';

export const MAX_PARTICIPANTS = 8; // browsers connect directly to each other, so keep rooms small
export const STATUSES = ['focusing', 'break', 'brb'];
export const CELEBRATIONS = ['task', 'session'];

const ROOM_ID_RE = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/;
const CHAT_HISTORY = 100;

export const LIMITS = {
  name: 32,
  goal: 80,
  chat: 500,
};

/** Returns a lower-case room id, or null if it is not a valid id. */
export function normalizeRoomId(raw) {
  const id = String(raw ?? '').trim().toLowerCase();
  return ROOM_ID_RE.test(id) ? id : null;
}

/** Single-line text with control characters removed, cut to `max` characters. */
export function cleanText(value, max) {
  const text = String(value ?? '')
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return Array.from(text).slice(0, max).join('');
}

/** Keep only the participant fields a client is allowed to change. */
export function sanitizeParticipantPatch(patch) {
  const out = {};
  if (!patch || typeof patch !== 'object') return out;
  if ('name' in patch) {
    const name = cleanText(patch.name, LIMITS.name);
    if (name) out.name = name;
  }
  if ('goal' in patch) out.goal = cleanText(patch.goal, LIMITS.goal);
  if ('status' in patch && STATUSES.includes(patch.status)) out.status = patch.status;
  for (const key of ['micOn', 'camOn', 'speaking']) {
    if (typeof patch[key] === 'boolean') out[key] = patch[key];
  }
  return out;
}

export class Room {
  constructor(id, { minuteMs }) {
    this.id = id;
    this.createdAt = Date.now();
    /** @type {Map<string, object>} socket id -> participant */
    this.participants = new Map();
    this.timer = new RoomTimer({ minuteMs });
    this.chat = [];
    this.phaseTimeout = null;
    this.cleanupTimeout = null;
  }

  list() {
    return [...this.participants.values()];
  }

  addChat(message) {
    this.chat.push(message);
    if (this.chat.length > CHAT_HISTORY) this.chat.splice(0, this.chat.length - CHAT_HISTORY);
  }
}

export class RoomRegistry {
  /**
   * @param {object} options
   * @param {number} options.minuteMs
   * @param {(room: Room, info: object) => void} options.onPhaseEnd called when a countdown runs out
   * @param {number} [options.emptyRoomTtlMs] how long an empty room keeps its timer and chat
   */
  constructor({ minuteMs, onPhaseEnd, emptyRoomTtlMs = 10 * 60_000 }) {
    this.minuteMs = minuteMs;
    this.onPhaseEnd = onPhaseEnd;
    this.emptyRoomTtlMs = emptyRoomTtlMs;
    /** @type {Map<string, Room>} */
    this.rooms = new Map();
  }

  get(id) {
    return this.rooms.get(id) ?? null;
  }

  getOrCreate(id) {
    let room = this.rooms.get(id);
    if (!room) {
      room = new Room(id, { minuteMs: this.minuteMs });
      this.rooms.set(id, room);
    }
    clearTimeout(room.cleanupTimeout);
    room.cleanupTimeout = null;
    return room;
  }

  /** (Re)arm the timeout that fires when the current phase ends. */
  schedule(room) {
    clearTimeout(room.phaseTimeout);
    room.phaseTimeout = null;
    const due = room.timer.msUntilDue(Date.now());
    if (due === null) return;
    room.phaseTimeout = setTimeout(() => {
      const prev = { phase: room.timer.phase, phaseId: room.timer.phaseId };
      const ended = room.timer.tick(Date.now());
      if (ended) this.onPhaseEnd(room, { prev });
      this.schedule(room);
    }, due);
    room.phaseTimeout.unref?.();
  }

  /** Delete the room after a while if nobody is in it. */
  releaseIfEmpty(room) {
    if (room.participants.size > 0) return;
    clearTimeout(room.cleanupTimeout);
    room.cleanupTimeout = setTimeout(() => {
      if (room.participants.size > 0) return;
      clearTimeout(room.phaseTimeout);
      this.rooms.delete(room.id);
    }, this.emptyRoomTtlMs);
    room.cleanupTimeout.unref?.();
  }

  closeAll() {
    for (const room of this.rooms.values()) {
      clearTimeout(room.phaseTimeout);
      clearTimeout(room.cleanupTimeout);
    }
    this.rooms.clear();
  }
}

/** A small fixed-window rate limiter, one per socket. */
export class RateLimiter {
  constructor(rules) {
    this.rules = rules; // { key: [max, windowMs] }
    this.windows = new Map();
  }

  allow(key, now = Date.now()) {
    const rule = this.rules[key];
    if (!rule) return true;
    const [max, windowMs] = rule;
    let w = this.windows.get(key);
    if (!w || now - w.start >= windowMs) {
      w = { start: now, count: 0 };
      this.windows.set(key, w);
    }
    w.count += 1;
    return w.count <= max;
  }
}
