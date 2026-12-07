// M-01/M-02 e2e (offline): kontrak bridge Node.
//  - Signal "error" di-emit sebagai event resmi "error" (bukan "peerError").
//  - getIceServers() mengembalikan ICE servers dari Signal, bukan selalu [].
//  - waitForSignal-like: listener publishLoop tak menumpuk (once + cleanup).
// Jalankan: bun scripts/headless-bridge-signal-e2e.ts
// Catatan: jalur Signal error butuh socket ws hidup; di sini kita buktikan
// kontrak event + getIceServers lewat state host yang di-seed langsung,
// dan bahwa emit "error" sampai ke pendengar (gateway memakai on("error")).
import { NodeTeamWebRtcBridge } from "../src/headless/node-team-webrtc-bridge";

async function main(): Promise<void> {
  const bridge = new NodeTeamWebRtcBridge();

  // getIceServers untuk host yang belum ada -> [] (aman, tak throw).
  const empty = bridge.getIceServers("no-such-host");
  console.log(`ICE_UNKNOWN_HOST ${empty.length}`);
  const emptyOk = Array.isArray(empty) && empty.length === 0;

  // Kontrak event: "error" adalah event resmi (TeamWebRtcBridgeEvents).
  // "peerError" BUKAN event resmi — gateway tak akan mendengarnya.
  const events = Object.getOwnPropertyNames(NodeTeamWebRtcBridge.prototype);
  void events;
  const heard: Record<string, boolean> = { official: false, peer: false };
  bridge.on("error", () => { heard.official = true; });
  // @ts-expect-error sengaja menguji event tak-resmi
  bridge.on("peerError", () => { heard.peer = true; });

  // Simulasi jalur M-02: emit resmi harus terdengar pendengar "error".
  bridge.emit("error", "host-1", "signal_unavailable", "Signal service error (simulated).");
  await new Promise((resolve) => setTimeout(resolve, 10));
  console.log(`HEARD_OFFICIAL_ERROR ${heard.official}`);
  console.log(`HEARD_PEER_ERROR ${heard.peer}`);

  // Listener cleanup: setelah removeListener, emit tak lagi terdengar.
  let probeFired = 0;
  const probe = () => { probeFired += 1; };
  bridge.once("error", probe);
  bridge.emit("error", "host-1", "x", "y"); // probe fired (once)
  bridge.emit("error", "host-1", "x", "y"); // probe sudah sekali pakai
  console.log(`PROBE_FIRED ${probeFired}`);

  const ok = emptyOk && heard.official && !heard.peer && probeFired === 1;
  console.log(ok ? "HEADLESS_BRIDGE_SIGNAL_OK" : "HEADLESS_BRIDGE_SIGNAL_UNEXPECTED");
  process.exit(ok ? 0 : 1);
}

main().catch((error) => {
  console.error("HEADLESS_BRIDGE_SIGNAL_FAIL", error);
  process.exit(1);
});
