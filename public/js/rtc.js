// Direct browser-to-browser video and audio (WebRTC), one connection per
// pair of people ("mesh"). The server only passes the setup messages along.
//
// To keep negotiation simple and free of collisions, only the person who
// joined later ever sends an offer. Each connection gets one audio and one
// video slot up front; turning the camera or mic on or off just swaps the
// track in that slot, which needs no renegotiation.
//
// Browsers on different networks often can't reach each other directly.
// Then the connection only works through a TURN relay, which the server
// hands out with the other ICE servers (see server/ice.js).

const KINDS = ['audio', 'video'];
const VIDEO_MAX_BITRATE = 450_000;

export class Mesh {
  /**
   * @param {object} options
   * @param {RTCIceServer[]} options.iceServers
   * @param {RTCIceTransportPolicy} [options.iceTransportPolicy] 'relay' forces everything through TURN
   * @param {(to: string, data: object) => void} options.sendSignal
   * @param {(kind: 'audio'|'video') => MediaStreamTrack|null} options.getTrack
   * @param {(peerId: string, stream: MediaStream) => void} options.onStream
   * @param {(peerId: string, state: string) => void} options.onState
   */
  constructor({ iceServers, iceTransportPolicy = 'all', sendSignal, getTrack, onStream, onState }) {
    this.iceServers = iceServers;
    this.iceTransportPolicy = iceTransportPolicy;
    this.sendSignal = sendSignal;
    this.getTrack = getTrack;
    this.onStream = onStream;
    this.onState = onState;
    /** @type {Map<string, object>} */
    this.peers = new Map();
  }

  /** Open a connection to someone. `initiator` sends the offer. */
  connect(peerId, { initiator }) {
    const existing = this.peers.get(peerId);
    if (existing) return existing;

    const pc = new RTCPeerConnection({ iceServers: this.iceServers, iceTransportPolicy: this.iceTransportPolicy });
    const peer = {
      id: peerId,
      pc,
      initiator,
      senders: {},
      receivers: {},
      pendingCandidates: [],
      stream: new MediaStream(),
      queue: Promise.resolve(),
      restarts: 0,
      disconnectTimer: null,
      closed: false,
    };
    this.peers.set(peerId, peer);

    pc.addEventListener('icecandidate', ({ candidate }) => {
      if (candidate) this.sendSignal(peerId, { type: 'candidate', candidate: candidate.toJSON() });
    });

    pc.addEventListener('track', ({ track }) => {
      if (!peer.stream.getTracks().includes(track)) peer.stream.addTrack(track);
      this.onStream(peerId, peer.stream);
    });

    pc.addEventListener('connectionstatechange', () => this.handleState(peer));

    this.onState(peerId, 'connecting');
    if (initiator) this.enqueue(peer, () => this.sendOffer(peer));
    return peer;
  }

  enqueue(peer, task) {
    peer.queue = peer.queue.then(task).catch((error) => {
      if (!peer.closed) console.warn('WebRTC:', error);
    });
    return peer.queue;
  }

  async sendOffer(peer, { iceRestart = false } = {}) {
    const { pc } = peer;
    if (peer.closed) return;
    if (!peer.senders.audio) {
      for (const kind of KINDS) {
        const transceiver = pc.addTransceiver(kind, { direction: 'sendrecv' });
        peer.senders[kind] = transceiver.sender;
        peer.receivers[kind] = transceiver.receiver;
        await transceiver.sender.replaceTrack(this.getTrack(kind));
      }
    }
    const offer = await pc.createOffer({ iceRestart });
    await pc.setLocalDescription(offer);
    this.sendSignal(peer.id, { type: 'description', description: pc.localDescription.toJSON() });
  }

  /** Handle an offer, answer or network candidate from another person. */
  handleSignal(from, data) {
    let peer = this.peers.get(from);
    if (!peer) {
      // An offer can arrive before we heard that this person joined.
      if (data?.type !== 'description' || data.description?.type !== 'offer') return;
      peer = this.connect(from, { initiator: false });
    }
    this.enqueue(peer, () => this.processSignal(peer, data));
  }

  async processSignal(peer, data) {
    const { pc } = peer;
    if (peer.closed) return;

    if (data.type === 'candidate') {
      if (pc.remoteDescription) await pc.addIceCandidate(data.candidate).catch(() => {});
      else peer.pendingCandidates.push(data.candidate);
      return;
    }
    if (data.type !== 'description' || !data.description) return;

    const description = data.description;
    if (description.type === 'offer') {
      if (peer.initiator) return; // only the later joiner offers
      await pc.setRemoteDescription(description);
      for (const transceiver of pc.getTransceivers()) {
        const kind = transceiver.receiver.track.kind;
        if (peer.senders[kind]) continue;
        peer.senders[kind] = transceiver.sender;
        peer.receivers[kind] = transceiver.receiver;
        transceiver.direction = 'sendrecv';
        await transceiver.sender.replaceTrack(this.getTrack(kind));
      }
      await pc.setLocalDescription(await pc.createAnswer());
      this.sendSignal(peer.id, { type: 'description', description: pc.localDescription.toJSON() });
    } else if (description.type === 'answer') {
      if (pc.signalingState !== 'have-local-offer') return;
      await pc.setRemoteDescription(description);
    }

    const queued = peer.pendingCandidates.splice(0);
    for (const candidate of queued) await pc.addIceCandidate(candidate).catch(() => {});
  }

  handleState(peer) {
    const state = peer.pc.connectionState;
    this.onState(peer.id, state);
    clearTimeout(peer.disconnectTimer);
    if (state === 'connected') {
      peer.restarts = 0;
      this.limitBitrate(peer);
    } else if (state === 'failed') {
      this.restart(peer);
    } else if (state === 'disconnected') {
      // Often recovers on its own; restart if it doesn't.
      peer.disconnectTimer = setTimeout(() => {
        if (peer.pc.connectionState === 'disconnected') this.restart(peer);
      }, 5000);
    }
  }

  restart(peer) {
    if (!peer.initiator || peer.closed || peer.restarts >= 3) return;
    peer.restarts += 1;
    this.enqueue(peer, () => this.sendOffer(peer, { iceRestart: true }));
  }

  async limitBitrate(peer) {
    const sender = peer.senders.video;
    if (!sender) return;
    try {
      const params = sender.getParameters();
      if (!params.encodings || params.encodings.length === 0) params.encodings = [{}];
      params.encodings[0].maxBitrate = VIDEO_MAX_BITRATE;
      await sender.setParameters(params);
    } catch {
      // Not supported everywhere; the browser's own limits apply instead.
    }
  }

  /** Use new STUN/TURN servers (TURN logins expire) for new and existing connections. */
  setIceServers(iceServers) {
    if (!Array.isArray(iceServers)) return;
    this.iceServers = iceServers;
    for (const peer of this.peers.values()) {
      try {
        peer.pc.setConfiguration({ ...peer.pc.getConfiguration(), iceServers });
      } catch {
        // Applies to the next connection instead.
      }
    }
  }

  /**
   * How loud someone is right now, from the level the sender's browser puts
   * in every audio packet: 0 (silence) to 1 (as loud as possible), or null
   * if this browser can't tell.
   */
  audioLevel(peerId) {
    const receiver = this.peers.get(peerId)?.receivers.audio;
    if (!receiver?.getSynchronizationSources) return null;
    const sources = receiver.getSynchronizationSources();
    if (sources.length === 0) return 0; // no sound arriving
    const level = sources[0].audioLevel;
    return typeof level === 'number' ? level : null;
  }

  /**
   * How the connection to someone runs.
   * route: 'direct' | 'relay' | null (not connected), rttMs: round trip in ms.
   */
  async routeInfo(peerId) {
    const peer = this.peers.get(peerId);
    if (!peer) return null;
    const info = { state: peer.pc.connectionState, route: null, rttMs: null, protocol: null };
    try {
      const stats = await peer.pc.getStats();
      let pair = null;
      stats.forEach((report) => {
        if (report.type === 'transport' && report.selectedCandidatePairId) pair = stats.get(report.selectedCandidatePairId) ?? pair;
      });
      if (!pair) {
        stats.forEach((report) => {
          if (report.type === 'candidate-pair' && (report.selected || (report.nominated && report.state === 'succeeded'))) pair ??= report;
        });
      }
      if (pair) {
        const local = stats.get(pair.localCandidateId);
        const remote = stats.get(pair.remoteCandidateId);
        info.route = local?.candidateType === 'relay' || remote?.candidateType === 'relay' ? 'relay' : 'direct';
        info.protocol = local?.relayProtocol || local?.protocol || null;
        if (typeof pair.currentRoundTripTime === 'number') info.rttMs = Math.round(pair.currentRoundTripTime * 1000);
      }
    } catch {
      // Stats are optional.
    }
    return info;
  }

  /** Swap the camera or mic track on every connection. */
  replaceTrack(kind, track) {
    for (const peer of this.peers.values()) {
      const sender = peer.senders[kind];
      if (sender) sender.replaceTrack(track).catch(() => {});
    }
  }

  remove(peerId) {
    const peer = this.peers.get(peerId);
    if (!peer) return;
    peer.closed = true;
    clearTimeout(peer.disconnectTimer);
    peer.pc.close();
    this.peers.delete(peerId);
  }

  closeAll() {
    for (const id of [...this.peers.keys()]) this.remove(id);
  }
}
