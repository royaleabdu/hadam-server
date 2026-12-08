import { WebSocket, WebSocketServer } from "ws";
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { RTCPeerConnection } from "node-datachannel/polyfill";
import { encodeTeamWebRtcPayload, TeamWebRtcPayloadDecoder } from "@openbot/team-client";
import { TEAM_PROTOCOL_V2_CHANNELS } from "@openbot/contracts/team-protocol/v2";
import { SIGNAL_PROTOCOL_VERSION } from "@openbot/contracts/signal-protocol/messages";
import { Effect } from "effect";
import { NodeTeamWebRtcBridge } from "../src/headless/node-team-webrtc-bridge";

const DESKTOP_CHANNEL_LABEL = "openbot.remote-desktop.signal.v1";
const TIMEOUT_MS = 15_000;

function iceUfrag(sdp: string | undefined): string | undefined {
  return sdp?.match(/^a=ice-ufrag:(\S+)$/mu)?.[1];
}

function waitFor<T>(promise: Promise<T>, label: string): Promise<T> {
  return Promise.race([
    promise,
    new Promise<never>((_resolve, reject) => {
      setTimeout(() => reject(new Error(`Timed out waiting for ${label}.`)), TIMEOUT_MS);
    }),
  ]);
}

interface FakeSignal {
  url: string;
  sendReadyToHost: (iceServers: unknown[]) => void;
  close: () => void;
}

function startFakeSignal(): Promise<FakeSignal> {
  const http = createServer();
  const wss = new WebSocketServer({ server: http });
  let hostSocket: WebSocket | null = null;
  let clientSocket: WebSocket | null = null;
  let clientConnId: string | null = null;

  wss.on("connection", (socket) => {
    let role: "host" | "client" | null = null;
    socket.on("message", (raw) => {
      const text = raw.toString();
      let msg: { type?: string; peer?: "host" | "client"; connectionId?: string };
      try {
        msg = JSON.parse(text);
      } catch {
        return;
      }
      if (msg.type === "hello") {
        role = msg.peer ?? null;
        if (role === "host") {
          hostSocket = socket;
          socket.send(JSON.stringify({ type: "ready", version: SIGNAL_PROTOCOL_VERSION, connectionId: null, resumeToken: "host-resume", iceServers: [] }));
        } else if (role === "client") {
          clientSocket = socket;
          clientConnId = randomUUID();
          socket.send(JSON.stringify({ type: "ready", version: SIGNAL_PROTOCOL_VERSION, connectionId: clientConnId, resumeToken: "client-resume", iceServers: [] }));
          hostSocket?.send(
            JSON.stringify({
              type: "peer-ready",
              version: SIGNAL_PROTOCOL_VERSION,
              connectionId: clientConnId,
              sessionId: randomUUID(),
              userId: "user-1",
              membershipId: "member-1",
              role: "owner",
              sessionExpiresAt: Date.now() + 60_000,
              resumed: false,
            }),
          );
        }
        return;
      }
      if (msg.connectionId) {
        if (role === "host" && clientSocket?.readyState === WebSocket.OPEN) clientSocket.send(text);
        else if (role === "client" && hostSocket?.readyState === WebSocket.OPEN) hostSocket.send(text);
      }
    });
  });

  return new Promise((resolve) => {
    http.listen(0, "127.0.0.1", () => {
      const port = (http.address() as { port: number }).port;
      resolve({
        url: `ws://127.0.0.1:${port}`,
        sendReadyToHost: (iceServers) => {
          hostSocket?.send(JSON.stringify({ type: "ready", version: SIGNAL_PROTOCOL_VERSION, connectionId: null, resumeToken: "host-resume-2", iceServers }));
        },
        close: () => wss.close(),
      });
    });
  });
}

function waitForIce(pc: InstanceType<typeof RTCPeerConnection>): Promise<void> {
  if (pc.iceGatheringState === "complete") return Promise.resolve();
  return new Promise<void>((resolve) => {
    const check = (): void => {
      if (pc.iceGatheringState === "complete") {
        pc.removeEventListener("icegatheringstatechange", check);
        resolve();
      }
    };
    pc.addEventListener("icegatheringstatechange", check);
  });
}

interface LoopbackClient {
  initialOfferUfrag: string | undefined;
  restartOffers: Array<{ ufrag: string | undefined }>;
  hostMessages: string[];
  sendIceRestartSignal: () => void;
  close: () => void;
}

function runClient(signalUrl: string): Promise<LoopbackClient> {
  return new Promise((resolve) => {
    const pc = new RTCPeerConnection();
    const socket = new WebSocket(signalUrl);
    const decoder = new TeamWebRtcPayloadDecoder();
    const channels: Record<string, any> = {};
    const client: LoopbackClient = {
      initialOfferUfrag: undefined,
      restartOffers: [],
      hostMessages: [],
      sendIceRestartSignal: () => {
        socket.send(JSON.stringify({ type: "ice-restart", version: SIGNAL_PROTOCOL_VERSION, connectionId: connId, channel: "team" }));
      },
      close: () => {
        pc.close();
        socket.close();
      },
    };
    let connId: string | null = null;
    let resolveStarted = false;

    socket.on("open", () => {
      socket.send(JSON.stringify({ type: "hello", version: SIGNAL_PROTOCOL_VERSION, peer: "client", token: "client-token" }));
    });
    socket.on("message", (raw) => {
      const msg = JSON.parse(raw.toString()) as { type: string; connectionId?: string; sdp?: string; candidate?: string; sdpMid?: string | null; sdpMLineIndex?: number | null };
      if (msg.type === "ready") {
        connId = msg.connectionId ?? null;
        for (const kind of ["rpc", "events", "files", "desktop"] as const) {
          const label = kind === "desktop" ? DESKTOP_CHANNEL_LABEL : TEAM_PROTOCOL_V2_CHANNELS[kind];
          const channel = pc.createDataChannel(label, { ordered: true });
          channels[kind] = channel;
          if (kind === "rpc") {
            channel.onopen = () => {
              const maximumMessageSize = pc.sctp?.maxMessageSize ?? 256 * 1024;
              for (const frame of encodeTeamWebRtcPayload("hello-from-client", maximumMessageSize)) channel.send(frame);
              if (!resolveStarted) {
                resolveStarted = true;
                resolve(client);
              }
            };
            channel.onmessage = (event: { data: string | ArrayBuffer }) => {
              const data = decoder.push(event.data);
              if (data !== undefined) client.hostMessages.push(String(data));
            };
          }
        }
        void (async () => {
          const offer = await pc.createOffer();
          await pc.setLocalDescription(offer);
          await waitForIce(pc);
          client.initialOfferUfrag = iceUfrag((offer as { sdp?: string }).sdp);
          socket.send(JSON.stringify({ type: "offer", version: SIGNAL_PROTOCOL_VERSION, connectionId: connId, channel: "team", sdp: (offer as { sdp?: string }).sdp }));
        })();
        return;
      }
      if (msg.type === "answer" && msg.sdp) {
        void pc.setRemoteDescription({ type: "answer", sdp: msg.sdp });
        return;
      }
      if (msg.type === "offer" && msg.sdp) {
        // A host-initiated ICE restart: answer it like the shared client does.
        client.restartOffers.push({ ufrag: iceUfrag(msg.sdp) });
        void (async () => {
          await pc.setRemoteDescription({ type: "offer", sdp: msg.sdp });
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          socket.send(JSON.stringify({ type: "answer", version: SIGNAL_PROTOCOL_VERSION, connectionId: connId, channel: "team", sdp: (answer as { sdp?: string }).sdp }));
        })();
        return;
      }
      if (msg.type === "ice-candidate" && msg.candidate) {
        void pc.addIceCandidate({ candidate: msg.candidate, sdpMid: msg.sdpMid ?? undefined, sdpMLineIndex: msg.sdpMLineIndex ?? undefined });
      }
    });
    pc.onicecandidate = (event: unknown) => {
      const candidate = (event as { candidate: { candidate: string; sdpMid: string | null; sdpMLineIndex: number | null } | null }).candidate;
      if (candidate?.candidate && socket.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({ type: "ice-candidate", version: SIGNAL_PROTOCOL_VERSION, connectionId: connId, channel: "team", candidate: candidate.candidate, sdpMid: candidate.sdpMid, sdpMLineIndex: candidate.sdpMLineIndex }));
      }
    };
  });
}

async function waitForCondition(check: () => boolean, label: string): Promise<void> {
  const deadline = Date.now() + TIMEOUT_MS;
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${label}.`);
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

async function main(): Promise<void> {
  const signal = await startFakeSignal();
  const bridge = new NodeTeamWebRtcBridge();
  const checks: string[] = [];
  const assert = (label: string, ok: boolean) => {
    checks.push(`${label}=${ok}`);
    if (!ok) throw new Error(`Check failed: ${label}.`);
  };

  const hostReceived = new Promise<string>((resolve) => bridge.on("data", (_peerId, channel, data) => {
    if (channel === "rpc") resolve(String(data));
  }));
  const clientHostId = new Promise<string>((resolve) => bridge.on("incoming", (peerId) => resolve(peerId)));

  await Effect.runPromise(bridge.connect({ peerId: "host-1", signalUrl: signal.url, token: "host-token", peer: "host" }));
  const clientReady = runClient(signal.url);
  const fromClient = await waitFor(hostReceived, "initial rpc data from client");
  assert("INITIAL_DATA", fromClient === "hello-from-client");

  const client = await waitFor(clientReady, "client rpc channel open");
  const clientId = await waitFor(clientHostId, "bridge incoming peer");
  assert("INITIAL_UFRAG_PRESENT", client.initialOfferUfrag !== undefined);

  await Effect.runPromise(bridge.restartIce(clientId));
  await waitForCondition(() => client.restartOffers.length >= 1, "host offer after bridge.restartIce");
  assert("API_RESTART_SENDS_OFFER", client.restartOffers.length >= 1);
  assert("API_RESTART_UFRAG_PRESENT", client.restartOffers[0]?.ufrag !== undefined);

  await Effect.runPromise(bridge.send(clientId, "rpc", "hello-after-restart"));
  await waitForCondition(() => client.hostMessages.includes("hello-after-restart"), "data after API restart");
  assert("DATA_AFTER_API_RESTART", true);

  client.sendIceRestartSignal();
  await waitForCondition(() => client.restartOffers.length >= 2, "host offer after ice-restart signal");
  assert("SIGNAL_RESTART_SENDS_OFFER", client.restartOffers.length >= 2);
  assert("SIGNAL_RESTART_UFRAG_PRESENT", client.restartOffers[1]?.ufrag !== undefined);

  await Effect.runPromise(bridge.send(clientId, "rpc", "hello-after-signal-restart"));
  await waitForCondition(() => client.hostMessages.includes("hello-after-signal-restart"), "data after signal restart");
  assert("DATA_AFTER_SIGNAL_RESTART", true);

  const refreshedIceServers = new Promise<unknown[]>((resolve) => bridge.on("iceServers", (_peerId, servers) => resolve(servers as unknown[])));
  signal.sendReadyToHost([{ urls: "turn:127.0.0.1:3478", username: "user", credential: "secret" }]);
  const servers = await waitFor(refreshedIceServers, "iceServers event after second ready");
  assert("ICE_SERVERS_REFRESHED", servers.length === 1);
  assert("GET_ICE_SERVERS_UPDATED", bridge.getIceServers("host-1").length === 1);

  console.log(checks.join(" "));
  console.log("HEADLESS_ICE_RESTART_OK");
  client.close();
  await Effect.runPromise(bridge.stop());
  signal.close();
  process.exit(0);
}

main().catch((error) => {
  console.error("HEADLESS_ICE_RESTART_FAIL", error);
  process.exit(1);
});
