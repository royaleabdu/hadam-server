// Penjagaan lifecycle publish headless (offline-testable).
//
// Gateway desktop (TeamWebRtcHostGateway) men-recover socket Signal SENDIRI:
// close non-terminal -> scheduleSignalMove -> recoverSignal(keepsOpenPeers)
// (move tanpa stop, peer WebRTC tidak disentuh), lalu onSignalReady membatalkan
// timer. HostService desktop HANYA stop/start bila fase error (onSignalRecoveryFailure)
// atau saat publish/unpublish eksplisit — tidak pernah pada signal event biasa.
//
// publishLoop headless lama menunggu signalClosed|error pertama setelah ready lalu
// gateway.stop() + start ulang: setiap close 1012, signalReady hasil recovery,
// dan error peer klien (fingerprint/data_channel/webrtc_failed) ikut memutus
// SEMUA peer. Helper ini memisahkan sinyal yang benar-benar perlu restart publish
// dari noise lifecycle gateway agar bisa diuji tanpa Signal hidup.

import type { NodeTeamWebRtcBridge } from "./node-team-webrtc-bridge";

export type SignalOutcome = "signalReady" | "signalClosed" | "error" | "timeout";

/** True bila signal event ini milik host itu sendiri (bukan peer klien). */
export function isHostSignalEvent(peerId: string, hostId: string): boolean {
  return peerId === hostId;
}

/**
 * Tunggu event Signal HOST berikutnya. Event peer klien (id != hostId) diabaikan —
 * dulu waitForSignal tanpa filter peerId, sehingga satu error klien memicu restart.
 * Memakai listener permanen + cleanup eksplisit (bukan `once`): listener `once`
 * yang terpicu event peer klien yang diabaikan akan dilepas Node, sehingga waiter
 * kehilangan event host berikutnya. Listener selalu dilepas saat settled.
 */
export function waitForHostSignal(
  bridge: NodeTeamWebRtcBridge,
  hostId: string,
  timeoutMs: number,
): Promise<SignalOutcome> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (outcome: SignalOutcome) => {
      if (settled) return;
      settled = true;
      if (timer !== null) clearTimeout(timer);
      bridge.removeListener("signalReady", onReady);
      bridge.removeListener("signalClosed", onClosed);
      bridge.removeListener("error", onError);
      resolve(outcome);
    };
    const onReady = (id: string) => {
      if (isHostSignalEvent(id, hostId)) finish("signalReady");
    };
    const onClosed = (id: string) => {
      if (isHostSignalEvent(id, hostId)) finish("signalClosed");
    };
    const onError = (id: string) => {
      if (isHostSignalEvent(id, hostId)) finish("error");
    };
    const timer = Number.isFinite(timeoutMs) ? setTimeout(() => finish("timeout"), timeoutMs) : null;
    bridge.on("signalReady", onReady);
    bridge.on("signalClosed", onClosed);
    bridge.on("error", onError);
  });
}

/**
 * Keputusan publishLoop setelah host online: restart publish HANYA bila recovery
 * internal gateway dinyatakan gagal total (onSignalRecoveryFailure) atau fiber
 * gateway.start GAGAL. Signal close/ready/error biasa setelah online BUKAN alasan
 * restart — gateway men-recover sendiri tanpa memutus peer.
 *
 * Fiber start yang SELESAI SUKSES adalah jalur normal: `gateway.start` selesai
 * begitu Signal ready (join connecting fiber), dan lifecycle sesudahnya hidup di
 * event handler gateway. Menandai sukses sebagai "fiber mati" membuat publishLoop
 * flap stop/start terus-menerus.
 */
export function shouldRestartPublish(input: {
  online: boolean;
  recoveryFailed: boolean;
  startFiberFailed: boolean;
}): boolean {
  if (input.recoveryFailed || input.startFiberFailed) return true;
  return false;
}

/** Restart hanya bila fiber start berakhir GAGAL — sukses adalah penyelesaian normal. */
export function startFiberRestart(exitIsFailure: boolean): boolean {
  return exitIsFailure;
}
