import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { test } from 'node:test';
import { DEFAULT_STUN_URLS, IceServers, cleanIceServers, coturnLogin } from '../../server/ice.js';

const HOUR = 3600_000;

/** A fake clock and log for IceServers. */
function setup(env, { responses = [] } = {}) {
  const clock = { now: 1_000_000_000_000 };
  const warnings = [];
  const requests = [];
  const queue = [...responses];
  const fetch = async (url, options = {}) => {
    requests.push({ url, options });
    const next = queue.length > 1 ? queue.shift() : queue[0];
    if (!next) throw new Error('no fake response left');
    if (next instanceof Error) throw next;
    return {
      ok: next.status >= 200 && next.status < 300,
      status: next.status,
      json: async () => next.body,
    };
  };
  const ice = new IceServers(env, { fetch, now: () => clock.now, log: { warn: (m) => warnings.push(m) } });
  return { ice, clock, warnings, requests };
}

const cloudflareEnv = { CLOUDFLARE_TURN_KEY_ID: 'key123', CLOUDFLARE_TURN_API_TOKEN: 'secret-token' };
const cloudflareBody = {
  iceServers: [
    { urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.cloudflare.com:53'] },
    {
      urls: [
        'turn:turn.cloudflare.com:3478?transport=udp',
        'turn:turn.cloudflare.com:53?transport=udp',
        'turn:turn.cloudflare.com:3478?transport=tcp',
        'turns:turn.cloudflare.com:5349?transport=tcp',
        'turns:turn.cloudflare.com:443?transport=tcp',
      ],
      username: 'user1',
      credential: 'pass1',
    },
  ],
};

test('without settings, browsers get the public STUN servers and no relay', async () => {
  const { ice } = setup({});
  const network = await ice.forClient();
  assert.deepEqual(network.iceServers, [{ urls: DEFAULT_STUN_URLS }]);
  assert.equal(network.iceTransportPolicy, 'all');
  assert.equal(network.iceRefreshMs, null);
  assert.equal(ice.relayConfigured, false);
  assert.match(ice.describe(), /not set up/);
});

test('STUN_URLS replaces the default STUN servers, and an empty value removes them', async () => {
  assert.deepEqual((await setup({ STUN_URLS: 'stun:a.example:3478, stun:b.example:19302' }).ice.get()).iceServers, [
    { urls: ['stun:a.example:3478', 'stun:b.example:19302'] },
  ]);
  assert.deepEqual((await setup({ STUN_URLS: '' }).ice.get()).iceServers, []);
});

test('a TURN server with a fixed login is added after STUN', async () => {
  const { ice } = setup({ TURN_URLS: 'turn:t.example:3478,turns:t.example:443', TURN_USERNAME: 'u', TURN_CREDENTIAL: 'p' });
  const { iceServers, expiresAt } = await ice.get();
  assert.deepEqual(iceServers[1], { urls: ['turn:t.example:3478', 'turns:t.example:443'], username: 'u', credential: 'p' });
  assert.equal(expiresAt, null);
  assert.equal(ice.relayConfigured, true);
  assert.match(ice.describe(), /fixed login/);
});

test('ICE_SERVERS_JSON is used as is; a broken value falls back to STUN with a warning', async () => {
  const servers = [{ urls: 'turn:x.example:3478', username: 'a', credential: 'b' }];
  const good = setup({ ICE_SERVERS_JSON: JSON.stringify(servers) });
  assert.deepEqual((await good.ice.get()).iceServers, [{ urls: ['turn:x.example:3478'], username: 'a', credential: 'b' }]);

  const bad = setup({ ICE_SERVERS_JSON: '{not json' });
  assert.deepEqual((await bad.ice.get()).iceServers, [{ urls: DEFAULT_STUN_URLS }]);
  assert.match(bad.warnings[0], /ICE_SERVERS_JSON/);
  assert.match(bad.ice.describe(), /not working/);
});

test('cleanIceServers drops malformed entries, unknown schemes and port 53', () => {
  const cleaned = cleanIceServers([
    null,
    { urls: [] },
    { urls: 'http://example.com' },
    { url: 'stun:legacy.example:3478' },
    { urls: ['turn:ok.example:3478', 'turn:ok.example:53?transport=udp', 42], username: 'u', credential: 7 },
  ]);
  assert.deepEqual(cleaned, [{ urls: ['stun:legacy.example:3478'] }, { urls: ['turn:ok.example:3478'], username: 'u' }]);
  assert.deepEqual(cleanIceServers('nope'), []);
});

test('TURN_SECRET makes coturn logins that expire', async () => {
  const { ice, clock } = setup({ TURN_URLS: 'turn:coturn.example:3478', TURN_SECRET: 's3cret', TURN_TTL_SECONDS: '3600' });
  const network = await ice.forClient();
  const relay = network.iceServers.at(-1);
  const expiry = Math.floor(clock.now / 1000) + 3600;
  assert.equal(relay.username, `${expiry}:studyroom`);
  assert.equal(relay.credential, createHmac('sha1', 's3cret').update(relay.username).digest('base64'));
  assert.equal(network.iceRefreshMs, HOUR / 2);
  assert.deepEqual(coturnLogin('s3cret', 3600, clock.now).username, relay.username);
});

test('Cloudflare: asks for short-lived logins, drops port 53 and caches them', async () => {
  const { ice, requests, clock } = setup({ ...cloudflareEnv, TURN_TTL_SECONDS: '7200' }, { responses: [{ status: 201, body: cloudflareBody }] });
  const network = await ice.forClient();

  assert.equal(requests.length, 1);
  const { url, options } = requests[0];
  assert.equal(url, 'https://rtc.live.cloudflare.com/v1/turn/keys/key123/credentials/generate-ice-servers');
  assert.equal(options.method, 'POST');
  assert.equal(options.headers.Authorization, 'Bearer secret-token');
  assert.deepEqual(JSON.parse(options.body), { ttl: 7200 });

  const urls = network.iceServers.flatMap((s) => s.urls);
  assert.ok(!urls.some((u) => /:53(\?|$)/.test(u)), 'port 53 should be filtered out');
  assert.equal(urls.filter((u) => u === 'stun:stun.cloudflare.com:3478').length, 1, 'no duplicate STUN address');
  assert.ok(urls.includes('stun:stun.l.google.com:19302'));
  assert.equal(network.iceServers.at(-1).username, 'user1');
  assert.equal(network.iceRefreshMs, HOUR, 'logins last 2 h, so browsers ask again after 1 h');
  assert.equal(ice.relayConfigured, true);
  assert.match(ice.describe(), /Cloudflare/);

  clock.now += HOUR / 4;
  await ice.get();
  assert.equal(requests.length, 1, 'still fresh, no new request');
});

test('Cloudflare: renews in the background halfway through, falls back to STUN once expired', async () => {
  const { ice, requests, clock, warnings } = setup(
    { ...cloudflareEnv, TURN_TTL_SECONDS: '7200' },
    { responses: [{ status: 201, body: cloudflareBody }, { status: 500, body: {} }] },
  );
  await ice.get();
  clock.now += HOUR + 1000; // past halfway: the cached login is returned right away and renewal starts
  const halfway = await ice.get();
  assert.equal(halfway.iceServers.at(-1).username, 'user1');
  await ice.pending;
  assert.equal(requests.length, 2);
  assert.match(warnings.at(-1), /HTTP 500/);
  assert.ok(!warnings.join(' ').includes('secret-token'), 'the token must never be logged');

  clock.now += 30_000;
  await ice.get();
  assert.equal(requests.length, 2, 'no retry within a minute of a failure');

  clock.now += HOUR; // expired, and Cloudflare still fails
  const expired = await ice.get();
  assert.equal(requests.length, 3);
  assert.deepEqual(expired.iceServers, [{ urls: DEFAULT_STUN_URLS }]);
});

test('Cloudflare: accepts the older single-object answer and reports timeouts', async () => {
  const single = { iceServers: { urls: ['turn:turn.cloudflare.com:3478?transport=udp'], username: 'u', credential: 'c' } };
  const ok = setup(cloudflareEnv, { responses: [{ status: 201, body: single }] });
  assert.equal((await ok.ice.get()).iceServers.at(-1).username, 'u');

  const timeout = Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' });
  const slow = setup(cloudflareEnv, { responses: [timeout] });
  assert.deepEqual((await slow.ice.get()).iceServers, [{ urls: DEFAULT_STUN_URLS }]);
  assert.match(slow.warnings[0], /no answer within 5 seconds/);
});

test('Cloudflare: half a configuration is reported, not used', async () => {
  const { ice, warnings, requests } = setup({ CLOUDFLARE_TURN_KEY_ID: 'key123' });
  assert.deepEqual((await ice.get()).iceServers, [{ urls: DEFAULT_STUN_URLS }]);
  assert.equal(requests.length, 0);
  assert.match(warnings[0], /CLOUDFLARE_TURN_API_TOKEN/);
});

test('Metered: fetches the app\'s logins and checks again hourly', async () => {
  const body = [
    { urls: 'stun:stun.relay.metered.ca:80' },
    { urls: 'turn:global.relay.metered.ca:80', username: 'm', credential: 'k' },
    { urls: 'turns:global.relay.metered.ca:443?transport=tcp', username: 'm', credential: 'k' },
  ];
  const { ice, requests, clock } = setup({ METERED_DOMAIN: 'myapp', METERED_API_KEY: 'abc 123' }, { responses: [{ status: 200, body }] });
  const network = await ice.forClient();
  assert.equal(requests[0].url, 'https://myapp.metered.live/api/v1/turn/credentials?apiKey=abc%20123');
  assert.equal(network.iceServers.filter((s) => s.username === 'm').length, 2);
  assert.equal(network.iceRefreshMs, null, 'Metered logins do not expire');

  clock.now += HOUR + 1;
  await ice.get();
  await ice.pending;
  assert.equal(requests.length, 2);
});

test('ICE_TRANSPORT_POLICY=relay forces the relay; TURN_TTL_SECONDS is kept within limits', async () => {
  const { ice } = setup({ ICE_TRANSPORT_POLICY: 'relay', TURN_URLS: 'turn:t.example:3478', TURN_SECRET: 'x', TURN_TTL_SECONDS: '999999' });
  assert.equal((await ice.forClient()).iceTransportPolicy, 'relay');
  assert.equal(ice.ttl, 48 * 3600);
  assert.match(ice.describe(), /forced through the relay/);
  assert.equal(setup({ TURN_TTL_SECONDS: '5' }).ice.ttl, 600);
});
