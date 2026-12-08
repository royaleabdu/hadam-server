// Regresi headless publish lifecycle (offline): penjagaan publishLoop tidak boleh
// memutus peer pada signal event biasa.
//  - Event "error"/"signalClosed"/"signalReady" milik PEER KLIEN (peerId != hostId)
//    diabaikan waitForHostSignal — dulu satu error klien memicu restart seluruh server.
//  - shouldRestartPublish false untuk close/ready/error biasa setelah online; true hanya
//    bila recovery internal gateway gagal total atau fiber start GAGAL (paritas desktop
//    HostService: stop/start hanya pada fase error). Fiber start SUKSES adalah normal —
//    gateway.start selesai begitu Signal ready, bukan tanda untuk restart.
// Jalankan: bun scripts/headless-publish-lifecycle-e2e.ts
import { NodeTeamWebRtcBridge } from "../src/headless/node-team-webrtc-bridge";
import { isHostSignalEvent, shouldRestartPublish, startFiberRestart, waitForHostSignal } from "../src/headless/signal-watch";

const HOST = "host-1";
const CLIENT = "peer-client-9";

async function main(): Promise<void> {
  const bridge = new NodeTeamWebRtcBridge();
  // EventEmitter Node melempar ERR_UNHANDLED_ERROR bila "error" di-emit tanpa
  // listener permanen; gateway desktop selalu memasang on("error") permanen,
  // jadi e2e ini menirunya agar emit simulasi tidak melempar.
  bridge.on("error", () => undefined);

  // 1) Filter peerId: hanya event host yang lolos.
  const hostOk = isHostSignalEvent(HOST, HOST);
  const clientOk = isHostSignalEvent(CLIENT, HOST);
  console.log(`HOST_EVENT ${hostOk}`);
  console.log(`CLIENT_EVENT_IGNORED ${clientOk === false}`);

  // 2) waitForHostSignal: error peer klien TIDAK menyelesaikan tunggu; error host menyelesaikan.
  let settled: string | null = null;
  const waiting = waitForHostSignal(bridge, HOST, 5_000).then((outcome) => {
    settled = outcome;
  });
  bridge.emit("error", CLIENT, "fingerprint_unavailable", "client peer error (simulated)");
  await new Promise((resolve) => setTimeout(resolve, 30));
  const ignoredClient = settled === null;
  console.log(`CLIENT_ERROR_IGNORED ${ignoredClient}`);
  bridge.emit("error", HOST, "signal_unavailable", "host signal error (simulated)");
  await waiting;
  console.log(`HOST_ERROR_RESOLVED ${settled}`);

  // 3) Signal close host biasa setelah online TIDAK memaksa restart publish
  //    (gateway men-recover sendiri via move keepsOpenPeers).
  const closeWaiting = waitForHostSignal(bridge, HOST, 5_000);
  bridge.emit("signalClosed", HOST, "1012", false);
  const closeOutcome = await closeWaiting;
  const closeNoRestart = shouldRestartPublish({ online: true, recoveryFailed: false, startFiberFailed: false }) === false;
  console.log(`HOST_CLOSE ${closeOutcome} restart=${!closeNoRestart}`);
  console.log(`CLOSE_NO_RESTART ${closeNoRestart}`);

  // 4) signalReady kedua (hasil recovery internal) juga bukan alasan restart.
  const readyWaiting = waitForHostSignal(bridge, HOST, 5_000);
  bridge.emit("signalReady", HOST);
  const readyOutcome = await readyWaiting;
  const readyNoRestart = shouldRestartPublish({ online: true, recoveryFailed: false, startFiberFailed: false }) === false;
  console.log(`HOST_READY_AGAIN ${readyOutcome} restart=${!readyNoRestart}`);
  console.log(`READY_NO_RESTART ${readyNoRestart}`);

  // 5) Restart publish HANYA pada kegagalan total: recoveryFailure / fiber start gagal.
  //    Fiber start SUKSES (jalur normal gateway.start selesai) TIDAK boleh restart —
  //    regresi F-017 awal menandai semua penyelesaian fiber sebagai "mati".
  const successNoRestart = startFiberRestart(false) === false;
  const failureRestarts = startFiberRestart(true) === true;
  console.log(`START_SUCCESS_NO_RESTART ${successNoRestart}`);
  console.log(`START_FAILURE_RESTARTS ${failureRestarts}`);
  const recoveryRestart = shouldRestartPublish({ online: true, recoveryFailed: true, startFiberFailed: false });
  const fiberRestart = shouldRestartPublish({ online: true, recoveryFailed: false, startFiberFailed: true });
  const healthyNoRestart = shouldRestartPublish({ online: true, recoveryFailed: false, startFiberFailed: false }) === false;
  console.log(`RECOVERY_FAILURE_RESTARTS ${recoveryRestart}`);
  console.log(`FIBER_FAILED_RESTARTS ${fiberRestart}`);
  console.log(`HEALTHY_NO_RESTART ${healthyNoRestart}`);

  // 6) Listener tak menumpuk: setelah settled, emit host tak lagi memicu waiter lama.
  let fired = 0;
  const probe = waitForHostSignal(bridge, HOST, 5_000).then(() => {
    fired += 1;
  });
  bridge.emit("signalClosed", HOST, "1012", false);
  await probe;
  bridge.emit("signalClosed", HOST, "1012", false);
  await new Promise((resolve) => setTimeout(resolve, 20));
  console.log(`PROBE_FIRED_ONCE ${fired === 1}`);

  const ok =
    hostOk &&
    !clientOk &&
    ignoredClient &&
    settled === "error" &&
    closeOutcome === "signalClosed" &&
    closeNoRestart &&
    readyOutcome === "signalReady" &&
    readyNoRestart &&
    successNoRestart &&
    failureRestarts &&
    recoveryRestart &&
    fiberRestart &&
    healthyNoRestart &&
    fired === 1;
  console.log(ok ? "HEADLESS_PUBLISH_LIFECYCLE_OK" : "HEADLESS_PUBLISH_LIFECYCLE_UNEXPECTED");
  process.exit(ok ? 0 : 1);
}

main().catch((error) => {
  console.error("HEADLESS_PUBLISH_LIFECYCLE_FAIL", error);
  process.exit(1);
});
