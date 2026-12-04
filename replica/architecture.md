# Architecture: Hadam Server (fork headless dari OpenBot)

> Adaptasi dari template replica-architect. Ini **fork**, bukan clone greenfield: stack dan schema
> ditentukan oleh OpenBot. Kita **reuse** kode & schema OpenBot (PolyForm Noncommercial 1.0.0,
> pemakaian non-komersial di NAS sendiri), dan hanya mengganti shell Electron dengan entry headless.

## Stack

| layer | choice | why |
| --- | --- | --- |
| runtime | **Bun 1.4.2** + Node 24 | OpenBot workspace = Bun; reuse apa adanya |
| bahasa | **TypeScript** | repo OpenBot TS |
| host transport | **node-datachannel (libdatachannel)** + **ws** | ganti `RTCPeerConnection`+`WebSocket` renderer Electron → peer Node headless |
| database | **SQLite via `node:sqlite` (`DatabaseSync`)** + proses host DB (`child_process.fork`) | OpenBot sudah pakai ini; ganti `utilityProcess.fork` → `child_process.fork` |
| effects | **Effect 4.0.0** | domain service OpenBot berbasis Effect |
| account | reuse `CentralAuthManager` + `CentralAuthTransport` (fetch global Node) | sign-in ke akun openbot.run |
| secret storage | **keyring file + cipher pengganti** (ganti `safeStorage` Electron) | simpan kunci enkripsi data |
| control | `node:http` di Unix socket (reuse `server-mode.ts`) | login/status/mobile-connect |
| deploy | **Docker image linux/amd64** tanpa Electron, tanpa seccomp kustom | alasan utama project; Synology x86_64 |

Satu database. Tanpa microservice. Tanpa renderer/UI (server headless).

## Schema

Tables: **reuse penuh schema SQLite OpenBot** (`src/backend` migration runner, `openbot.db`).
Access rules: data-layer checks (sama seperti OpenBot; bukan RLS).

**Kita TIDAK menulis schema baru.** `openbot.db` adalah sumber kebenaran OpenBot (agents,
conversations, queues, reactions, attachments, provider-session bindings, routines, channels,
threads). Migration runner & data-preservation fixtures OpenBot dipakai apa adanya — menulis ulang
schema akan melanggar "migrations are irreversible" dan merusak kompatibilitas protokol.

Yang **diganti** hanya lapisan di bawah/around DB, bukan schema:

```text
userDataPath  : dari app.getPath("userData") (Electron) -> env HADAM_DATA_DIR (default /data)
DB process    : utilityProcess.fork (Electron) -> child_process.fork (node) via seam AgentDatabaseHostProcess
keyring/cipher: safeStorage (Electron) -> file keyring + AES cipher non-Electron (secret-storage-cipher pengganti)
```

Tabel kunci yang disentuh jalur server (evidence: structure.md "State ownership", confidence high):
`projection_agents`, `projection_agent_threads`, `projection_thread_messages`, mailbox/queue tables,
`agent-data.db` (shared tables). Tidak ada tabel baru.

## API

Permukaan kontrak yang **dipenuhi ulang** (reuse route OpenBot, bukan tulis baru):

| method path | does | who | input | output | flow |
| --- | --- | --- | --- | --- | --- |
| `GET /v1/status` (control sock) | status server | service user | – | version, state | F01 |
| `POST /v1/login/start\|verify\|claim` | sign-in akun | service user | email/klaim | sesi | F01 |
| `POST /v1/mobile-connect` | tiket QR pairing | service user | – | tiket 2 menit | F02 |
| `POST /v1/name`, `/v1/logout` | kelola host | service user | name | ok | F01 |
| Signal `wss://…/v1/signal` | SDP/ICE, tiket, TURN | host (Node) | ticket | peer | F02 |
| Team API `/v1/*` (team-api-server) | semua route klien | klien terautentikasi | protokol beku | protokol beku | F03 |
| WebRTC DataChannel `rpc/events/files/desktop` | framing Team API | klien | framed | framed | F03 |

Webhooks in/out: **tidak ada** untuk MVP (relay Slack/Dll di luar scope).
Jobs: memory guards + turn limit (reuse hosted-servers memory), restart recovery, Signal renew.

**Kontrak beku:** Team API v1–v3 + capability opsional; jendela dukungan 60 hari. APK v1.4.15 harus
ada dalam jendela protokol host. Kita reuse `packages/contracts` dari rilis yang cocok APK.

## The parts that bite

- **WebRTC host di Node (RISIKO TERTINGGI):** `RTCPeerConnection` + peran host + `createDataChannel`
  harus diimplementasi ulang di Node (libdatachannel). **Seam reuse: `packages/team-client`** (logika peer/framing
  klien yang bebas Electron/DOM — `remote-peer.ts`, `webrtc-framing.ts`) jadi contoh; port Node memenuhi
  antarmuka `TeamWebRtcBridge` persis (method Effect + event) agar `TeamWebRtcHostGateway`/`TeamWebRtcHostPeer` tak berubah.
  Catatan: bridge Electron hanya memuat `team-webrtc.html` tersembunyi lalu mendelegasikan `RTCPeerConnection` ke sana —
  port Node harus mem-port logika peer in-window itu, bukan hanya kelas bridge.
- **Protokol beku 60 hari:** host harus bicara protokol Team API yang didukung APK v1.4.15; salah
  versi = "update required".
- **Kunci enkripsi data (RISIKO KECIL):** `secret-storage-cipher.ts` sudah punya jalur file-keyring AES-256-GCM
  untuk Linux (`keyFileFallback`); `safeStorage` hanya fallback. Cukup paksa jalur file + buang impor `electron`.
- **Tanpa display:** Computer Use/remote desktop/embedded browser di-skip (butuh layar).
- **Idempotency & reconnect:** Signal down / sesi kedaluwarsa harus auto-reconnect (crash-safe).
- **SQLite single-writer:** proses DB terpisah via child_process; jaga invariant OpenBot.

## Build order

1. **Vertical slice (paling dulu, membuktikan stack + de-risk protokol):** entry headless `hadam-server` yang meniru
   `server-safe-mode.ts` → `TeamStore` + `CentralAuthManager` (fetch Node) + **Node `TeamWebRtcBridge`**
   + `TeamWebRtcHostGateway` + control socket. **Exit criterion (WAJIB PASS): gerbang kompatibilitas protokol APK v1.4.15** —
   `GET compatibility` mengembalikan protokol yang APK terima (Langkah 1.5). Target: host sign-in ke akun openbot.run,
   publish host, muncul di daftar server APK. Tables: reuse. Routes: control + Signal.
2. **Must-haves:** Team API penuh (reuse `team-api/*`) di atas DataChannel; agent runtime `src/backend`
   + OpenCode provider; SQLite via child_process; workspace/attachments di `/data`.
3. **Should-haves:** memory guards + turn limit; Mobile Connect QR; auto-reconnect/restart recovery.
4. **Docker & deploy:** image linux/amd64 tanpa Electron/seccomp; compose untuk Synology; preflight.
5. **Fixes dari replica-entrepreneur** (setelah dijalankan) + **rebrand model** (tahap brand).

## Yang belum dikonfirmasi

- Antarmuka persis `AgentDatabaseHostProcess` (disimpulkan dari pemakaian; perlu baca `agent-database-protocol.ts`).
- Dependensi transitif tersembunyi ke Electron dari `RemoteScreenGateway`/`BrowserViewGateway` (akan di-stub no-op untuk headless).
- Pilihan library WebRTC Node final (node-datachannel vs werift) — ditentukan di tahap design/spike.