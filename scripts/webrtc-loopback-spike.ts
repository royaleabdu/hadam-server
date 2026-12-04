import { RTCPeerConnection } from "node-datachannel/polyfill";

function waitForIceGathering(pc: InstanceType<typeof RTCPeerConnection>): Promise<void> {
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

function candidateInit(event: { candidate: { candidate: string; sdpMid: string | null; sdpMLineIndex: number | null } | null }): RTCIceCandidateInit | null {
  if (!event.candidate) return null;
  return {
    candidate: event.candidate.candidate,
    sdpMid: event.candidate.sdpMid ?? undefined,
    sdpMLineIndex: event.candidate.sdpMLineIndex ?? undefined,
  };
}

async function exchange(host: InstanceType<typeof RTCPeerConnection>, client: InstanceType<typeof RTCPeerConnection>): Promise<void> {
  const clientCandidates: RTCIceCandidateInit[] = [];
  const hostCandidates: RTCIceCandidateInit[] = [];
  client.onicecandidate = (event: unknown) => {
    const init = candidateInit(event as Parameters<typeof candidateInit>[0]);
    if (init) clientCandidates.push(init);
  };
  host.onicecandidate = (event: unknown) => {
    const init = candidateInit(event as Parameters<typeof candidateInit>[0]);
    if (init) hostCandidates.push(init);
  };

  const offer = await client.createOffer();
  await client.setLocalDescription(offer);
  await waitForIceGathering(client);
  await host.setRemoteDescription(client.localDescription as RTCSessionDescriptionInit);
  for (const candidate of clientCandidates) await host.addIceCandidate(candidate);

  const answer = await host.createAnswer();
  await host.setLocalDescription(answer);
  await waitForIceGathering(host);
  await client.setRemoteDescription(host.localDescription as RTCSessionDescriptionInit);
  for (const candidate of hostCandidates) await client.addIceCandidate(candidate);
}

async function main(): Promise<void> {
  const host = new RTCPeerConnection();
  const client = new RTCPeerConnection();

  const received = new Promise<string>((resolve, reject) => {
    host.ondatachannel = (event: { channel: InstanceType<typeof RTCPeerConnection>["createDataChannel"] extends never ? never : any }) => {
      const channel = event.channel;
      channel.onopen = () => console.log("[host] data channel open:", channel.label);
      channel.onmessage = (message: { data: unknown }) => resolve(String(message.data));
      channel.onerror = () => reject(new Error("host channel error"));
    };
  });

  const clientChannel = client.createDataChannel("rpc");
  const sent = new Promise<void>((resolve) => {
    clientChannel.onopen = () => {
      console.log("[client] data channel open:", clientChannel.label);
      clientChannel.send("hello-loopback");
      resolve();
    };
  });

  await exchange(host, client);
  await sent;
  const message = await received;
  console.log(`[host] received: ${message}`);

  const ok = message === "hello-loopback";
  console.log(ok ? "LOOPBACK_OK" : "LOOPBACK_MISMATCH");
  host.close();
  client.close();
  process.exit(ok ? 0 : 1);
}

main().catch((error) => {
  console.error("LOOPBACK_FAIL", error);
  process.exit(1);
});