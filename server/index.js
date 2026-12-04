// Studyroom server.
//
// It does three jobs:
//   1. serves the web page (public/),
//   2. introduces browsers to each other so they can send video and audio
//      directly (WebRTC "signaling"); the video itself never passes through here,
//   3. keeps the shared room state in sync: timer, statuses, goals and chat.

import express from 'express';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Server } from 'socket.io';
import { IceServers } from './ice.js';
import {
  CELEBRATIONS,
  LIMITS,
  MAX_PARTICIPANTS,
  RateLimiter,
  RoomRegistry,
  cleanText,
  normalizeRoomId,
  sanitizeParticipantPatch,
} from './rooms.js';

const PUBLIC_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const TIMER_ACTIONS = ['start', 'pause', 'skip', 'reset'];

function securityHeaders(_req, res, next) {
  res.set({
    'Content-Security-Policy': [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self'",
      "img-src 'self' data:",
      "media-src 'self' blob: mediastream:",
      "connect-src 'self'",
      "base-uri 'none'",
      "form-action 'self'",
      "frame-ancestors 'none'",
    ].join('; '),
    'Permissions-Policy': 'camera=(self), microphone=(self), display-capture=(), geolocation=()',
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
  });
  next();
}

/**
 * @param {object} [options]
 * @param {Record<string, string|undefined>} [options.env] settings (defaults to process.env)
 * @param {typeof fetch} [options.fetch] used to get TURN logins (tests pass a fake)
 */
export function createStudyroomServer({ env = process.env, fetch = globalThis.fetch } = {}) {
  const timeScale = Math.max(1, Number(env.TIME_SCALE) || 1); // tests speed time up
  const minuteMs = Math.round(60_000 / timeScale);
  // Public settings. The STUN/TURN servers are only given to people who join
  // a room, because TURN logins let anyone relay traffic on our account.
  const config = { minuteMs, maxParticipants: MAX_PARTICIPANTS };
  const ice = new IceServers(env, { fetch });
  ice.refresh(); // fetch TURN logins now so the first person doesn't wait

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', true);
  app.use(securityHeaders);

  app.get('/healthz', (_req, res) => res.type('text').send('ok'));
  app.get('/api/config', (_req, res) => res.json(config));
  app.get('/r/:room', (req, res) => {
    if (!normalizeRoomId(req.params.room)) return res.redirect('/');
    res.set('Cache-Control', 'no-cache');
    res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
  });
  app.use(
    express.static(PUBLIC_DIR, {
      setHeaders: (res) => res.set('Cache-Control', 'no-cache'),
    }),
  );

  const httpServer = createServer(app);
  const io = new Server(httpServer, {
    maxHttpBufferSize: 100_000, // offers/answers are a few KB
    pingInterval: 20_000,
    pingTimeout: 20_000,
  });

  const broadcastTimer = (room, extra) => {
    io.to(room.id).emit('timer', { timer: room.timer.snapshot(Date.now()), ...extra });
  };

  const registry = new RoomRegistry({
    minuteMs,
    onPhaseEnd: (room, { prev }) => broadcastTimer(room, { reason: 'complete', prev }),
  });

  io.on('connection', (socket) => {
    const limiter = new RateLimiter({
      join: [10, 60_000],
      update: [40, 5_000],
      signal: [400, 10_000],
      timer: [12, 10_000],
      chat: [8, 10_000],
      celebrate: [10, 30_000],
      ice: [6, 60_000],
    });
    /** @type {import('./rooms.js').Room | null} */
    let room = null;
    let me = null;

    const reply = (ack, payload) => {
      if (typeof ack === 'function') ack(payload);
    };

    const leave = () => {
      if (!room) return;
      room.participants.delete(socket.id);
      socket.leave(room.id);
      socket.to(room.id).emit('participant-left', { id: socket.id });
      registry.releaseIfEmpty(room);
      room = null;
      me = null;
    };

    socket.on('join', (payload, ack) => {
      if (!limiter.allow('join')) return reply(ack, { ok: false, error: 'rate-limited' });
      const roomId = normalizeRoomId(payload?.room);
      if (!roomId) return reply(ack, { ok: false, error: 'bad-room' });
      // The STUN/TURN servers are usually cached; getting them never fails.
      ice
        .forClient()
        .then((network) => {
          if (!socket.disconnected) enterRoom(roomId, payload, ack, network);
        })
        .catch((error) => {
          console.error('Join failed:', error);
          reply(ack, { ok: false, error: 'server-error' });
        });
    });

    const enterRoom = (roomId, payload, ack, network) => {
      if (room) leave();

      const target = registry.getOrCreate(roomId);
      if (target.participants.size >= MAX_PARTICIPANTS) {
        registry.releaseIfEmpty(target);
        return reply(ack, { ok: false, error: 'room-full' });
      }

      const patch = sanitizeParticipantPatch(payload);
      me = {
        id: socket.id,
        name: patch.name || 'Guest',
        goal: patch.goal || '',
        status: patch.status || 'focusing',
        micOn: patch.micOn ?? false,
        camOn: patch.camOn ?? false,
        speaking: false,
        joinedAt: Date.now(),
      };
      room = target;
      room.participants.set(socket.id, me);
      socket.join(room.id);
      socket.to(room.id).emit('participant-joined', me);

      reply(ack, {
        ok: true,
        selfId: socket.id,
        participants: room.list(),
        timer: room.timer.snapshot(Date.now()),
        chat: room.chat,
        config: { ...config, ...network },
      });
    };

    // Fresh TURN logins for long stays (they expire after a few hours).
    socket.on('ice-servers', (_payload, ack) => {
      if (!room || !limiter.allow('ice')) return reply(ack, { ok: false });
      ice
        .forClient()
        .then((network) => reply(ack, { ok: true, ...network }))
        .catch(() => reply(ack, { ok: false }));
    });

    socket.on('leave', (_payload, ack) => {
      leave();
      reply(ack, { ok: true });
    });

    socket.on('update', (patch) => {
      if (!room || !me || !limiter.allow('update')) return;
      const clean = sanitizeParticipantPatch(patch);
      if (Object.keys(clean).length === 0) return;
      Object.assign(me, clean);
      socket.to(room.id).emit('participant-updated', { id: socket.id, patch: clean });
    });

    // WebRTC offers, answers and network candidates, passed between two people in the same room.
    socket.on('signal', (payload) => {
      if (!room || !limiter.allow('signal')) return;
      const to = typeof payload?.to === 'string' ? payload.to : '';
      if (!room.participants.has(to) || to === socket.id) return;
      if (!payload.data || typeof payload.data !== 'object') return;
      io.to(to).emit('signal', { from: socket.id, data: payload.data });
    });

    socket.on('timer-action', (payload) => {
      if (!room || !me || !limiter.allow('timer')) return;
      const action = payload?.action;
      if (!TIMER_ACTIONS.includes(action)) return;
      const prev = { phase: room.timer.phase, phaseId: room.timer.phaseId };
      if (!room.timer.apply(action, Date.now())) return;
      registry.schedule(room);
      broadcastTimer(room, { reason: action, prev, by: { id: me.id, name: me.name } });
    });

    socket.on('timer-settings', (payload) => {
      if (!room || !me || !limiter.allow('timer')) return;
      const prev = { phase: room.timer.phase, phaseId: room.timer.phaseId };
      room.timer.updateSettings(payload, Date.now());
      registry.schedule(room);
      broadcastTimer(room, { reason: 'settings', prev, by: { id: me.id, name: me.name } });
    });

    socket.on('chat', (payload) => {
      if (!room || !me) return;
      if (!limiter.allow('chat')) {
        socket.emit('notice', { key: 'chatTooFast' });
        return;
      }
      const text = cleanText(payload?.text, LIMITS.chat);
      if (!text) return;
      const message = {
        id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
        from: me.id,
        name: me.name,
        text,
        ts: Date.now(),
      };
      room.addChat(message);
      io.to(room.id).emit('chat', message);
    });

    socket.on('celebrate', (payload) => {
      if (!room || !me || !limiter.allow('celebrate')) return;
      if (!CELEBRATIONS.includes(payload?.kind)) return;
      socket.to(room.id).emit('celebrate', { from: me.id, name: me.name, kind: payload.kind });
    });

    socket.on('disconnect', leave);
  });

  const close = () =>
    new Promise((resolve) => {
      registry.closeAll();
      io.close(() => resolve());
    });

  return { app, httpServer, io, registry, config, ice, close };
}

export async function startServer({ port = Number(process.env.PORT) || 3000, host, env, fetch } = {}) {
  const server = createStudyroomServer({ env, fetch });
  await new Promise((resolve) => server.httpServer.listen(port, host, resolve));
  return server;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) {
  const server = await startServer();
  const { port } = server.httpServer.address();
  console.log(`Studyroom is running at http://localhost:${port}`);
  console.log(server.ice.describe());
  const shutdown = () => server.close().then(() => process.exit(0));
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
