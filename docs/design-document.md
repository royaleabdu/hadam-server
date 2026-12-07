# Design Document: Hadam Server

## Scope dan non-goals
- **Dalam scope**: entry headless Bun/Node; reuse `server-mode.ts` + bootstrap ala `server-safe-mode.ts`; Node WebRTC host transport (ganti `TeamWebRtcBridge`); reuse `team-api-server` + `team-api/*`; reuse `src/backend` agent runtime + OpenCode; keyring+cipher non-Electron; Docker linux/amd64. **Sinkronisasi 2026-12-07:** DB dibuka in-process (bukan child_process); browser headless Playwright + skills/marketplace/files kini **in-scope** untuk headless (lihat design browser/workflow/skills masing-masing) — baris lama "SQLite child_process" & "Di luar scope: embedded browser/marketplace" adalah desain awal.
- **Di luar scope**: UI/renderer; Computer Use/remote desktop; self-host account/Signal; billing/relay/OTA.

## Alur user
1. **Server start** → `hadam-server` bangun `TeamStore` + `CentralAuthManager` + Node bridge + `TeamWebRtcHostGateway` + control socket → jika belum sign-in, tunggu `login`.
2. **Sign-in** → `openbot login` (email/claim) → `POST /v1/login/start`→`verify` → sesi di `/data` → `issueRemoteHostTicket` → `gateway.start(hostId, signalUrl, ticket, localApiPort)`.
3. **Pairing APK** → `openbot mobile-connect` → tiket 2 menit → APK scan → sign-in akun openbot.run → lihat server → WebRTC via Signal → Team API.
4. **Turn agent** → APK kirim pesan → Team API route → AgentService → OpenCode CLI → event balik → balasan di chat.
5. **Edge**: Signal down → auto-reconnect; sesi expired → re-login; memori rendah → queue.

## Perilaku fitur
### REQ-001 Entry headless
- Perilaku: proses start tanpa Electron; control socket Unix `0600` di `/run/openbot`.
- Input: env `HADAM_DATA_DIR` (default `/data`), `OPENBOT_AUTH_API_URL`, `OPENBOT_REMOTE_SIGNAL_URL`.
- Output: `GET /v1/status` → `key=value`.
- Edge: `HADAM_DATA_DIR` tak writable → exit non-zero + pesan.
- Error: gagal bind socket → log + exit.

### REQ-003 Node WebRTC host transport
- Perilaku: implementasi ulang `TeamWebRtcBridge` (EventEmitter + method Effect) pakai libdatachannel + `ws`; peran `host`; DataChannel `rpc/events/files/desktop`.
- Input: `connect({peerId, signalUrl, token, peer:"host"})`, `send(peerId, channel, data)`.
- Output: event `incoming/connected/data/disconnected/...` sama seperti bridge Electron.
- Edge: ICE gagal → `error` event; Signal close → `signalClosed` + reconnect.
- Error: library gagal load → `RemoteWorkflowError`.

### REQ-005 Agent runtime + OpenCode
- Perilaku: reuse `src/backend`; provider OpenCode sebagai default; DB in-process di headless (sinkronisasi 2026-12-07).
- Input: pesan Team API → AgentService.sendMessage.
- Output: turn selesai → balasan.
- Edge: approval → **headless default auto-approve** (`HADAM_AUTO_APPROVE`, default on; keputusan pemilik — lihat memori hadam F-007). `HADAM_AUTO_APPROVE=false` memulihkan ask-first. Provider error → backup/retry.
- Error: OpenCode CLI hilang → download/pin (reuse native-runtime).

### REQ-007 Docker tanpa seccomp
- Perilaku: image Bun/Node + OpenCode + runtime deps; tanpa Electron, tanpa `--security-opt seccomp`.
- Output: `docker run` → `openbot status` OK.
- Edge: `/dev/shm` kecil → pakai `/tmp`.
- Error: versi protokol APK mismatch → "update required".

## Model data / state
| Entitas | Field | Tipe | Aturan |
|---|---|---|---|
| openbot.db | (reuse schema OpenBot) | SQLite | migration runner OpenBot, tak diubah |
| host session | token, serverId, signalUrl, ticket | file `/data` | cipher non-Electron |
| keyring | kunci enkripsi data | file `0600` | ganti safeStorage |

Tidak ada tabel baru. State host = `TeamStore` (reuse).

## Acceptance criteria
- [ ] REQ-001: `curl --unix-socket /run/openbot/control.sock .../v1/status` → 200 `key=value`
- [ ] REQ-002: login email sukses, sesi di `/data`
- [ ] REQ-003: `gateway.start` sukses, log "host waiting"
- [ ] REQ-004: APK lihat agent, kirim pesan
- [ ] REQ-005: turn OpenCode selesai, balasan muncul
- [ ] REQ-006: `openbot.db` terbaca, workspace di `/data`
- [ ] REQ-007: container start tanpa seccomp, `openbot status` OK
- [ ] REQ-008: mobile-connect QR → APK connect

## Keputusan terbuka
- Lib WebRTC Node (node-datachannel vs werift) — spike Langkah 3.
- Antarmuka `AgentDatabaseHostProcess` persis — Langkah 5b.
- Versi protokol APK v1.4.15 — **ditangani gerbang dini Langkah 1.5** (exit criterion vertical slice).