# Recon map: OpenBot (server headless untuk Synology NAS + pairing APK)

Scope: Ekstraksi **server/host runtime** OpenBot menjadi proses headless tanpa Electron yang jalan di Docker Synology (tanpa seccomp user-namespace), dan pairing dengan APK OpenBot v1.4.15 yang sudah ada.
For: Pemakaian pribadi non-komersial di NAS sendiri (PolyForm Noncommercial 1.0.0 mengizinkan).
Date: 2026-12-04

## Sources

| # | source | URL | notes |
| --- | --- | --- | --- |
| 1 | repo utama | https://github.com/nightly-labs/openbot | Electron + SolidJS, Bun workspace, 6.6k commits |
| 2 | docker.md | docs/docker.md | Image resmi = AppImage (Electron) di dalam container + seccomp |
| 3 | self-hosted-server.md | docs/self-hosted-server.md | "Server" = build Linux penuh, `OPENBOT_SERVER=1`, Xvfb, control socket |
| 4 | self-hosting.md | docs/self-hosting.md | Account service (Cloudflare) + Signal + TURN untuk remote access |
| 5 | ARCHITECTURE.md + structure.md | docs/architecture/ | Peta workspace, arah dependensi, kepemilikan state |
| 6 | APK lokal | `OpenBot - v1.4.15.apk` | Klien Android yang harus tetap dipakai apa adanya |

## Core loop

Menjalankan satu **Remote host** milik sebuah akun: host sign-in ke akun, tersambung ke Signal, lalu klien (desktop/web/phone) yang sign-in ke akun yang sama bisa connect ke host lewat WebRTC (Signal + TURN) dan mengendalikan agent AI (Codex/Claude/Grok/dll) yang punya workspace, queue, dan file sendiri. Server **tidak membuka port**; semua koneksi keluar.

## Temuan arsitektur (kunci untuk keputusan)

- **"Server" OpenBot = aplikasi Electron penuh** yang dijalankan headless di bawah Xvfb dengan `OPENBOT_SERVER=1` (`src/main/server-mode.ts`). Tidak ada mode server non-Electron di repo asli.
- **Kenapa gagal di Synology:** image resmi butuh `--security-opt seccomp=seccomp.json` agar Electron sandbox bisa membuat user namespace, plus `--shm-size 1g`. Docker/Container Manager Synology (DSM) tidak mendukung profil seccomp kustom / user namespace dengan baik → Electron sandbox gagal start.
- **Komponen yang benar-benar "server"** (tidak butuh layar/Electron): `src/backend` (agent runtime, provider adapter, event store, queue, browser host), `src/main/team-api/*` (Team API host routes), `src/main/server-mode.ts` (control socket + publish host), `packages/contracts` (wire protokol Team API, beku), `packages/team-client` (WebRTC framing).
- **Komponen yang mengikat ke Electron:** lifecycle `src/main`, IPC trusted, renderer SolidJS, embedded browser (Chromium), Computer Use/remote desktop (butuh display). Ini yang harus diganti/disisihkan.
- **Pairing APK (v1.4.15):** APK stock memakai account service `openbot.run`. Dua jalur:
  1. **Email sign-in** di HP → HP selalu pakai `openbot.run`, melihat semua server akun itu. Host harus jadi Remote host akun `openbot.run` (sign-in `openbot login`, connect ke `signal.openbot.run`).
  2. **Mobile Connect QR** (`openbot mobile-connect`) → tiket sekali pakai, kadaluarsa 2 menit.
  - **Konsekuensi:** agar APK **tanpa modifikasi** connect, server kita harus: sign-in ke akun openbot.run, connect ke Signal openbot.run, dan bicara **Team API protokol yang didukung APK v1.4.15** (jendela dukungan 60 hari).
- **Opsi self-host penuh** (account service + Signal + TURN sendiri) **tidak** menyelesaikan APK stock: email sign-in HP tetap ke openbot.run, dan tiket openbot.run tidak berlaku untuk Signal lain (issue #1263). Jadi self-host penuh hanya berguna kalau APK juga di-build ulang untuk service sendiri.

## Screens

Tidak relevan secara langsung — kita tidak meng-clone UI. Yang "dilihat" adalah permukaan kontrak, bukan layar. Peta permukaan:

| ID | permukaan | cara akses | purpose | catatan |
| --- | --- | --- | --- | --- |
| P01 | Control socket | `/run/openbot/control.sock` (HTTP form) | login, status, mobile-connect, name, logout | `src/main/server-mode.ts` |
| P02 | Account client | keluar ke `api.openbot.run` | sign-in email/klaim, sesi, tiket koneksi | reuse protokol auth-api |
| P03 | Signal client | `wss://signal.openbot.run/v1/signal` | SDP/ICE, tiket, TURN creds | reuse `packages/team-client` |
| P04 | Team API host | WebRTC DataChannel (in-process) | semua route `/v1/*` yang dibaca klien | `src/main/team-api/*`, protokol beku |
| P05 | Agent runtime | in-process | provider CLI, queue, SQLite `openbot.db`, workspace | `src/backend/*` |
| P06 | Mobile Connect | QR dari control socket | pairing HP sekali pakai | tiket 2 menit |

## Flows

```
F01 Server jadi Remote host sebuah akun
    P01 login (email/klaim) -> P02 sesi akun -> publish host -> P03 connect Signal
    happy path: sign-in sekali, lalu auto-reconnect
    edge: sesi kedaluwarsa, Signal down, jendela protokol 60 hari

F02 HP (APK stock) connect ke server
    HP sign-in akun sama (openbot.run) -> lihat server -> WebRTC via Signal -> Team API
    edge: tiket Mobile Connect 2 menit, TURN bila beda jaringan

F03 Agent menjalankan turn
    klien kirim pesan -> Team API route -> AgentService -> provider CLI -> event balik
    edge: approval, queue, memory, restart recovery
```

## Components (kontrak yang harus dipenuhi)

| komponen | varian | states | dipakai pada |
| --- | --- | --- | --- |
| Team API route | puluhan route `/v1/*` + capability opsional | ok, error codes beku | P04 |
| WebRTC framing | DataChannel + framed messages | connect, recover, close | P03/P04 |
| Control socket | form `key=value` | ok, error | P01 |
| Provider adapter | Codex/Claude/Grok/OpenCode/ACP | idle, turn, error | P05 |

## Inferred data model

```
openbot.db (SQLite)  sumber kebenaran: agents, conversations, queues, reactions,
             attachments, provider-session bindings, routines, channels, threads
             evidence: structure.md "State ownership"; confidence: high
Account (D1/Cloudflare)  akun, membership, invitation, logical session, connection ticket
             evidence: self-hosting.md; confidence: high
Host session  token sesi akun + identitas host + Signal ticket
             evidence: server-mode.ts, control socket; confidence: high
```

Relationships: Account 1-n Host, Account 1-n Membership, Host 1-n Agent, Agent 1-n Thread/Queue/Message.

## Feature matrix

See `features.csv`. Must: 7, should: 3, could: 2, skip: 4.

## Out of scope (cannot or should not be cloned)

- **Renderer UI / Electron shell** — tidak dibutuhkan untuk server headless.
- **Computer Use / remote desktop / embedded browser Chromium** — butuh display; tidak untuk NAS headless (bisa dikecualikan).
- **Cloudflare account service penuh, billing Stripe, hosted servers, Slack/Discord/Telegram/WhatsApp relay, mobile OTA, marketplace** — di luar kebutuhan "server di NAS + APK pair".
- **Merek/logo/copy OpenBot** — clean-room, akan di-rebrand (tahap brand).

Lingkungan build: Synology **x86_64** (Intel/AMD) — build & run native linux/amd64, tanpa QEMU. Host: `Royale@BlackBox`.

## Size

Permukaan kontrak ~6, flows 3, entities 3. Hard parts: (1) memisahkan runtime dari Electron tanpa merusak IPC/trust boundary, (2) menjalankan Signal+WebRTC client headless, (3) mempertahankan protokol Team API yang kompatibel APK v1.4.15, (4) SQLite + provider CLI di container tanpa display. Size: **XL** (perlu rescope — lihat open questions).