# PRD: Hadam Server

## Ringkasan
- **Satu kalimat**: Server headless (tanpa Electron) hasil fork OpenBot untuk Synology NAS, yang bisa dipairing dengan APK OpenBot v1.4.15 lewat akun openbot.run.
- **Tujuan peluncuran**: Server jalan di Docker Synology (x86_64) tanpa seccomp kustom, sign-in ke akun openbot.run, dan APK stock connect & menjalankan agent OpenCode. (Target terukur: pairing sukses + 1 turn agent selesai.)
- **Target user**: Pemilik NAS (Royale@BlackBox) yang ingin OpenBot sebagai always-on server di rumah tanpa Electron/seccomp.
- **Masalah**: Image resmi OpenBot = Electron + butuh seccomp user-namespace; Docker Synology (DSM) tak mendukungnya → server gagal start.
- **Solusi yang ada dan kekurangannya**: Jalankan image resmi di device lain (bisa, tapi bukan di NAS). Self-host account service penuh (tak menyelesaikan APK stock). → Kita fork runtime server jadi headless.

## Must-have (MVP)
| ID | Fitur | Kriteria sukses (bisa diuji) | Prioritas |
|---|---|---|---|
| REQ-001 | Entry headless `hadam-server` (reuse server-mode + safe-mode bootstrap) | proses start tanpa Electron, control socket `/run/openbot/control.sock` jawab `GET /v1/status` | P0 |
| REQ-002 | Sign-in akun openbot.run (email/claim) via CentralAuthManager + fetch Node | `POST /v1/login/start`→`verify` sukses, sesi tersimpan di `/data` | P0 |
| REQ-003 | Node WebRTC host transport (ganti TeamWebRtcBridge Electron) | host publish, `gateway.start` sukses, Signal connect | P0 |
| REQ-004 | Team API `/v1/*` (reuse team-api-server) di atas DataChannel | klien (APK) lihat agent & kirim pesan, protokol cocok v1.4.15 | P0 |
| REQ-005 | Agent runtime `src/backend` + provider OpenCode | 1 turn OpenCode selesai, balasan masuk chat | P0 |
| REQ-006 | SQLite via proses DB child_process + workspace di `/data` | `openbot.db` terbaca, file workspace tersimpan di volume | P0 |
| REQ-007 | Docker image linux/amd64 tanpa Electron & tanpa seccomp kustom | `docker run` (tanpa `--security-opt seccomp`) start & `openbot status` OK | P0 |
| REQ-008 | Mobile Connect QR pairing | `POST /v1/mobile-connect` hasilkan tiket, APK scan → connect | P1 |

## Should / Could
- Memory guards + turn limit (should): cgroup v2, queue saat memori rendah.
- Auto-reconnect + restart recovery (should): Signal down / sesi expired → pulih sendiri.
- Rebrand model ke model generate (could): disiapkan di tahap brand, abstraksi provider mudah ditukar.

## Not in MVP
- Computer Use / remote desktop / embedded browser: butuh display, tak untuk NAS headless.
- Renderer SolidJS UI: server headless.
- Self-host account service + Signal + TURN sendiri: APK stock tetap ke openbot.run (issue #1263).
- Billing Stripe, relay Slack/Discord/Telegram/WhatsApp, marketplace, mobile OTA: di luar kebutuhan.

## Metrik sukses
| Metrik | Target | Cara ukur | Periode |
|---|---|---|---|
| Pairing APK sukses | 1x scan → connect | log gateway + APK online | saat build |
| Turn agent selesai | ≥1 turn OpenCode | chat balasan di APK | saat build |
| Start tanpa seccomp | container up | `docker logs` + `openbot status` | saat build |

## Constraint
- Budget: TBD (non-komersial, reuse kode).
- Deadline: TBD.
- Platform: Docker linux/amd64 di Synology DSM (x86_64).
- Keamanan & privasi: reuse model keamanan OpenBot; ganti `safeStorage` dengan keyring+cipher non-Electron; redact secrets di semua jalur.

## AI dalam produk
- Data yang boleh dibaca AI: workspace agent, percakapan, file `/data`.
- Aksi yang butuh konfirmasi user: approval agent (reuse AttentionRegistry), delete, deploy.
- Perilaku saat AI gagal: queue + retry + backup model (reuse OpenBot).

## Definition of Done (MVP)
- [ ] Semua P0 (REQ-001..007) berfungsi
- [ ] Alur utama: server sign-in → APK pairing → 1 turn agent selesai
- [ ] Error dasar (Signal down, sesi expired) ditangani
- [ ] Image jalan di Synology tanpa seccomp kustom

## Open questions
- Versi protokol Team API persis yang didukung APK v1.4.15 (cek jendela 60 hari saat build).
- Library WebRTC Node final (node-datachannel vs werift) — spike di Langkah 3.
- Antarmuka `AgentDatabaseHostProcess` persis (baca `agent-database-protocol.ts`).

---
## Handoff Context
- Stage: prd
- App: Hadam Server
- Level user: developer (pemilik NAS)
- Platform: Docker linux/amd64 (Synology x86_64)
- Constraint: non-komersial, reuse OpenBot, tanpa Electron/seccomp
- Keputusan disepakati: fork komponen server; pairing via akun openbot.run; provider OpenCode; NAS x86_64
- Open questions: protokol APK v1.4.15; lib WebRTC Node; antarmuka DB host process