# Triase Audit 2026-12-07 — Hadam Server

> Sumber: laporan audit read-only sesi OpenCode `ses_db08e2343ffeoxJvuCp0zjjpRv`
> ("Comprehensive read-only project audit", 2026-12-07).
> Dokumen ini adalah **hasil triase ulang** terhadap commit/kode/docs terkini
> (HEAD `94e6e3c`). Bukan dari sesi audit — verifikasi dilakukan terpisah di sesi ini.
> Prinsip: **jangan ganggu server yang sudah bagus**. Tak ada perubahan kode runtime
> di pencatatan ini; fix dicatat sebagai antrean bila pemilik memutuskan.
>
> **Pembaruan triase 2026-12-09 (sesi 32, pemilik meminta pilihan):** antrean lama
> diverifikasi ulang terhadap kode terkini. Hasil: **H-02, M-03, L-02, M-04
> (rotasi env), M-09 (guard timeout shutdown), L-06 dikerjakan** (commit runtime
> menyusul dari sesi ini, e2e `scripts/headless-audit-queue-e2e.ts` +
> `HEADLESS_AUDIT_QUEUE_OK`). **H-03 ditunda** (context per-agent berisiko
> memutus login-sharing F-026; isolasi penuh tak dibutuhkan single-owner).
> **L-05 SUDAH TERTANGANI** — `toolCanUseTab` kini pola desktop
> (`headless-browser-host.ts:165-174`); catatan lama basi. **M-08 ditunda**
> (Docker hardening per-item butuh siklus NAS sendiri; server produksi stabil).
> **M-11 dilewati** (harness vitest rusak, tetapi bukti utama = 32+ e2e loopback
> hijau lokal+NAS; memperbaiki vitest bukan kebutuhan server). Bagian M-09
> DB child_process tetap **DITUNDA** (arsitektur besar). Item selain yang
> disebut tetap sesuai putusan sesi 6 di bawah.

## Keputusan kunci pemilik

| Topik | Keputusan | Bukti |
|---|---|---|
| `HADAM_AUTO_APPROVE` default | **Default ON dipertahankan** (keputusan sadar pemilik, 2026-12-05). Alasan: terlalu banyak klik allow/deny di server Docker tanpa UI. `HADAM_AUTO_APPROVE=false` = ask-first. | commit `b6a8836` "auto-approve tool/permission requests (HADAM_AUTO_APPROVE, default on)"; `server-main.ts:193` `env !== "false"`; memori F-007. **Bukan temuan baru** — audit H-01 menilainya sebagai risiko desain multi-user, verdict pemilik tetap single-owner trusted NAS. |
| Penggunaan | **Single-owner di NAS jaringan tepercaya.** NO-GO untuk multi-member tak tepercaya tetap berlaku sebagai batas, bukan pengerjaan sekarang. | verdict audit itu sendiri: GO terbatas single-owner. |

Artinya rekomendasi audit "default off + P0 di H-01/H-02/H-03" **tidak dipakai apa adanya**.
Yang diambil dari audit hanya item yang terbukti nyata **dan** bisa diperbaiki tanpa
mengganggu perilaku yang diinginkan pemilik.

## Klasifikasi

- **DITERIMA — catat, perbaiki bertahap**: nyata di kode terkini, perbaikan aman/terbatas.
- **DITERIMA SEBAGIAN**: nyata tapi rekomendasi audit terlalu jauh / bertentangan keputusan.
- **SUDAH TERTANGANI**: sudah dikerjakan/dijawab oleh kode atau keputusan existing.
- **DITUNDA**: nyata, tapi risiko perubahan > manfaat untuk server yang sudah jalan.
- **TIDAK BERLAKU / KELIRU**: bertentangan dengan kode/keputusan terkini.

## High

| ID | Putusan | Bukti terkini | Tindak lanjut aman |
|---|---|---|---|
| H-01 Auto-approve default ON | **DITERIMA SEBAGIAN** (fakta benar, rekomendasi ditolak) | `server-main.ts:193-197`; registry: `!workspaceSandboxed && shouldAutoApprove`; sandbox workspace hanya bila `access==="workspace"` (`ipc-agents.ts:126-128`), agent tanpa workspace enforcement memang dapat `dangerFullAccess` (`workspace-sandbox.ts:254`). Approval sensitif (`alwaysAsk`: media/credits/phone) tetap tak bisa di-bypass registry. Keputusan ON adalah permintaan pemilik (`b6a8836`, F-007). | **Pertahankan default ON.** Opsional aman: log keputusan auto-approve bila pemilik mau visibilitas; jangan ubah default. |
| H-02 `run_script` di proses server | **SELESAI (sesi 32)** — gate env `HADAM_BROWSER_RUN_SCRIPT`, default **off** | `headless-browser-host.ts` `AsyncFunction` kini hanya jalan bila env `true`; `evaluate` (konteks halaman) tetap tersedia. E2E `HEADLESS_AUDIT_QUEUE_OK` (default ditolak, `evaluate` jalan, on→`result=42`) + regresi browser-tools (dengan env on) hijau. | Pertahankan default off. Aktifkan hanya sadar-risiko. |
| H-03 Satu BrowserContext bersama | **DITUNDA (sesi 32)** — verifikasi ulang: risiko regresi > manfaat single-owner | `#context` tunggal (`:89`); `clearAgentSession` hanya menutup tab owner (`:250-265`), tidak membersihkan storage context. Context per-agent berisiko memutus login-sharing antar-agent (F-026) dan butuh pengujian menyeluruh. | Tunda sampai ada kebutuhan isolasi nyata (multi-user tak tepercaya). |
| H-04 Electron Proxy universal | **DITERIMA SEBAGIAN** | `electron-runtime-stub.ts:1-53` Proxy truthy untuk semua API; `tsconfig.json:6` memetakan `electron` ke stub. Benar meniadakan fail-fast, tetapi inilah enabler reuse modul upstream headless (terbukti jalan). | Jangan ganti wholesale. Langkah aman: fail-fast allowlist hanya untuk modul yang terbukti terpakai produksi headless, plus smoke test load. **Risiko regresi tinggi — DITUNDA sampai ada bukti eksploitasi konkret.** |
| H-05 Chromium `--no-sandbox` uid sama | **DITERIMA (diterima sebagai risiko)** | `CHROME_ARGS` (`:32`) + Dockerfile uid 1001 sama dengan server. | Dokumentasikan sebagai batas single-owner. Perbaikan nyata butuh user Chromium terpisah — effort besar, **DITUNDA**. |

## Medium

| ID | Putusan | Bukti / catatan |
|---|---|---|
| M-01 publishLoop menggantung + listener bocor | **SELESAI** (`3c715d5`, `67f6e5c`, `f0b2420`) | `waitForSignal` (`once`+race `signalClosed`/`error`+timeout 30s+cleanup) di `server-main.ts`; fiber gateway teramati via `Fiber.await`+`Exit.isFailure` (Effect v4). NAS: online stabil, tanpa crash. |
| M-02 Bridge langgar kontrak | **SELESAI sebagian** (`3c715d5`) | Signal `error` kini emit `"error"` resmi; `getIceServers()` mengembalikan ICE Signal (`state.iceServers`). `prepareSignal/setPrivateNetwork/egress*` tetap no-op (egress belum diimplementasikan). |
| M-03 `send()` tanpa backpressure | **SELESAI (sesi 32)** | `send()` kini menunggu `waitForWritableChannel` (queue 256KB, `bufferedamountlow`, stall-guard 60dtk) sebelum frame berikutnya — port pola desktop `team-webrtc.ts`. Threshold `DATA_CHANNEL_LOW_BYTES` kini dipakai. Regresi `BRIDGE_LOOPBACK_OK` hijau. | Pertahankan. |
| M-04 Seed provider tak bisa rotasi + LAN hardcode + HTTP | **DITERIMA SEBAGIAN — rotasi env SELESAI (sesi 32); sisanya diterima** | Fallback LAN `192.168.0.251:20129` (`server-main.ts`) memang ter-commit; sekarang env `HADAM_CUSTOM_PROVIDER_KEY`/`_BASE_URL` yang diisi **menang** atas nilai tersimpan (rotasi tanpa hapus file). HTTP LAN plaintext tetap (jangan paksa HTTPS — bisa memutus provider LAN pemilik). | Prosedur rotasi: set env lalu restart; atau hapus config untuk reset penuh. |
| M-05 Storage "pura-pura sukses" | **SELESAI** (`7aa43aa`) | Headless kini memakai `StorageUsageService` upstream nyata bila `storageSources` diberikan (`server-main` memasok database+mailbox+channels): usage/disk/diskUse/delete/clear dihitung dari disk. Stub valid lama hanya fallback untuk e2e tanpa sources. Bukti NAS: `HEADLESS_STORAGE_REAL_OK`. |
| M-06 Keyfile satu direktori dengan ciphertext | **SUDAH TERTANGANI (keterbatasan desain)** | `secret-storage.ts` memang AES-256-GCM + IV acak + `fsync` + `linkSync`/`wx` atomik; kunci di `/data` yang sama. Nilai enkripsi terbatas untuk volume-share — sudah diketahui sejak Langkah 2. Cukup dokumentasikan trust boundary (sudah). |
| M-07 Versi spoof 0.85 + kapabilitas parsial | **DITERIMA SEBAGIAN** | `HADAM_VERSION=0.85.0` di compose vs `0.0.0` Dockerfile adalah **eksperimen sadar** (commit `de56640`). Kapabilitas yang diiklankan kini ter-wire (e2e `SKILLS_MARKETPLACE_OK` semua CAP true). Sisa risiko route tak ter-wire 500 = F-005 (open, non-fatal). Triase: pertahankan; matriks advertised⇔route adalah pekerjaan hardening, bukan blocker. |
| M-08 Docker hardening | **DITERIMA SEBAGIAN — DITUNDA (sesi 32)** | Base tag tanpa digest, `bun install` tanpa `--production`, curl/unzip ikut, compose tanpa `cap_drop/limit/read_only/HEALTHCHECK`, `PATH=/data/.local/bin:...` di depan. Semua nyata. Tetap server sudah jalan produksi; ubah satu-per-satu di commit terpisah — **tidak dikerjakan sekarang** (tiap item butuh siklus uji NAS sendiri, manfaat kecil untuk single-owner). |
| M-09 Shutdown tak tertib; DB in-process | **DITERIMA SEBAGIAN — guard timeout SELESAI (sesi 32); DB child_process DITUNDA** | Shutdown kini menutup semua service (`server-main`: browser/workflows/providerRuntimes/apps/mcp/relay/mcpOAuth/events/email) dengan guard timeout 45dtk → paksa `exit(1)`. DB `new OpenBotDatabase(dir, null)` in-process tetap — kembali ke child_process = arsitektur besar, **DITUNDA**. |
| M-10 `JSON.parse(JSON.stringify(undefined))` throw | **SELESAI** (`1c4515d`) | `toJsonValue` guard `undefined → null` di `provider-visibility.ts` untuk kedua view (`legacyProviderView`/`hiddenAgentView`). E2e `HEADLESS_PROVIDER_VISIBILITY_OK`. |
| M-11 Harness test rusak | **DILEWATI (sesi 32)** | `vitest.config.ts` impor `@solidjs/vite-plugin` & rujuk `tools/vitest/*`, `setupTests.ts`, `tsconfig.web.json` yang tidak ada di tree (glob kosong); `package.json` hanya punya `typecheck:node`. Bukti utama kini 32+ e2e loopback manual hijau lokal+NAS — memperbaiki vitest bukan kebutuhan server. Perbaikan ditunda sampai ada kebutuhan nyata. |
| M-12 E2E bisa sentuh data produksi | **SELESAI** (`f7352f8`) | Helper `scripts/e2e-data-dir.ts`: default temp dir baru, tolak eksplisit path produksi `/data` (termasuk turunannya). Diterapkan ke 9 script e2e; marketplace e2e memulihkan agent-limit awal. |
| M-13 Dokumen drift | **SELESAI sebagian** | Design lama sebut SQLite child_process & browser/marketplace di luar scope; header progress/architecture basi; README `POST /v1/mobile-connect` & uid 1000 keliru; email pribadi di progress. **Sudah disinkronkan** di `design-document.md`, `progress.md`, `architecture.md` (+ dokumen ini, diperbarui sesi 6). README belum disentuh. Acceptance PRD/design masih unchecked — centang berbasis bukti adalah pekerjaan lanjutan. |
| M-14 Snapshot baca password + mahal + mutasi DOM | **SELESAI sebagian** (`b4df2c2`, `8b05df7`, `17deb65`) | Masking password: nilai input `type=password` tak pernah dikirim (kini di dalam `page.evaluate` terstruktur). Koleksi elemen kini satu evaluate DOM (bukan locator per-elemen) — sekaligus memperbaiki snapshot 0 elemen di container. Sisa: biaya `networkidle`+400ms dan kecepatan koleksi belum dioptimasi. Bukti NAS: `HEADLESS_BROWSER_PASSWORD_MASK_OK`. |

## Low

| ID | Putusan | Catatan |
|---|---|---|
| L-01 Control status bocorkan email; route tanpa auth | **DITERIMA (diterima lokal)** | Socket Unix `0600` + cek direktori privat (`control-server.ts:144-158`); TCP dev hanya `127.0.0.1` (`:160-168`). Email di status benar. Dapat diterima untuk socket lokal pemilik. |
| L-02 Parsing model `split(":")` | **SELESAI (sesi 32)** | `server-main.ts` kini split pada `:` pertama (`indexOf`), nama bertanda titik dua utuh. | - |
| L-03 `mcpServers: () => []` + log signed-out berulang | **DITERIMA (rendah)** | MCP kosong permanen dari wiring ini; log tiap 5 dtk selama signed-out. Kosmetik/observabilitas. |
| L-04 Permukaan dependensi lebar | **DITERIMA (ditunda)** | `electron-updater`, SDK Anthropic/Claude, 1Password, WhatsApp, Solid ikut ter-install; Playwright 1.49.1 lama. Trimming = risiko regresi build; lakukan hanya dengan bukti e2e penuh. |
| L-05 Otorisasi tab | **SUDAH TERTANGANI (sesi 32 — catatan lama basi)** | `toolCanUseTab` headless kini pola desktop (`headless-browser-host.ts:165-174`: cocok thread lalu agent; tab tanpa owner boleh dipakai). Jalur takeover/vault registry desktop-style juga cek owner. Bukan lagi antrean. |
| L-06 Artefak `tsbuildinfo` ter-track | **SELESAI (sesi 32)** | `*.tsbuildinfo` masuk `.gitignore`; tiga file di-untrack (`git rm --cached`). Working tree kini bersih dari churn tsbuildinfo. |
| L-07 `as never`/`any` | **DITERIMA (informational)** | Cast di wiring adalah akar kelas bug encode historis (F-005/F-012). Adapter bertipe = refactor besar, ditunda. |
| L-08 Workflow `turnAnswer`/`post` stub | **DITERIMA (sesuai desain)** | `headless-workflow-services.ts:35,54`: `turnAnswer: () => null`, `post → failure "no-channel"`. Ini desain opsi B (kanal/media non-goal) yang sudah terbukti `WORKFLOWS_LIST 0`. Cukup terlihat eksplisit di docs. |

## Yang sudah terbukti kuat (jangan diganggu)

- Container non-root uid 1001 + `tini`; `bun install --frozen-lockfile`; pin `opencode-ai` & Playwright.
- Control socket `0600` + cek direktori privat + TCP dev loopback + batas body 4096.
- Secret storage AES-256-GCM (IV acak, `fsync`, pembuatan kunci atomik).
- Browser dibatasi 2 tab; ICE grace-recovery 8s di bridge.
- E2E loopback: `SKILLS_MARKETPLACE_OK` (semua CAP true), `HEADLESS_SKILL_TOOLS_OK`,
  `STORAGE_USAGE_OK`, `AGENT_LIMIT_OK`.
- Cherry-pick 0.85 C1/C2/C6 + fix F-012/F-013 sudah ter-commit & terverifikasi lokal.

## Antrean perbaikan aman (satu commit per fix, buktikan lokal dulu)

Urutan yang disarankan — semuanya opsional atas keputusan pemilik:

**Sudah selesai (sesi 6, HEAD `17deb65`):** item 1 (M-14 masking), 2 (M-02 sebagian), 3 (M-10), 4 (M-01 + fix regresi Effect API), 5 (M-12). M-05 storage nyata selesai di luar antrean awal (item 8 digantikan implementasi nyata, bukan error unavailable).

**Selesai sesi 32 (2026-12-09):** H-02 gate `run_script` (env, default off), M-03 backpressure `send()`, L-02 split-first-colon, M-04 rotasi env menang, M-09 guard timeout shutdown, L-06 untrack `*.tsbuildinfo`. Bukti: `HEADLESS_AUDIT_QUEUE_OK` + regresi browser-tools/login/view + bridge loopback + google-workspace/relay/mcp/batch1.

**Sisa antrean (ditunda/dilewati — hanya bila diminta):**

1. **BrowserContext per-agent** (H-03) — ditunda: risiko regresi login-sharing > manfaat single-owner.
2. **Docker hardening** (M-08) — ditunda: per-item butuh siklus NAS sendiri.
3. **Harness vitest** (M-11) — dilewati: bukti utama adalah e2e loopback.
4. **DB child_process** (M-09 sebagian) — ditunda: arsitektur besar.

L-05 **bukan** antrean lagi (sudah tertangani). F-005 (route admin 500 non-fatal) tetap open non-blocker.

Dilarang menggabung item-item di atas jadi satu commit besar. Setiap fix:
typecheck file terkait + e2e loopback relevan hijau sebelum push (pola
`update-hadam-cherrypick`).

## Koreksi terhadap laporan audit

- **L-05 sudah tertangani (sesi 32)**: `toolCanUseTab` kini pola desktop; bukan lagi antrean. (Koreksi sesi 6 di bawah sudah basi.)
- **H-01**: rekomendasi "default off" bertentangan keputusan pemilik yang terdokumentasi
  (`b6a8836`, F-007) dan alasan operasionalnya sah untuk single-owner NAS tanpa UI.
  Risiko tetap dicatat sebagai batas pemakaian.
- **M-07**: `HADAM_VERSION=0.85.0` adalah eksperimen sadar commit `de56640`, bukan
  penyembunyian; kapabilitas terkait sudah terverifikasi e2e.
- **M-13**: sebagian drift kini sudah disinkronkan oleh pencatatan ini.

## Status pencatatan (2026-12-07, diperbarui sesi 6; triase ulang sesi 32)

- Dokumen diperbarui: `design-document.md`, `docs/memory-bank/progress.md`,
  `docs/memory-bank/architecture.md`, dokumen ini, memori `.opencode/skills/hadam/SKILL.md` (F-014 + sesi 6).
- Fix kode sesi 6 (HEAD `17deb65`): M-12, M-14 sebagian, M-10, M-01/M-02 sebagian, M-05, + snapshot evaluate.
  Bukti NAS: online stabil, `HEADLESS_STORAGE_REAL_OK`, `HEADLESS_BROWSER_PASSWORD_MASK_OK`.
- Triase ulang sesi 32 (2026-12-09): H-02/M-03/L-02/M-04(rotasi)/M-09(guard)/L-06 selesai;
  H-03/M-08 ditunda, M-11 dilewati, L-05 sudah tertangani. Lihat catatan di kepala dokumen.
- Perintah mutasi (rebuild NAS, rotasi, untrack, perubahan approval) tetap butuh konfirmasi pemilik — sesi 32 dieksekusi atas instruksi eksplisit pemilik.
