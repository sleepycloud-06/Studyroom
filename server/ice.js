// STUN/TURN servers ("ICE servers") that browsers use to find a route to
// each other.
//
// STUN only tells a browser its own public address. That's enough when the
// networks on both sides allow a direct connection (two devices on the same
// Wi-Fi always work), but many home, school, office and mobile networks
// block direct connections from outside. Then the video has to go through a
// TURN relay server. Without one, people on such networks can join the room
// but never see or hear each other.
//
// Set up a relay with environment variables (the first one found wins):
//   ICE_SERVERS_JSON                                   full iceServers array, used as is
//   CLOUDFLARE_TURN_KEY_ID + CLOUDFLARE_TURN_API_TOKEN Cloudflare Realtime TURN
//   METERED_DOMAIN + METERED_API_KEY                   Metered (metered.ca)
//   TURN_URLS + TURN_SECRET                            your own coturn with use-auth-secret
//   TURN_URLS + TURN_USERNAME + TURN_CREDENTIAL        any TURN server with a fixed login
// STUN_URLS replaces the default public STUN servers.
//
// Cloudflare and TURN_SECRET hand out logins that expire on their own, so one
// that leaks stops working. They are fetched (or generated) here, cached and
// renewed in the background, so joining a room doesn't wait for them.

import { createHmac } from 'node:crypto';

export const DEFAULT_STUN_URLS = ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'];

const DEFAULT_TTL_S = 6 * 3600;
const MIN_TTL_S = 600;
const MAX_TTL_S = 48 * 3600; // Cloudflare's limit
const FETCH_TIMEOUT_MS = 5000;
const RETRY_AFTER_ERROR_MS = 60_000;
const METERED_RECHECK_MS = 3600_000; // Metered logins don't expire unless you set one; look again hourly
const ICE_URL = /^(stun|turn|turns):[^\s]+$/i;
// Browsers can't use port 53, and waiting for it to time out slows connecting down.
const PORT_53 = /:53(\?|$)/;

const split = (value) =>
  String(value ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

/** Keep only well-formed iceServers entries (urls as an array of stun:/turn:/turns: strings). */
export function cleanIceServers(list) {
  if (!Array.isArray(list)) return [];
  const servers = [];
  for (const entry of list) {
    if (!entry || typeof entry !== 'object') continue;
    const raw = Array.isArray(entry.urls) ? entry.urls : [entry.urls ?? entry.url];
    const urls = raw.filter((url) => typeof url === 'string' && ICE_URL.test(url) && !PORT_53.test(url));
    if (urls.length === 0) continue;
    const server = { urls };
    if (typeof entry.username === 'string') server.username = entry.username;
    if (typeof entry.credential === 'string') server.credential = entry.credential;
    servers.push(server);
  }
  return servers;
}

/** True if any of the servers is a TURN relay. */
export function hasTurn(servers) {
  return servers.some((server) => server.urls.some((url) => /^turns?:/i.test(url)));
}

/** Put the STUN servers first and drop STUN addresses the relay provider already lists. */
function combine(stun, relay) {
  const listed = new Set(relay.flatMap((server) => server.urls));
  const extra = stun.map((server) => ({ ...server, urls: server.urls.filter((url) => !listed.has(url)) }));
  return [...extra.filter((server) => server.urls.length > 0), ...relay];
}

function ttlFromEnv(env) {
  const value = Math.round(Number(env.TURN_TTL_SECONDS));
  if (!Number.isFinite(value) || value <= 0) return DEFAULT_TTL_S;
  return Math.min(MAX_TTL_S, Math.max(MIN_TTL_S, value));
}

async function readJson(response, provider) {
  if (!response.ok) throw new Error(`${provider} answered HTTP ${response.status}`);
  try {
    return await response.json();
  } catch {
    throw new Error(`${provider} sent something that isn't JSON`);
  }
}

/** coturn's "TURN REST API": the login is an expiry time, signed with the shared secret. */
export function coturnLogin(secret, ttlSeconds, nowMs) {
  const expiresAt = Math.floor(nowMs / 1000) + ttlSeconds;
  const username = `${expiresAt}:studyroom`;
  const credential = createHmac('sha1', secret).update(username).digest('base64');
  return { username, credential, expiresAt: expiresAt * 1000 };
}

/** Work out which relay is configured. */
function pickSource(env, ttl) {
  if (env.ICE_SERVERS_JSON) {
    let parsed = null;
    try {
      parsed = JSON.parse(env.ICE_SERVERS_JSON);
    } catch {
      // reported below
    }
    const servers = cleanIceServers(parsed);
    if (servers.length > 0) return { kind: 'json', label: 'ICE_SERVERS_JSON', servers, replacesStun: true };
    return { kind: 'invalid', label: 'ICE_SERVERS_JSON', problem: 'ICE_SERVERS_JSON is not a valid iceServers array' };
  }

  if (env.CLOUDFLARE_TURN_KEY_ID || env.CLOUDFLARE_TURN_API_TOKEN) {
    const keyId = String(env.CLOUDFLARE_TURN_KEY_ID || '').trim();
    const token = String(env.CLOUDFLARE_TURN_API_TOKEN || '').trim();
    if (!keyId || !token) {
      return { kind: 'invalid', label: 'Cloudflare', problem: 'set both CLOUDFLARE_TURN_KEY_ID and CLOUDFLARE_TURN_API_TOKEN' };
    }
    return {
      kind: 'cloudflare',
      label: 'Cloudflare Realtime TURN',
      async load({ fetch, now }) {
        const url = `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(keyId)}/credentials/generate-ice-servers`;
        const response = await fetch(url, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ ttl }),
          signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        });
        const data = await readJson(response, 'Cloudflare');
        // The current endpoint returns a list; an older one returned a single object.
        const list = Array.isArray(data?.iceServers) ? data.iceServers : [data?.iceServers];
        const servers = cleanIceServers(list);
        if (!hasTurn(servers)) throw new Error('Cloudflare sent no TURN servers');
        return { servers, expiresAt: now + ttl * 1000 };
      },
    };
  }

  if (env.METERED_DOMAIN || env.METERED_API_KEY) {
    const apiKey = String(env.METERED_API_KEY || '').trim();
    let host = String(env.METERED_DOMAIN || '')
      .trim()
      .replace(/^https?:\/\//i, '')
      .replace(/\/.*$/, '')
      .toLowerCase();
    if (host && !host.includes('.')) host = `${host}.metered.live`;
    if (!apiKey || !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host)) {
      return { kind: 'invalid', label: 'Metered', problem: 'set METERED_DOMAIN (like yourapp.metered.live) and METERED_API_KEY' };
    }
    return {
      kind: 'metered',
      label: 'Metered TURN',
      async load({ fetch }) {
        const url = `https://${host}/api/v1/turn/credentials?apiKey=${encodeURIComponent(apiKey)}`;
        const response = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
        const data = await readJson(response, 'Metered');
        const servers = cleanIceServers(data);
        if (!hasTurn(servers)) throw new Error('Metered sent no TURN servers');
        return { servers, expiresAt: null, recheckMs: METERED_RECHECK_MS };
      },
    };
  }

  if (env.TURN_URLS) {
    const urls = split(env.TURN_URLS).filter((url) => ICE_URL.test(url));
    if (urls.length === 0) return { kind: 'invalid', label: 'TURN_URLS', problem: 'TURN_URLS has no turn: or turns: addresses' };
    if (env.TURN_SECRET) {
      const secret = String(env.TURN_SECRET);
      return {
        kind: 'secret',
        label: 'TURN server (shared secret)',
        async load({ now }) {
          const { username, credential, expiresAt } = coturnLogin(secret, ttl, now);
          return { servers: [{ urls, username, credential }], expiresAt };
        },
      };
    }
    const server = { urls, username: String(env.TURN_USERNAME || ''), credential: String(env.TURN_CREDENTIAL || '') };
    return { kind: 'static', label: 'TURN server (fixed login)', servers: [server] };
  }

  return { kind: 'none', label: 'none', servers: [] };
}

/**
 * Hands out the ICE servers for browsers. get() never throws: if a relay
 * provider can't be reached, it falls back to STUN only and tries again a
 * minute later.
 */
export class IceServers {
  /**
   * @param {Record<string, string|undefined>} env
   * @param {object} [options]
   * @param {typeof fetch} [options.fetch]
   * @param {() => number} [options.now]
   * @param {{ warn: (message: string) => void }} [options.log]
   */
  constructor(env = process.env, { fetch = globalThis.fetch, now = Date.now, log = console } = {}) {
    this.fetch = fetch;
    this.now = now;
    this.log = log;
    this.ttl = ttlFromEnv(env);
    this.transportPolicy = String(env.ICE_TRANSPORT_POLICY || '').toLowerCase() === 'relay' ? 'relay' : 'all';
    const stunUrls = env.STUN_URLS === undefined ? DEFAULT_STUN_URLS : split(env.STUN_URLS);
    this.stun = cleanIceServers(stunUrls.length ? [{ urls: stunUrls }] : []);
    this.source = pickSource(env, this.ttl);
    this.cache = null; // { iceServers, expiresAt, refreshAt }
    this.pending = null;
    this.failedAt = 0;

    if (this.source.kind === 'invalid') this.log.warn(`TURN is not set up correctly: ${this.source.problem}.`);
    if (this.source.servers) {
      const servers = this.source.replacesStun ? this.source.servers : combine(this.stun, this.source.servers);
      this.cache = { iceServers: servers, expiresAt: null, refreshAt: Infinity };
    }
  }

  /** Whether browsers will be given a relay. */
  get relayConfigured() {
    if (this.source.servers) return hasTurn(this.source.servers);
    return typeof this.source.load === 'function';
  }

  /** One line for the server log. */
  describe() {
    const { kind, label, problem } = this.source;
    if (kind === 'invalid') return `Video relay (TURN): not working (${problem}). See README, "TURN".`;
    if (!this.relayConfigured) {
      return 'Video relay (TURN): not set up. People on different networks may not be able to see or hear each other. See README, "TURN".';
    }
    const expiry = kind === 'cloudflare' || kind === 'secret' ? `, logins expire after ${Math.round(this.ttl / 360) / 10} h` : '';
    const forced = this.transportPolicy === 'relay' ? ' All video is forced through the relay (ICE_TRANSPORT_POLICY=relay).' : '';
    return `Video relay (TURN): ${label}${expiry}.${forced}`;
  }

  fallback() {
    return { iceServers: this.stun, expiresAt: null };
  }

  /** @returns {Promise<{ iceServers: object[], expiresAt: number|null }>} */
  async get() {
    const now = this.now();
    const usable = (entry) => entry && (entry.expiresAt === null || now < entry.expiresAt - 60_000);
    if (this.cache && now < this.cache.refreshAt) return this.cache;
    if (usable(this.cache)) {
      this.refresh(); // still valid for a while: renew in the background
      return this.cache;
    }
    if (typeof this.source.load !== 'function') return this.cache ?? this.fallback();
    await this.refresh();
    return usable(this.cache) ? this.cache : this.fallback();
  }

  /** Fetch new logins (at most one request at a time, and not again right after a failure). */
  refresh() {
    if (typeof this.source.load !== 'function') return Promise.resolve();
    if (this.pending) return this.pending;
    if (this.failedAt && this.now() - this.failedAt < RETRY_AFTER_ERROR_MS) return Promise.resolve();
    this.pending = (async () => {
      try {
        const { servers, expiresAt, recheckMs } = await this.source.load({ fetch: this.fetch, now: this.now() });
        const now = this.now();
        this.cache = {
          iceServers: combine(this.stun, servers),
          expiresAt,
          // Renew halfway through, so every login handed out still has a good while left.
          refreshAt: expiresAt ? now + (expiresAt - now) / 2 : now + recheckMs,
        };
        this.failedAt = 0;
      } catch (error) {
        this.failedAt = this.now();
        const cause = error?.cause?.code ? `: ${error.cause.code}` : '';
        const reason = error?.name === 'TimeoutError' ? 'no answer within 5 seconds' : `${error?.message || 'unknown error'}${cause}`;
        this.log.warn(`Could not get TURN logins from ${this.source.label} (${reason}). Trying again in a minute.`);
      } finally {
        this.pending = null;
      }
    })();
    return this.pending;
  }

  /** What a browser needs: the servers, and when to ask for new ones (null = never). */
  async forClient() {
    const { iceServers, expiresAt } = await this.get();
    let refreshInMs = null;
    if (expiresAt) {
      const left = expiresAt - this.now();
      refreshInMs = Math.max(60_000, Math.min(left / 2, left - 5 * 60_000));
    }
    return { iceServers, iceTransportPolicy: this.transportPolicy, iceRefreshMs: refreshInMs };
  }
}
