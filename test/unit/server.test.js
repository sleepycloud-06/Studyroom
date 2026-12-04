import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { io as connect } from 'socket.io-client';
import { startServer } from '../../server/index.js';

let server;
let url;
const sockets = [];

before(async () => {
  // TIME_SCALE=600: one timer "minute" lasts 100 ms.
  server = await startServer({ port: 0, host: '127.0.0.1', env: { TIME_SCALE: '600' } });
  url = `http://127.0.0.1:${server.httpServer.address().port}`;
});

after(async () => {
  for (const s of sockets) s.disconnect();
  await server.close();
});

function client() {
  const socket = connect(url, { transports: ['websocket'], forceNew: true, reconnection: false });
  sockets.push(socket);
  return socket;
}

const join = (socket, payload) => new Promise((resolve) => socket.emit('join', payload, resolve));
const once = (socket, event) => new Promise((resolve) => socket.once(event, resolve));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function waitFor(socket, event, predicate, timeoutMs = 3000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, handler);
      reject(new Error(`timed out waiting for ${event}`));
    }, timeoutMs);
    function handler(payload) {
      if (!predicate(payload)) return;
      clearTimeout(timer);
      socket.off(event, handler);
      resolve(payload);
    }
    socket.on(event, handler);
  });
}

test('config endpoint returns the time scale but no STUN/TURN servers', async () => {
  const res = await fetch(`${url}/api/config`);
  const config = await res.json();
  assert.equal(config.minuteMs, 100);
  assert.equal(config.iceServers, undefined, 'TURN logins are only for people in a room');
  assert.match(res.headers.get('content-security-policy'), /default-src 'self'/);
});

test('joining hands out STUN/TURN servers, and people in a room can ask for fresh ones', async () => {
  const s = client();
  const early = await new Promise((resolve) => s.emit('ice-servers', {}, resolve));
  assert.equal(early.ok, false, 'not before joining');

  const ack = await join(s, { room: 'ice-room', name: 'Ice' });
  assert.ok(ack.config.iceServers.length > 0);
  assert.equal(ack.config.iceTransportPolicy, 'all');
  assert.equal(ack.config.iceRefreshMs, null, 'plain STUN never needs refreshing');

  const fresh = await new Promise((resolve) => s.emit('ice-servers', {}, resolve));
  assert.equal(fresh.ok, true);
  assert.deepEqual(fresh.iceServers, ack.config.iceServers);
});

test('with Cloudflare TURN set up, people get its short-lived logins', async () => {
  let calls = 0;
  const fakeFetch = async () => {
    calls += 1;
    return {
      ok: true,
      status: 201,
      json: async () => ({ iceServers: [{ urls: ['turn:turn.cloudflare.com:3478?transport=udp'], username: 'cf-user', credential: 'cf-pass' }] }),
    };
  };
  const turnServer = await startServer({
    port: 0,
    host: '127.0.0.1',
    env: { CLOUDFLARE_TURN_KEY_ID: 'k', CLOUDFLARE_TURN_API_TOKEN: 't', TURN_TTL_SECONDS: '3600' },
    fetch: fakeFetch,
  });
  const s = connect(`http://127.0.0.1:${turnServer.httpServer.address().port}`, { transports: ['websocket'], forceNew: true, reconnection: false });
  try {
    const ack = await join(s, { room: 'relay-room', name: 'R' });
    const relay = ack.config.iceServers.find((server) => server.username === 'cf-user');
    assert.ok(relay, 'TURN login included');
    assert.ok(ack.config.iceRefreshMs > 0 && ack.config.iceRefreshMs <= 1800_000);
    assert.equal(calls, 1, 'fetched once at startup, then cached');
    assert.match(turnServer.ice.describe(), /Cloudflare/);
  } finally {
    s.disconnect();
    await turnServer.close();
  }
});

test('people in a room see each other, their changes, signals and chat', async () => {
  const room = 'test-room-one';
  const alice = client();
  const ackA = await join(alice, { room, name: 'Alice' });
  assert.equal(ackA.ok, true);
  assert.equal(ackA.participants.length, 1);
  assert.equal(ackA.participants[0].micOn, false, 'mic is off unless asked');

  const bob = client();
  const joined = once(alice, 'participant-joined');
  const ackB = await join(bob, { room, name: '  Bob\n ', micOn: true, camOn: true });
  assert.equal(ackB.participants.length, 2);
  const bobInfo = await joined;
  assert.equal(bobInfo.name, 'Bob');
  assert.equal(bobInfo.micOn, true);

  const updated = once(alice, 'participant-updated');
  bob.emit('update', { goal: '  Chapter\t4  problems ', status: 'brb', isAdmin: true });
  const { id, patch } = await updated;
  assert.equal(id, ackB.selfId);
  assert.deepEqual(patch, { goal: 'Chapter 4 problems', status: 'brb' });

  const signal = once(bob, 'signal');
  alice.emit('signal', { to: ackB.selfId, data: { type: 'candidate', candidate: { candidate: 'x' } } });
  assert.deepEqual(await signal, { from: ackA.selfId, data: { type: 'candidate', candidate: { candidate: 'x' } } });

  const chatAtAlice = once(alice, 'chat');
  const chatAtBob = once(bob, 'chat');
  bob.emit('chat', { text: '  hello   everyone  ' });
  const [m1, m2] = await Promise.all([chatAtAlice, chatAtBob]);
  assert.equal(m1.text, 'hello everyone');
  assert.equal(m1.name, 'Bob');
  assert.equal(m2.id, m1.id);

  const left = once(alice, 'participant-left');
  bob.disconnect();
  assert.equal((await left).id, ackB.selfId);
});

test('signals never reach people in another room', async () => {
  const a = client();
  const ackA = await join(a, { room: 'room-alpha', name: 'A' });
  const c = client();
  const ackC = await join(c, { room: 'room-beta', name: 'C' });
  let leaked = false;
  c.on('signal', () => {
    leaked = true;
  });
  a.emit('signal', { to: ackC.selfId, data: { type: 'candidate' } });
  await sleep(200);
  assert.equal(leaked, false);
  assert.ok(ackA.ok);
});

test('the shared timer is the same for everyone and moves on by itself', async () => {
  const room = 'timer-room';
  const a = client();
  const b = client();
  await join(a, { room, name: 'A' });
  await join(b, { room, name: 'B' });

  const settingsSeen = waitFor(b, 'timer', (p) => p.reason === 'settings');
  a.emit('timer-settings', { focusMin: 1, shortBreakMin: 1 });
  const settings = await settingsSeen;
  assert.equal(settings.timer.settings.focusMin, 1);
  assert.equal(settings.by.name, 'A');

  const startedAtB = waitFor(b, 'timer', (p) => p.reason === 'start');
  a.emit('timer-action', { action: 'start' });
  const started = await startedAtB;
  assert.equal(started.timer.phase, 'focus');
  assert.equal(started.timer.running, true);

  const completed = await waitFor(b, 'timer', (p) => p.reason === 'complete');
  assert.equal(completed.prev.phase, 'focus');
  assert.equal(completed.prev.phaseId, started.timer.phaseId);
  assert.equal(completed.timer.phase, 'shortBreak');
  assert.equal(completed.timer.completedFocus, 1);

  const reset = waitFor(a, 'timer', (p) => p.reason === 'reset');
  b.emit('timer-action', { action: 'reset' });
  assert.equal((await reset).timer.phase, 'idle');

  const before = a.listeners('timer').length;
  a.emit('timer-action', { action: 'explode' });
  await sleep(100);
  assert.equal(a.listeners('timer').length, before);
});

test('bad room codes and full rooms are refused', async () => {
  const s = client();
  assert.deepEqual(await join(s, { room: 'Not A Room!' }), { ok: false, error: 'bad-room' });

  const room = 'full-room';
  for (let i = 0; i < 8; i += 1) {
    const ack = await join(client(), { room, name: `P${i}` });
    assert.equal(ack.ok, true, `person ${i + 1} gets in`);
  }
  assert.deepEqual(await join(client(), { room, name: 'Late' }), { ok: false, error: 'room-full' });
});

test('chat is rate limited', async () => {
  const s = client();
  await join(s, { room: 'chatty-room', name: 'Chatty' });
  let messages = 0;
  s.on('chat', () => {
    messages += 1;
  });
  const notice = once(s, 'notice');
  for (let i = 0; i < 9; i += 1) s.emit('chat', { text: `message ${i}` });
  assert.deepEqual(await notice, { key: 'chatTooFast' });
  await sleep(100);
  assert.equal(messages, 8);
});
