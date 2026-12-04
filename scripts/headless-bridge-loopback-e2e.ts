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

function startFakeSignal(): Promise<{ url: string; close: () => void }> {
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
      resolve({ url: `ws://127.0.0.1:${port}`, close: () => wss.close() });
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

async function runClient(signalUrl: string, onHostMessage: (data: string) => void): Promise<void> {
  const pc = new RTCPeerConnection();
  const socket = new WebSocket(signalUrl);
  const decoder = new TeamWebRtcPayloadDecoder();
  const channels: Record<string, any> = {};
  let connId: string | null = null;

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
          };
          channel.onmessage = (event: { data: string | ArrayBuffer }) => {
            const data = decoder.push(event.data);
            if (data !== undefined) onHostMessage(String(data));
          };
        }
      }
      void (async () => {
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        await waitForIce(pc);
        socket.send(JSON.stringify({ type: "offer", version: SIGNAL_PROTOCOL_VERSION, connectionId: connId, channel: "team", sdp: (offer as { sdp?: string }).sdp }));
      })();
      return;
    }
    if ((msg.type === "answer" || msg.type === "offer") && msg.sdp) {
      void pc.setRemoteDescription({ type: msg.type, sdp: msg.sdp });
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
}

async function main(): Promise<void> {
  const signal = await startFakeSignal();
  const bridge = new NodeTeamWebRtcBridge();

  const hostReceived = new Promise<string>((resolve) => bridge.on("data", (_peerId, channel, data) => {
    if (channel === "rpc") resolve(String(data));
  }));
  const clientHostId = new Promise<string>((resolve) => bridge.on("incoming", (peerId) => resolve(peerId)));

  await Effect.runPromise(bridge.connect({ peerId: "host-1", signalUrl: signal.url, token: "host-token", peer: "host" }));
  void runClient(signal.url, () => undefined);

  const fromClient = await hostReceived;
  console.log(`[host] received from client: ${fromClient}`);

  const clientId = await clientHostId;
  await Effect.runPromise(bridge.send(clientId, "rpc", "hello-from-host"));
  console.log("[host] sent to client: hello-from-host");

  const ok = fromClient === "hello-from-client";
  console.log(ok ? "BRIDGE_LOOPBACK_OK" : "BRIDGE_LOOPBACK_MISMATCH");
  await Effect.runPromise(bridge.stop());
  signal.close();
  process.exit(ok ? 0 : 1);
}

main().catch((error) => {
  console.error("BRIDGE_LOOPBACK_FAIL", error);
  process.exit(1);
});