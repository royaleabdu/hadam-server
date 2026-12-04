# Tech Stack

| Lapisan | Pilihan | Alasan singkat | Alternatif yang ditolak dan sebabnya |
|---|---|---|---|
| Runtime | Bun 1.4.2 + Node 24 | OpenBot workspace = Bun; reuse lockfile & build | – |
| Bahasa | TypeScript | repo OpenBot TS; reuse types & contracts | – |
| Host WebRTC | node-datachannel (libdatachannel) + ws | peer Node headless, prebuilt binary, peran host, DataChannel | werift (spike; kurang matang), wrtc (usang) |
| Database | SQLite `node:sqlite` + proses DB child_process | OpenBot sudah pakai; ganti utilityProcess→child_process | Postgres (tak perlu; schema OpenBot SQLite) |
| Effects | Effect 4.0.0 | domain service OpenBot | – |
| Account | CentralAuthManager + fetch Node | sign-in openbot.run; reuse | self-host account (tak selesaikan APK stock) |
| Secret | keyring file + AES cipher | ganti safeStorage Electron | safeStorage (Electron-only) |
| Provider | OpenCode CLI (pin via native-runtime) | free, tanpa sign-in; default | Claude/Codex (nanti) |
| Deploy | Docker linux/amd64 (Synology x86_64) | tanpa Electron/seccomp | image resmi (butuh seccomp) |
| Testing | E2E script (reuse pola `scripts/*-e2e.ts`) | verifikasi nyata, artifact JSON | unit test (OpenBot batasi) |

## Prinsip
- Stack paling sederhana yang memenuhi design document: reuse OpenBot, ganti hanya shell Electron.
- Setiap pilihan diturunkan dari kebutuhan (headless, tanpa seccomp, pairing APK stock).
- Dependensi baru (node-datachannel) wajib punya alasan & rollback: jika gagal, fallback jalankan renderer headless (Electron tanpa jendela) — bukan "tanpa Electron" tapi tetap jalan.