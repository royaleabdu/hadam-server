# Implementation Plan

> Mode Epic. Setiap langkah kecil, berurutan, tanpa kode, punya verifikasi dengan output yang diharapkan.
> Sumber kebenaran: `docs/design-document.md` + `replica/architecture.md`. Eksekusi satu langkah per waktu.
>
> **Status (2026-12-09): ARSIP HISTORIS — sudah selesai dieksekusi.** Langkah 1–8 di bawah adalah plan awal Epic fork headless (semua langkahnya tervalidasi runtime/container). Ini **bukan** antrean kerja aktif. Pekerjaan aktif (cherry-pick per slice, wiring per kemampuan) dicatat di `docs/memory-bank/progress.md` dan memori `@hadam`; gate awal G0–G3 tercatat di progress.md.

## Langkah 1: Bootstrap fork & workspace build
- **Tujuan**: `bun install` sukses untuk subset server dari repo referensi.
- **Kerjakan**: Salin dari `.openbot-ref` ke repo kerja: `src/backend`, `src/main` (subset server: server-mode, server-safe-mode, host-service, team-api*, team-webrtc*, central-auth*, account-service-access, secret-storage-cipher, team-store, listen-loopback), `src/preload` (yang dipakai), `packages/contracts`, `packages/team-client`, `packages/i18n`, `packages/logging`, `packages/telemetry`, `packages/user-errors`, `package.json`, `bun.lock`, `tsconfig*`, `biome.json`. JANGAN salin renderer/main penuh yang UI-only.
- **Referensi**: architecture.md > Build order 1
- **Verifikasi**: `bun install --frozen-lockfile` -> sukses tanpa error resolusi
- **Selesai saat**: `node_modules` ada dan `bunx tsc --noEmit` (project node) tak error import yang hilang

## Langkah 1.5: Gerbang kompatibilitas protokol APK v1.4.15 (DE-RISK DINI)
- **Tujuan**: Buktikan asumsi paling berat proyek lebih dulu — APK stock v1.4.15 mau bicara protokol host kita.
- **Kerjakan**: Dari rilis `packages/contracts` yang **cocok APK v1.4.15** (bukan sekadar v0.83.0 di `.openbot-ref`), bangun host minimal + `GET compatibility`. Petakan versi seluler APK ↔ rilis/kontrak; catat protokol yang APK terima. Jika tak cocok, tentukan rilis OpenBot sumber yang sepadan sebelum lanjut.
- **Referensi**: design-document > REQ-004; architecture.md > Build order (exit criterion vertical slice)
- **Verifikasi**: `GET compatibility` (control/host) -> mengembalikan protokol yang **diterima APK v1.4.15** (dicek via `app-minimum-version`/`provider-aware-codec` + 1 APK handshake nyata)
- **Selesai saat**: protokol APK terbukti cocok, ATAU rilis sumber dikoreksi. Ini **exit criterion** vertical slice — wajib PASS sebelum Langkah 2+.

## Langkah 2: Entry headless minimal (control socket hidup)
- **Tujuan**: proses `hadam-server` start tanpa Electron, control socket jawab status.
- **Kerjakan**: Buat entry baru (mis. `src/headless/entry.ts`) meniru `server-safe-mode.ts` tapi tanpa `electron` (tanpa `app`/`session`/`BrowserWindow`); `userDataPath` dari `HADAM_DATA_DIR`; pasang `ServerMode` dengan `centralAuth`/`host` stub yang memenuhi `Pick<...>`. Tunda WebRTC.
- **Referensi**: design-document > REQ-001
- **Verifikasi**: `HADAM_DATA_DIR=/tmp/hadam bun src/headless/entry.ts` lalu `curl --unix-socket /run/openbot/control.sock http://localhost/v1/status` -> 200 `key=value`
- **Selesai saat**: status terbaca, proses tak impor Electron

## Langkah 3: Spike & ganti WebRTC host transport (Node)
- **Tujuan**: `TeamWebRtcBridge` versi Node (libdatachannel + ws) memenuhi antarmuka, `gateway.start` sukses.
- **Kerjakan**: Implementasi `NodeTeamWebRtcBridge extends EventEmitter` dengan method Effect & event identik `team-webrtc-bridge.ts`; peran host; DataChannel rpc/events/files/desktop; klien `ws` ke Signal. Uji ICE lokal (loopback) dulu.
- **Referensi**: design-document > REQ-003; architecture.md > parts that bite
- **Verifikasi**: script E2E `scripts/headless-signal-e2e.ts` -> host connect Signal, log "host waiting", artifact JSON
- **Selesai saat**: host publish tanpa BrowserWindow; satu peer dummy connect

## Langkah 4: Sign-in akun openbot.run (fetch Node + cipher)
- **Tujuan**: REQ-002 login email/claim sukses, sesi tersimpan.
- **Kerjakan**: Sediakan `CentralAuthTransport` berbasis `fetch` global; ganti `account-service-access.ts` (buang `app`/`net`); ganti `secret-storage-cipher.ts` ke keyring file + AES. `OPENBOT_AUTH_API_URL`/`OPENBOT_REMOTE_SIGNAL_URL` dari env.
- **Referensi**: design-document > REQ-002
- **Verifikasi**: `openbot login` (via control socket) -> sesi di `/data`, `issueRemoteHostTicket` sukses
- **Selesai saat**: host muncul di daftar server akun (dicek dari APK/desktop)

## Langkah 5a: Team API host di DataChannel
- **Tujuan**: REQ-004 — klien lihat agent & kirim pesan (protokol cocok v1.4.15).
- **Kerjakan**: Pasang `TeamApiServer` + `team-api/*` (reuse) di atas DataChannel Node; stub no-op `RemoteScreenGateway`/`BrowserViewGateway`.
- **Referensi**: design-document > REQ-004
- **Verifikasi**: `scripts/headless-teamapi-e2e.ts` -> daftar agent terbaca via protokol
- **Selesai saat**: klien test lihat agent

## Langkah 5b: SQLite child_process + workspace
- **Tujuan**: REQ-006 — DB terbaca, workspace di `/data`.
- **Kerjakan**: Ganti `utilityProcess.fork`→`child_process.fork` via seam `AgentDatabaseHostProcess`; `userDataPath` dari env; workspace `/data`.
- **Referensi**: design-document > REQ-006
- **Verifikasi**: `openbot.db` terbaca, file workspace tersimpan -> artifact
- **Selesai saat**: DB & workspace OK

## Langkah 5c: Agent runtime + OpenCode turn
- **Tujuan**: REQ-005 — 1 turn OpenCode selesai.
- **Kerjakan**: Bangun `HostService` dengan `src/backend` + provider OpenCode (pin native-runtime).
- **Referensi**: design-document > REQ-005
- **Verifikasi**: `scripts/headless-turn-e2e.ts` -> 1 turn OpenCode selesai, balasan di artifact
- **Selesai saat**: APK/klien terima balasan

## Langkah 6: Mobile Connect pairing
- **Tujuan**: REQ-008 — QR pairing APK stock.
- **Kerjakan**: Aktifkan `POST /v1/mobile-connect` (reuse) di control socket; pastikan tiket 2 menit valid untuk akun.
- **Referensi**: design-document > REQ-008
- **Verifikasi**: `openbot mobile-connect` -> QR; APK v1.4.15 scan -> connect
- **Selesai saat**: APK online & connect ke server

## Langkah 7: Docker image tanpa Electron/seccomp
- **Tujuan**: REQ-007 — image linux/amd64 jalan di Synology.
- **Kerjakan**: Dockerfile Bun/Node + OpenCode + deps; entry `hadam-server`; tanpa Electron, tanpa seccomp kustom; compose untuk Synology; volume `/data`.
- **Referensi**: design-document > REQ-007
- **Verifikasi**: `docker run` (tanpa `--security-opt seccomp`) -> `openbot status` OK
- **Selesai saat**: container up di Synology, pairing + turn sukses end-to-end

## Langkah 8: Should-haves (memory guard, reconnect) + rebrand model
- **Tujuan**: memory guards/turn limit, auto-reconnect; siapkan abstraksi provider untuk ganti ke model generate (tahap brand).
- **Kerjakan**: Reuse hosted-servers memory; auto-reconnect Signal; dokumentasikan titik tukar model.
- **Referensi**: PRD Should/Could
- **Verifikasi**: `scripts/headless-reconnect-e2e.ts` -> pulih setelah Signal restart
- **Selesai saat**: reconnect otomatis; titik tukar model terdokumentasi