# Hadam Server — Docker (Synology NAS)

Server headless (tanpa Electron, tanpa seccomp) untuk Synology x86_64. Menjalankan host OpenBot
lengkap: DB + mailbox + AgentService + TeamApiServer + gateway + Signal, dengan auto-reconnect.

## Build & jalankan

```sh
# di dalam repo, di host Synology (Docker/Container Manager)
docker compose -f docker/compose.yaml build
docker compose -f docker/compose.yaml up -d
docker logs -f hadam
```

Image: `node:24-bookworm-slim` + `bun` + `opencode-ai` (OpenCode di PATH). Tanpa Electron, tanpa
`--security-opt seccomp`. Data di volume `hadam-data` → `/data`.

## Sign-in ke akun openbot.run

Control socket di `/run/openbot/control.sock` (HTTP form, `key=value`):

```sh
# 1. minta kode (ganti email)
docker exec hadam curl -s --unix-socket /run/openbot/control.sock \
  -X POST -d "email=you@example.com" http://localhost/v1/login/start
# -> challenge=<id>

# 2. verifikasi kode dari email
docker exec hadam curl -s --unix-socket /run/openbot/control.sock \
  -X POST -d "challenge=<id>" -d "code=<kode>" http://localhost/v1/login/verify
# -> account=signed_in

# status
docker exec hadam curl -s --unix-socket /run/openbot/control.sock http://localhost/v1/status
```

Setelah sign-in, host publish ke Signal otomatis (lihat `Host is online on Signal` di log).

## Pairing APK (OpenBot v1.4.15)

Di HP, sign-in ke akun yang sama (email di atas). "Hadam Server" muncul di daftar server →
buka → chat agent. (Mobile Connect QR: `POST /v1/mobile-connect` di control socket.)

## OpenCode

CLI ter-install di image (`/usr/local/bin/opencode`, `OPENBOT_OPENCODE_PATH`). Provider
"opencode" terdeteksi otomatis. Model free OpenCode tanpa sign-in.

## Ganti model (rebrand model)

Default provider/model agent diatur via env (tanpa ubah kode):

```yaml
environment:
  HADAM_DEFAULT_PROVIDER: opencode
  HADAM_DEFAULT_MODEL: opencode/<model-id>
```

Model-id yang tersedia = yang diiklankan OpenCode (lihat log `A provider listed its models`).
Setelah ubah env: `docker compose up -d` (restart). Agent yang sudah ada tetap pakai model lamanya;
ubah per-agent di setelan APK, atau buat agent baru untuk model default baru.

Untuk model **generate** (image/video), pilih provider/model yang mendukungnya; titik tukar sama
(env di atas atau setelan agent di APK).

## Catatan

- Build image dilakukan di Synology (bukan mesin dev). `docker compose build` menarik deps & CLI.
- Untuk update: `docker compose build && docker compose up -d` (data tetap di volume).
- Keamanan: container non-root (uid 1000), `no-new-privileges` opsional, tanpa mount docker.sock.