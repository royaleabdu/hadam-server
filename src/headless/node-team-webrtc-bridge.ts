import { EventEmitter } from "node:events";
import { WebSocket } from "ws";
import {
  SIGNAL_PROTOCOL_VERSION,
  SIGNAL_TURN_REFRESH_INTERVAL_MS,
  type IceServer,
  type SignalClientMessage,
  type SignalServerMessage,
} from "@openbot/contracts/signal-protocol/messages";
import { TEAM_PROTOCOL_V2_CHANNELS } from "@openbot/contracts/team-protocol/v2";
import { encodeTeamWebRtcPayload, TeamWebRtcPayloadDecoder } from "@openbot/team-client";
import { RTCPeerConnection } from "node-datachannel/polyfill";
import { PeerConnection as NativePeerConnection } from "node-datachannel";
import { Deferred, Effect } from "effect";

export type TeamWebRtcChannel = "rpc" | "events" | "files" | "desktop";

export interface TeamWebRtcBridgeEvents {
  accountProfileChanged: [peerId: string];
  accountServersChanged: [peerId: string];
  signalReady: [peerId: string];
  signalOpen: [peerId: string];
  hostWaiting: [peerId: string, homeWatch: boolean];
  signalHeld: [peerId: string, retryInMs: number];
  signalClosed: [peerId: string, code: string, terminal: boolean];
  signalGoAway: [peerId: string, withinMs: number];
  incoming: [
    peerId: string,
    connection: {
      hostId: string;
      connectionId: string;
      sessionId: string;
      userId: string;
      membershipId: string;
      role: "owner" | "admin" | "member";
      sessionExpiresAt: number;
    },
  ];
  connected: [peerId: string, binding?: { localFingerprint: string; remoteFingerprint: string }];
  disconnected: [peerId: string];
  pathLost: [peerId: string];
  pathRestored: [peerId: string];
  data: [peerId: string, channel: TeamWebRtcChannel, data: string | ArrayBuffer];
  progress: [peerId: string];
  egressOpen: [peerId: string];
  egressClosed: [peerId: string];
  egressData: [peerId: string, data: string | ArrayBuffer];
  path: [peerId: string, path: "p2p" | "relay"];
  error: [peerId: string, code: string, message: string, terminal?: boolean];
  iceServers: [peerId: string, servers: IceServer[]];
}

interface ClientState {
  id: string;
  connectionId: string | null;
  sessionId: string;
  peerConnection: RTCPeerConnection | null;
  nativePeerConnection: InstanceType<typeof NativePeerConnection> | null;
  channels: Partial<Record<TeamWebRtcChannel, RTCDataChannel>>;
  decoders: Partial<Record<TeamWebRtcChannel, TeamWebRtcPayloadDecoder>>;
  closed: boolean;
  graceTimer: ReturnType<typeof setTimeout> | null;
  connectedEmitted: boolean;
  iceRestarts: number;
  iceRestarting: boolean;
}

interface HostState {
  id: string;
  signalUrl: string;
  token: string;
  socket: WebSocket | null;
  connectionId: string | null;
  iceServers: IceServer[];
  clients: Map<string, ClientState>;
  closed: boolean;
  turnRefreshTimer: ReturnType<typeof setTimeout> | null;
}

const DATA_CHANNEL_LOW_BYTES = 64 * 1024;
// M-03: send() menunggu drain sebelum memenuhi buffer channel (pola desktop
// team-webrtc.ts `waitForWritableChannel`): queue maks 256KB, stall 60dtk.
const DATA_CHANNEL_QUEUE_BYTES = 256 * 1024;
const CHANNEL_STALL_MS = 60_000;
const CHANNEL_DRAIN_CHECK_MS = 1_000;
const queuedBytes = new WeakMap<object, number>();

const DESKTOP_CHANNEL_LABEL = "openbot.remote-desktop.signal.v1";
// A transient ICE "disconnected" state is recoverable (mobile radio handoff,
// NAT rebinding). Wait this long for the connection to recover before treating
// it as a real teardown, and nudge it with an ICE restart.
const ICE_RECOVERY_GRACE_MS = 8_000;
// Same ceiling the desktop renderer and the shared client apply: restart a
// peer's ICE at most this many times, then drop it and let it rejoin fresh.
const ICE_RESTART_LIMIT = 10;

function channelKind(label: string): TeamWebRtcChannel | null {
  if (label === TEAM_PROTOCOL_V2_CHANNELS.rpc) return "rpc";
  if (label === TEAM_PROTOCOL_V2_CHANNELS.events) return "events";
  if (label === TEAM_PROTOCOL_V2_CHANNELS.files) return "files";
  if (label === DESKTOP_CHANNEL_LABEL) return "desktop";
  return null;
}

function sdpFingerprint(sdp: string | undefined): string | undefined {
  return sdp
    ?.match(/^a=fingerprint:sha-256\s+([^\r\n]+)$/imu)?.[1]
    ?.trim()
    .toUpperCase();
}

function iceUfrag(sdp: string | undefined): string | undefined {
  return sdp?.match(/^a=ice-ufrag:(\S+)$/mu)?.[1];
}

// M-03: tunggu buffer channel turun di bawah queue sebelum mengirim frame
// berikutnya (pola desktop `waitForWritableChannel`). Stall tanpa progres
// drain selama CHANNEL_STALL_MS -> gagal, bukan menggantung selamanya.
function waitForWritableChannel(channel: RTCDataChannel): Promise<void> {
  return new Promise<void>((resolvePromise, rejectPromise) => {
    const drained = () => (queuedBytes.get(channel) ?? 0) - channel.bufferedAmount;
    if (channel.bufferedAmount <= DATA_CHANNEL_QUEUE_BYTES) {
      resolvePromise();
      return;
    }
    let lastDrained = drained();
    let lastProgressAt = Date.now();
    const stop = (): void => {
      clearInterval(timer);
      channel.removeEventListener("bufferedamountlow", onLow);
      channel.removeEventListener("close", onGone);
      channel.removeEventListener("error", onGone);
    };
    const onLow = (): void => {
      stop();
      resolvePromise();
    };
    const onGone = (): void => {
      stop();
      rejectPromise(new Error("The data channel closed while waiting to send."));
    };
    const timer = setInterval(() => {
      const now = drained();
      if (now > lastDrained) {
        lastDrained = now;
        lastProgressAt = Date.now();
      } else if (Date.now() - lastProgressAt >= CHANNEL_STALL_MS) {
        stop();
        rejectPromise(new Error("The data channel stopped draining while sending."));
      }
    }, CHANNEL_DRAIN_CHECK_MS);
    timer.unref?.();
    channel.addEventListener("bufferedamountlow", onLow);
    channel.addEventListener("close", onGone);
    channel.addEventListener("error", onGone);
    if (channel.bufferedAmount <= channel.bufferedAmountLowThreshold) onLow();
  });
}

function sendQueuedFrame(channel: RTCDataChannel, frame: string | ArrayBuffer): void {
  const before = channel.bufferedAmount;
  if (typeof frame === "string") channel.send(frame);
  else channel.send(frame);
  queuedBytes.set(channel, (queuedBytes.get(channel) ?? 0) + channel.bufferedAmount - before);
}

function restartsIce(connection: RTCPeerConnection, offerSdp: string): boolean {
  const current = iceUfrag(connection.remoteDescription?.sdp);
  return current !== undefined && current !== iceUfrag(offerSdp);
}

function descriptionFingerprint(description: { sdp?: string } | null | undefined): string {
  const fingerprint = sdpFingerprint(description?.sdp);
  if (!fingerprint) throw new Error("The WebRTC DTLS fingerprint is unavailable.");
  return fingerprint;
}

export class NodeTeamWebRtcBridge extends EventEmitter<TeamWebRtcBridgeEvents> {
  readonly #hosts = new Map<string, HostState>();
  #stopping: Deferred.Deferred<void, Error> | null = null;

  readonly start = Effect.fn("NodeTeamWebRtcBridge.start")(function* (this: NodeTeamWebRtcBridge) {
    return;
  }).bind(this);

  readonly connect = Effect.fn("NodeTeamWebRtcBridge.connect")(function* (this: NodeTeamWebRtcBridge, input: {
    peerId: string;
    signalUrl: string;
    token: string;
    peer: "host" | "client";
    privateNetwork?: boolean;
    waitForHost?: boolean;
  }) {
    if (input.peer !== "host") throw new Error("The headless bridge only serves the host role.");
    this.#disconnectHost(input.peerId);
    const state: HostState = {
      id: input.peerId,
      signalUrl: input.signalUrl,
      token: input.token,
      socket: null,
      connectionId: null,
      iceServers: [],
      clients: new Map(),
      closed: false,
      turnRefreshTimer: null,
    };
    this.#hosts.set(state.id, state);
    this.#connectSignal(state);
  }).bind(this);

  readonly moveSignal = Effect.fn("NodeTeamWebRtcBridge.moveSignal")(function* (this: NodeTeamWebRtcBridge, input: {
    peerId: string;
    signalUrl: string;
    token: string;
  }) {
    const state = this.#hosts.get(input.peerId);
    if (!state) return;
    state.socket?.close();
    state.socket = null;
    state.signalUrl = input.signalUrl;
    state.token = input.token;
    this.#connectSignal(state);
  }).bind(this);

  readonly prepareSignal = Effect.fn("NodeTeamWebRtcBridge.prepareSignal")(function* (this: NodeTeamWebRtcBridge, _input: {
    peerId: string;
    signalUrl: string;
  }) {
    return;
  }).bind(this);

  readonly setPrivateNetwork = Effect.fn("NodeTeamWebRtcBridge.setPrivateNetwork")(function* (this: NodeTeamWebRtcBridge, _peerId: string, _value: boolean) {
    return;
  }).bind(this);

  readonly disconnect = Effect.fn("NodeTeamWebRtcBridge.disconnect")(function* (this: NodeTeamWebRtcBridge, peerId: string) {
    this.#disconnectHost(peerId);
  }).bind(this);

  readonly disconnectPeer = Effect.fn("NodeTeamWebRtcBridge.disconnectPeer")(function* (this: NodeTeamWebRtcBridge, peerId: string) {
    const state = this.#hosts.get(peerId);
    if (!state) return;
    for (const client of state.clients.values()) this.#dropClient(state, client);
    state.clients.clear();
  }).bind(this);

  readonly send = Effect.fn("NodeTeamWebRtcBridge.send")(function* (this: NodeTeamWebRtcBridge, peerId: string, channel: TeamWebRtcChannel, data: string | ArrayBuffer) {
    const client = this.#requireClient(peerId);
    const target = client.channels[channel];
    if (target?.readyState !== "open") throw new Error("The data channel is not open.");
    const maximumMessageSize = client.peerConnection?.sctp?.maxMessageSize ?? 256 * 1024;
    for (const frame of encodeTeamWebRtcPayload(data, maximumMessageSize)) {
      yield* Effect.promise(() => waitForWritableChannel(target));
      sendQueuedFrame(target, frame);
    }
  }).bind(this);

  readonly openEgress = Effect.fn("NodeTeamWebRtcBridge.openEgress")(function* (this: NodeTeamWebRtcBridge, _peerId: string) {
    return;
  }).bind(this);

  readonly closeEgress = Effect.fn("NodeTeamWebRtcBridge.closeEgress")(function* (this: NodeTeamWebRtcBridge, _peerId: string) {
    return;
  }).bind(this);

  readonly sendEgress = Effect.fn("NodeTeamWebRtcBridge.sendEgress")(function* (this: NodeTeamWebRtcBridge, _peerId: string, _data: string | ArrayBuffer) {
    return;
  }).bind(this);

  readonly restartIce = Effect.fn("NodeTeamWebRtcBridge.restartIce")(function* (this: NodeTeamWebRtcBridge, peerId: string) {
    const client = this.#requireClient(peerId);
    const host = [...this.#hosts.values()].find((state) => state.clients.get(peerId) === client);
    if (!host) return;
    yield* Effect.promise(() => this.#restartIceRenegotiation(host, client));
  }).bind(this);

  readonly renewHostSignal = Effect.fn("NodeTeamWebRtcBridge.renewHostSignal")(function* (this: NodeTeamWebRtcBridge) {
    for (const state of this.#hosts.values()) {
      state.socket?.close();
      state.socket = null;
      this.#connectSignal(state);
    }
  }).bind(this);

  getIceServers(peerId: string): IceServer[] {
    // M-02: kembalikan ICE servers dari Signal (state.iceServers), bukan selalu [].
    // PeerConnection memang sudah memakai daftar ini; API ini untuk konsumen desktop-style.
    const state = this.#hosts.get(peerId);
    return state ? structuredClone(state.iceServers) : [];
  }

  readonly stop = Effect.fn("NodeTeamWebRtcBridge.stop")(function* (this: NodeTeamWebRtcBridge) {
    if (this.#stopping) return yield* Deferred.await(this.#stopping);
    const stopping = Deferred.makeUnsafe<void, Error>();
    this.#stopping = stopping;
    for (const peerId of [...this.#hosts.keys()]) this.#disconnectHost(peerId);
    Deferred.doneUnsafe(stopping, Effect.void);
    this.#stopping = null;
  }).bind(this);

  #requireClient(peerId: string): ClientState {
    for (const state of this.#hosts.values()) {
      const client = state.clients.get(peerId);
      if (client) return client;
    }
    throw new Error("The peer is not connected.");
  }

  #connectSignal(state: HostState): void {
    if (state.closed || state.socket) return;
    const socket = new WebSocket(state.signalUrl);
    state.socket = socket;
    socket.on("open", () => {
      this.emit("signalOpen", state.id);
      const hello: SignalClientMessage = {
        type: "hello",
        version: SIGNAL_PROTOCOL_VERSION,
        peer: "host",
        token: state.token,
        goAway: true,
        multiplex: true,
      };
      socket.send(JSON.stringify(hello));
    });
    socket.on("message", (raw) => {
      const text = typeof raw === "string" ? raw : raw.toString();
      let parsed: SignalServerMessage;
      try {
        parsed = JSON.parse(text) as SignalServerMessage;
      } catch {
        return;
      }
      void this.#handleSignal(state, parsed).catch(() => this.#failHost(state));
    });
    socket.on("close", (code) => {
      if (state.socket !== socket) return;
      state.socket = null;
      this.emit("signalClosed", state.id, String(code), code === 4000);
      if (state.closed || code === 4000) {
        this.#disconnectHost(state.id);
        return;
      }
    });
    socket.on("error", () => socket.close());
  }

  async #handleSignal(state: HostState, message: SignalServerMessage): Promise<void> {
    if (message.type === "ready") {
      state.connectionId = message.connectionId ?? state.connectionId;
      state.iceServers = message.iceServers;
      for (const client of state.clients.values()) {
        try {
          client.peerConnection?.setConfiguration({ iceServers: state.iceServers, bundlePolicy: "max-bundle" });
        } catch {
          // A closed peer connection rejects setConfiguration; the next
          // peer-ready creates a fresh one with the current servers.
        }
      }
      this.#scheduleTurnRefresh(state);
      this.emit("iceServers", state.id, structuredClone(state.iceServers));
      this.emit("signalReady", state.id);
      return;
    }
    if (message.type === "host-waiting") {
      this.emit("hostWaiting", state.id, false);
      return;
    }
    if (message.type === "go-away") {
      this.emit("signalGoAway", state.id, message.withinMs);
      return;
    }
    if (message.type === "account-profile-changed") {
      this.emit("accountProfileChanged", state.id);
      return;
    }
    if (message.type === "account-servers-changed") {
      this.emit("accountServersChanged", state.id);
      return;
    }
    if (message.type === "error") {
      // M-02: event resmi bridge adalah "error"; "peerError" tak didengar gateway
      // sehingga error Signal tertelan senyap.
      this.emit("error", state.id, message.code, message.message);
      return;
    }
    if (message.type === "peer-ready" && ![...state.clients.values()].some((peer) => peer.connectionId === message.connectionId)) {
      const client: ClientState = {
        id: crypto.randomUUID(),
        connectionId: message.connectionId,
        sessionId: message.sessionId,
        peerConnection: null,
        nativePeerConnection: null,
        channels: {},
        decoders: {},
        closed: false,
        graceTimer: null,
        connectedEmitted: false,
        iceRestarts: 0,
        iceRestarting: false,
      };
      state.clients.set(client.id, client);
      this.emit("incoming", client.id, {
        hostId: state.id,
        connectionId: message.connectionId,
        sessionId: message.sessionId,
        userId: message.userId,
        membershipId: message.membershipId,
        role: message.role,
        sessionExpiresAt: message.sessionExpiresAt,
      });
      this.#createPeerConnection(state, client);
      return;
    }
    if (message.connectionId) {
      const client = [...state.clients.values()].find((peer) => peer.connectionId === message.connectionId);
      if (client) await this.#handleClientSignal(state, client, message);
    }
  }

  async #handleClientSignal(state: HostState, client: ClientState, message: SignalServerMessage): Promise<void> {
    if (message.type === "offer") {
      const connection = client.peerConnection ?? this.#createPeerConnection(state, client);
      const restartOffer = restartsIce(connection, message.sdp);
      if (restartOffer && ++client.iceRestarts > ICE_RESTART_LIMIT) {
        this.#dropClient(state, client);
        return;
      }
      await connection.setRemoteDescription({ type: "offer", sdp: message.sdp });
      const answer = await connection.createAnswer();
      await connection.setLocalDescription(answer);
      this.#sendSignal(state, {
        type: "answer",
        version: SIGNAL_PROTOCOL_VERSION,
        connectionId: message.connectionId!,
        channel: "team",
        sdp: (answer as { sdp?: string }).sdp ?? "",
      });
      return;
    }
    if (message.type === "answer") {
      await client.peerConnection?.setRemoteDescription({ type: "answer", sdp: message.sdp });
      return;
    }
    if (message.type === "ice-candidate") {
      await client.peerConnection?.addIceCandidate({
        candidate: message.candidate,
        sdpMid: message.sdpMid ?? undefined,
        sdpMLineIndex: message.sdpMLineIndex ?? undefined,
      });
      return;
    }
    if (message.type === "ice-restart") {
      await this.#restartIceRenegotiation(state, client);
    }
  }

  async #restartIceRenegotiation(state: HostState, client: ClientState): Promise<boolean> {
    const native = client.nativePeerConnection;
    if (!native || !client.connectionId || client.closed || client.iceRestarting) return false;
    if (++client.iceRestarts > ICE_RESTART_LIMIT) {
      this.#dropClient(state, client);
      return false;
    }
    client.iceRestarting = true;
    try {
      // libdatachannel's polyfill cannot restart ICE: restartIce() throws
      // "Not implemented" and createOffer() replays the first deferred.
      // Drive the native PeerConnection instead. A re-offer with custom
      // ICE credentials crashes libdatachannel 0.24.6 from the stable
      // state (verified on Windows under both Bun and Node), so re-offer
      // with the existing credentials: the client still re-gathers and
      // re-checks candidates on the new offer/answer exchange.
      native.setLocalDescription("offer");
      const offer = await this.#waitForNativeOffer(native);
      if (!offer || client.closed) return false;
      this.#sendSignal(state, {
        type: "offer",
        version: SIGNAL_PROTOCOL_VERSION,
        connectionId: client.connectionId,
        channel: "team",
        sdp: offer,
      });
      return true;
    } catch {
      // Renegotiation failed; the grace timer still tears the peer down if
      // it never returns to "connected".
      return false;
    } finally {
      client.iceRestarting = false;
    }
  }

  async #waitForNativeOffer(native: InstanceType<typeof NativePeerConnection>): Promise<string | null> {
    const deadline = Date.now() + 5_000;
    while (Date.now() < deadline) {
      const local = native.localDescription();
      if (local?.type === "offer" && local.sdp) return local.sdp;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    return null;
  }

  #createPeerConnection(state: HostState, client: ClientState): RTCPeerConnection {
    const native = new NativePeerConnection(`hadam-host-${client.id}`, {
      iceServers: state.iceServers.flatMap((server) => {
        const urls = Array.isArray(server.urls) ? server.urls : [server.urls];
        return urls.map((url) => {
          if (!server.username || !server.credential) return url;
          const separator = url.indexOf(":");
          if (separator < 0) return url;
          return `${url.slice(0, separator)}:${server.username}:${server.credential}@${url.slice(separator + 1)}`;
        });
      }),
    });
    client.nativePeerConnection = native;
    const connection = new RTCPeerConnection({
      iceServers: state.iceServers,
      bundlePolicy: "max-bundle",
      peerConnection: native,
    } as ConstructorParameters<typeof RTCPeerConnection>[0]);
    client.peerConnection = connection;
    connection.onicecandidate = (event: unknown) => {
      const candidate = (event as { candidate: { candidate: string; sdpMid: string | null; sdpMLineIndex: number | null } | null }).candidate;
      if (!candidate?.candidate || !client.connectionId) return;
      this.#sendSignal(state, {
        type: "ice-candidate",
        version: SIGNAL_PROTOCOL_VERSION,
        connectionId: client.connectionId,
        channel: "team",
        candidate: candidate.candidate,
        sdpMid: candidate.sdpMid,
        sdpMLineIndex: candidate.sdpMLineIndex,
      });
    };
    connection.ondatachannel = (event: unknown) => {
      const channel = (event as { channel: RTCDataChannel }).channel;
      const kind = channelKind(channel.label);
      if (kind) this.#bindDataChannel(client, kind, channel);
    };
    connection.onconnectionstatechange = () => {
      if (connection.connectionState === "connected") {
        this.#clearGraceTimer(client);
        return;
      }
      if (connection.connectionState === "disconnected") {
        // Transient on mobile networks; try to recover instead of tearing down.
        this.#beginIceRecovery(state, client);
        return;
      }
      if (connection.connectionState === "failed") {
        // Keep the existing error surface for observers, then recover: a
        // failed connection never returns on its own, so renegotiate ICE
        // and let the grace timer tear the peer down if it stays down.
        this.emit("error", client.id, "webrtc_failed", "The peer connection failed.");
        this.#beginIceRecovery(state, client);
        return;
      }
      if (connection.connectionState === "closed") {
        this.#clearGraceTimer(client);
        this.emit("disconnected", client.id);
      }
    };
    return connection;
  }

  #beginIceRecovery(state: HostState, client: ClientState): void {
    if (client.closed || client.graceTimer) return;
    void this.#restartIceRenegotiation(state, client);
    client.graceTimer = setTimeout(() => {
      client.graceTimer = null;
      if (client.closed) return;
      // Still not connected after the grace window: treat as a real drop.
      if (client.peerConnection && client.peerConnection.connectionState !== "connected") {
        this.emit("disconnected", client.id);
      }
    }, ICE_RECOVERY_GRACE_MS);
  }

  #clearGraceTimer(client: ClientState): void {
    if (!client.graceTimer) return;
    clearTimeout(client.graceTimer);
    client.graceTimer = null;
  }

  #scheduleTurnRefresh(state: HostState): void {
    if (state.turnRefreshTimer) clearTimeout(state.turnRefreshTimer);
    state.turnRefreshTimer = null;
    if (state.closed) return;
    state.turnRefreshTimer = setTimeout(() => {
      state.turnRefreshTimer = null;
      if (state.closed) return;
      this.#sendSignal(state, {
        type: "turn-refresh",
        version: SIGNAL_PROTOCOL_VERSION,
        connectionId: null,
      });
      this.#scheduleTurnRefresh(state);
    }, SIGNAL_TURN_REFRESH_INTERVAL_MS);
  }

  #bindDataChannel(client: ClientState, kind: TeamWebRtcChannel, channel: RTCDataChannel): void {
    channel.binaryType = "arraybuffer";
    channel.bufferedAmountLowThreshold = DATA_CHANNEL_LOW_BYTES;
    client.channels[kind] = channel;
    const decoder = new TeamWebRtcPayloadDecoder();
    client.decoders[kind] = decoder;
    channel.onopen = () => {
      // Auth only needs the fingerprint binding plus the primary channels.
      // Waiting for the optional files/desktop channels lets a slow secondary
      // channel trip the client's connect/auth timeout (connect_timeout_auth).
      if (client.connectedEmitted) return;
      if (client.channels.rpc?.readyState !== "open" || client.channels.events?.readyState !== "open") return;
      try {
        const binding = {
          localFingerprint: descriptionFingerprint(client.peerConnection?.localDescription),
          remoteFingerprint: descriptionFingerprint(client.peerConnection?.remoteDescription),
        };
        client.connectedEmitted = true;
        this.emit("connected", client.id, binding);
      } catch {
        this.emit("error", client.id, "fingerprint_unavailable", "The WebRTC DTLS fingerprint is unavailable.");
      }
    };
    channel.onmessage = (event: unknown) => {
      if (client.channels[kind] !== channel) return;
      const data = decoder.push((event as { data: string | ArrayBuffer }).data);
      if (data === undefined) return;
      this.emit("data", client.id, kind, data);
    };
    channel.onerror = () => this.emit("error", client.id, "data_channel_error", `The ${kind} data channel failed.`);
    channel.onclose = () => {
      if (client.channels[kind] !== channel) return;
      client.channels[kind] = undefined;
      // Only the primary channels carry the session. A secondary channel
      // (files/desktop) closing must not tear down the whole peer.
      if (kind === "files" || kind === "desktop") return;
      const primaryOpen =
        client.channels.rpc?.readyState === "open" && client.channels.events?.readyState === "open";
      if (!primaryOpen) this.emit("disconnected", client.id);
    };
  }

  #sendSignal(state: HostState, message: SignalClientMessage): void {
    if (state.socket?.readyState === WebSocket.OPEN) state.socket.send(JSON.stringify(message));
  }

  #dropClient(state: HostState, client: ClientState): void {
    client.closed = true;
    this.#clearGraceTimer(client);
    client.peerConnection?.close();
    client.peerConnection = null;
    client.nativePeerConnection = null;
    client.channels = {};
    client.decoders = {};
    this.emit("disconnected", client.id);
    state.clients.delete(client.id);
  }

  #disconnectHost(peerId: string): void {
    const state = this.#hosts.get(peerId);
    if (!state) return;
    state.closed = true;
    if (state.turnRefreshTimer) clearTimeout(state.turnRefreshTimer);
    state.turnRefreshTimer = null;
    for (const client of [...state.clients.values()]) this.#dropClient(state, client);
    state.socket?.close();
    state.socket = null;
    this.#hosts.delete(peerId);
  }

  #failHost(state: HostState): void {
    this.emit("error", state.id, "signal_protocol_error", "The Signal service sent an invalid message.");
  }
}