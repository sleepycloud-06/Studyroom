// The "Connection check" dialog. It tests whether this browser can reach
// the STUN and TURN servers, and shows how the video connection to each
// person runs: directly, through the relay, or not at all. The results can
// be copied, so someone can send them to whoever runs the site.

import { t } from './i18n.js';
import { $, el, toast } from './ui.js';

const PROBE_TIMEOUT_MS = 8000;

const isRelayUrl = (url) => /^turns?:/i.test(url);

/** True if the servers include a TURN relay. */
export function hasRelay(iceServers) {
  return (iceServers ?? []).some((server) => [].concat(server.urls ?? []).some(isRelayUrl));
}

/**
 * Ask the browser for its network candidates using these servers, which
 * shows what works from here: host (local network only), srflx (public
 * address from STUN) and relay (a TURN relay accepted our login).
 */
export async function probeNetwork(iceServers, timeoutMs = PROBE_TIMEOUT_MS) {
  const found = { host: false, srflx: false, relay: false };
  let pc;
  try {
    pc = new RTCPeerConnection({ iceServers });
  } catch {
    return found;
  }
  const wantRelay = hasRelay(iceServers);
  try {
    pc.createDataChannel('probe');
    const done = new Promise((resolve) => {
      const timer = setTimeout(resolve, timeoutMs);
      pc.addEventListener('icecandidate', ({ candidate }) => {
        if (candidate) {
          const type = candidate.type || /\btyp (\w+)/.exec(candidate.candidate)?.[1];
          if (type in found) found[type] = true;
        }
        // Stop at the end of the list, or once there's nothing more to learn.
        if (!candidate || (found.srflx && (found.relay || !wantRelay))) {
          clearTimeout(timer);
          resolve();
        }
      });
    });
    await pc.setLocalDescription(await pc.createOffer());
    await done;
  } catch {
    // Report whatever was found.
  } finally {
    pc.close();
  }
  return found;
}

let openRun = null; // aborts the open dialog's listeners

/**
 * @param {object} room
 * @param {() => RTCIceServer[]} room.getIceServers
 * @param {() => boolean} room.isServerConnected
 * @param {() => { id: string, name: string, state: string, slow: boolean }[]} room.getPeers
 * @param {(id: string) => Promise<{ route: string|null, rttMs: number|null }|null>} room.routeInfo
 */
export function openNetCheck(room) {
  const dialog = $('#net-dialog');
  if (!dialog || dialog.open) return;
  openRun?.abort();
  const ac = new AbortController();
  openRun = ac;
  const { signal } = ac;
  let runId = 0;
  let report = '';

  const row = (status, text, detail) =>
    el(
      'li',
      { className: status },
      el('span', { className: `net-mark ${status}`, textContent: { ok: '✓', bad: '✕', warn: '!', wait: '…' }[status] }),
      el('span', { className: 'net-text' }, text, detail ? el('span', { className: 'net-detail', textContent: ` · ${detail}` }) : null),
    );

  const peerStatus = (peer, info) => {
    if (peer.state === 'connected' || info?.route) {
      const relayed = info?.route === 'relay';
      const detail = info?.rttMs !== null && info?.rttMs !== undefined ? `${info.rttMs} ms` : '';
      return { status: relayed ? 'warn' : 'ok', text: t(relayed ? 'net.peer.relay' : 'net.peer.direct'), detail, route: info?.route ?? 'direct' };
    }
    if (peer.state === 'failed' || peer.slow) return { status: 'bad', text: t('net.peer.failed'), detail: '', route: 'failed' };
    return { status: 'wait', text: t('net.peer.connecting'), detail: '', route: 'connecting' };
  };

  const run = async () => {
    runId += 1;
    const id = runId;
    const servers = room.getIceServers();
    const relayConfigured = hasRelay(servers);
    const serverOk = room.isServerConnected();
    const peers = room.getPeers();

    const local = $('#net-local');
    const people = $('#net-peers');
    const advice = $('#net-advice');
    local.replaceChildren(
      row(serverOk ? 'ok' : 'bad', t(serverOk ? 'net.server.ok' : 'net.server.bad')),
      row('wait', t('net.testing')),
    );
    people.replaceChildren(...(peers.length ? peers.map((p) => row('wait', p.name, t('net.testing'))) : [el('li', { className: 'empty', textContent: t('net.nobody') })]));
    advice.hidden = true;
    $('#net-again').disabled = true;

    const [probe, infos] = await Promise.all([probeNetwork(servers), Promise.all(peers.map((p) => room.routeInfo(p.id).catch(() => null)))]);
    if (id !== runId || signal.aborted) return;
    $('#net-again').disabled = false;

    const stun = probe.srflx ? 'ok' : 'bad';
    const turn = !relayConfigured ? 'none' : probe.relay ? 'ok' : 'bad';
    local.replaceChildren(
      row(serverOk ? 'ok' : 'bad', t(serverOk ? 'net.server.ok' : 'net.server.bad')),
      row(stun, t(probe.srflx ? 'net.stun.ok' : 'net.stun.bad')),
      row(turn === 'ok' ? 'ok' : turn === 'none' ? 'warn' : 'bad', t(`net.turn.${turn === 'none' ? 'none' : turn}`)),
    );

    const results = peers.map((p, i) => ({ peer: p, ...peerStatus(p, infos[i]) }));
    if (results.length) people.replaceChildren(...results.map((r) => row(r.status, `${r.peer.name}: ${r.text}`, r.detail)));

    const tips = [];
    if (turn === 'none') tips.push(t('net.advice.noTurn'));
    else if (turn === 'bad') tips.push(t('net.advice.turnBlocked'));
    if (results.some((r) => r.route === 'failed')) tips.push(t('net.advice.peerFailed'));
    const allGood = tips.length === 0;
    advice.replaceChildren(...(allGood ? [t('net.advice.allGood')] : tips.map((tip) => el('p', { textContent: tip }))));
    advice.classList.toggle('good', allGood);
    advice.hidden = false;

    report = [
      `Studyroom connection check, ${new Date().toISOString()}`,
      `Browser: ${navigator.userAgent}`,
      `Room server: ${serverOk ? 'connected' : 'not connected'}`,
      `STUN: ${probe.srflx ? 'ok' : 'failed'} (local candidates: ${probe.host ? 'yes' : 'no'})`,
      `TURN: ${turn === 'none' ? 'not set up' : turn === 'ok' ? 'ok' : 'unreachable'}`,
      ...results.map((r, i) => `Peer ${i + 1}: ${r.route}${r.detail ? `, ${r.detail}` : ''}`),
    ].join('\n');
  };

  $('#net-again').addEventListener('click', run, { signal });
  $('#net-copy').addEventListener(
    'click',
    async () => {
      try {
        await navigator.clipboard.writeText(report || 'Studyroom connection check: still running');
        toast(t('net.copied'));
      } catch {
        // Clipboard blocked; the results are on screen anyway.
      }
    },
    { signal },
  );
  dialog.addEventListener('close', () => ac.abort(), { signal });

  dialog.showModal();
  run();
}

export function closeNetCheck() {
  const dialog = $('#net-dialog');
  if (dialog?.open) dialog.close();
}
