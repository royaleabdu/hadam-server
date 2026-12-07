# Triase Audit 2026-12-07 — Hadam Server

> Sumber: laporan audit read-only sesi OpenCode `ses_db08e2343ffeoxJvuCp0zjjpRv`
> ("Comprehensive read-only project audit", 2026-12-07).
> Dokumen ini adalah **hasil triase ulang** terhadap commit/kode/docs terkini
> (HEAD `94e6e3c`). Bukan dari sesi audit — verifikasi dilakukan terpisah di sesi ini.
> Prinsip: **jangan ganggu server yang sudah bagus**. Tak ada perubahan kode runtime
> di pencatatan ini; fix dicatat sebagai antrean bila pemilik memutuskan.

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
| H-02 `run_script` di proses server | **DITERIMA** (nyata, prioritas perbaikan berikutnya bila pemilik setuju) | `headless-browser-host.ts:426-431` `AsyncFunction(...helpers, source)` dijalankan di proses Bun server; `#runScript` terpanggil dari tool `run_script` (default browser ON). `evaluate` hanya `page.evaluate` (konteks halaman) — aman secara konteks, tetap permukaan berbahaya. | Usulan aman: gate `run_script`/`evaluate` dengan env default **off-style** (Hadam tak mengandalkan keduanya untuk fitur inti), atau jalankan script hanya via `page.evaluate`. Ubah jadi satu commit terpisah + e2e proof. **Jangan digabung dengan perubahan lain.** |
| H-03 Satu BrowserContext bersama | **DITERIMA** | `#context` tunggal (`:60,68-72`); `clearAgentSession` hanya menutup tab owner (`:181-196`), tidak membersihkan storage context. | Perbaikan bertahap: context per `ownerAgentId`, dispose saat `clearAgentSession`. Butuh pengujian login/cookie antar-agent. |
| H-04 Electron Proxy universal | **DITERIMA SEBAGIAN** | `electron-runtime-stub.ts:1-53` Proxy truthy untuk semua API; `tsconfig.json:6` memetakan `electron` ke stub. Benar meniadakan fail-fast, tetapi inilah enabler reuse modul upstream headless (terbukti jalan). | Jangan ganti wholesale. Langkah aman: fail-fast allowlist hanya untuk modul yang terbukti terpakai produksi headless, plus smoke test load. **Risiko regresi tinggi — DITUNDA sampai ada bukti eksploitasi konkret.** |
| H-05 Chromium `--no-sandbox` uid sama | **DITERIMA (diterima sebagai risiko)** | `CHROME_ARGS` (`:26`) + Dockerfile uid 1001 sama dengan server. | Dokumentasikan sebagai batas single-owner. Perbaikan nyata butuh user Chromium terpisah — effort besar, **DITUNDA**. |

## Medium

| ID | Putusan | Bukti / catatan |
|---|---|---|
| M-01 publishLoop menggantung + listener bocor | **SELESAI** (`3c715d5`, `67f6e5c`, `f0b2420`) | `waitForSignal` (`once`+race `signalClosed`/`error`+timeout 30s+cleanup) di `server-main.ts`; fiber gateway teramati via `Fiber.await`+`Exit.isFailure` (Effect v4). NAS: online stabil, tanpa crash. |
| M-02 Bridge langgar kontrak | **SELESAI sebagian** (`3c715d5`) | Signal `error` kini emit `"error"` resmi; `getIceServers()` mengembalikan ICE Signal (`state.iceServers`). `prepareSignal/setPrivateNetwork/egress*` tetap no-op (egress belum diimplementasikan). |
| M-03 `send()` tanpa backpressure | **DITERIMA** | `send` frame semua payload lalu `target.send` berurutan (`:170-176`); `bufferedAmountLowThreshold` diset (`:422`) tak pernah ditunggu. File/workflow besar berisiko memori. Fix: tunggu drain bila `bufferedAmount` lewat ambang. |
| M-04 Seed provider tak bisa rotasi + LAN hardcode + HTTP | **DITERIMA SEBAGIAN** | Fallback LAN `192.168.0.251:20129` (`server-main.ts:124`) memang ter-commit di kode+compose; update existing mempertahankan `baseUrl` lama & `apiKey` lama (`:148-160`) → rotasi via env tak berdampak (kecuali hapus file config). HTTP LAN plaintext benar. Tetapi IP LAN adalah instalasi pemilik sendiri dan key sudah via `.env` tak ter-commit. Tindak aman: dokumentasikan prosedur rotasi (hapus config→seed ulang); jangan paksa HTTPS yang bisa memutus provider LAN pemilik. |
| M-05 Storage "pura-pura sukses" | **SELESAI** (`7aa43aa`) | Headless kini memakai `StorageUsageService` upstream nyata bila `storageSources` diberikan (`server-main` memasok database+mailbox+channels): usage/disk/diskUse/delete/clear dihitung dari disk. Stub valid lama hanya fallback untuk e2e tanpa sources. Bukti NAS: `HEADLESS_STORAGE_REAL_OK`. |
| M-06 Keyfile satu direktori dengan ciphertext | **SUDAH TERTANGANI (keterbatasan desain)** | `secret-storage.ts` memang AES-256-GCM + IV acak + `fsync` + `linkSync`/`wx` atomik; kunci di `/data` yang sama. Nilai enkripsi terbatas untuk volume-share — sudah diketahui sejak Langkah 2. Cukup dokumentasikan trust boundary (sudah). |
| M-07 Versi spoof 0.85 + kapabilitas parsial | **DITERIMA SEBAGIAN** | `HADAM_VERSION=0.85.0` di compose vs `0.0.0` Dockerfile adalah **eksperimen sadar** (commit `de56640`). Kapabilitas yang diiklankan kini ter-wire (e2e `SKILLS_MARKETPLACE_OK` semua CAP true). Sisa risiko route tak ter-wire 500 = F-005 (open, non-fatal). Triase: pertahankan; matriks advertised⇔route adalah pekerjaan hardening, bukan blocker. |
| M-08 Docker hardening | **DITERIMA (ditunda)** | Base tag tanpa digest, `bun install` tanpa `--production`, curl/unzip ikut, compose tanpa `cap_drop/limit/read_only/HEALTHCHECK`, `PATH=/data/.local/bin:...` di depan. Semua nyata. Tetap server sudah jalan produksi; ubah satu-per-satu di commit terpisah (mis. `cap_drop`+`no-new-privileges` dulu). |
| M-09 Shutdown tak tertib; DB in-process | **DITERIMA** | Shutdown hanya browser+workflows lalu `process.exit(0)` (`server-main.ts:344-352`); DB `new OpenBotDatabase(dir, null)` in-process. Perbaikan shutdown tertib aman bertahap; kembali ke child_process DB = arsitektur besar, **DITUNDA**. |
| M-10 `JSON.parse(JSON.stringify(undefined))` throw | **SELESAI** (`1c4515d`) | `toJsonValue` guard `undefined → null` di `provider-visibility.ts` untuk kedua view (`legacyProviderView`/`hiddenAgentView`). E2e `HEADLESS_PROVIDER_VISIBILITY_OK`. |
| M-11 Harness test rusak | **DITERIMA** | `vitest.config.ts` impor `@solidjs/vite-plugin` & rujuk `tools/vitest/*`, `setupTests.ts`, `tsconfig.web.json` yang tidak ada di tree (glob kosong); `package.json` hanya punya `typecheck:node`. E2E loopback manual kini bukti utama. Perbaikan: trim config untuk subset server + script `test:headless`. |
| M-12 E2E bisa sentuh data produksi | **SELESAI** (`f7352f8`) | Helper `scripts/e2e-data-dir.ts`: default temp dir baru, tolak eksplisit path produksi `/data` (termasuk turunannya). Diterapkan ke 9 script e2e; marketplace e2e memulihkan agent-limit awal. |
| M-13 Dokumen drift | **SELESAI sebagian** | Design lama sebut SQLite child_process & browser/marketplace di luar scope; header progress/architecture basi; README `POST /v1/mobile-connect` & uid 1000 keliru; email pribadi di progress. **Sudah disinkronkan** di `design-document.md`, `progress.md`, `architecture.md` (+ dokumen ini, diperbarui sesi 6). README belum disentuh. Acceptance PRD/design masih unchecked — centang berbasis bukti adalah pekerjaan lanjutan. |
| M-14 Snapshot baca password + mahal + mutasi DOM | **SELESAI sebagian** (`b4df2c2`, `8b05df7`, `17deb65`) | Masking password: nilai input `type=password` tak pernah dikirim (kini di dalam `page.evaluate` terstruktur). Koleksi elemen kini satu evaluate DOM (bukan locator per-elemen) — sekaligus memperbaiki snapshot 0 elemen di container. Sisa: biaya `networkidle`+400ms dan kecepatan koleksi belum dioptimasi. Bukti NAS: `HEADLESS_BROWSER_PASSWORD_MASK_OK`. |

## Low

| ID | Putusan | Catatan |
|---|---|---|
| L-01 Control status bocorkan email; route tanpa auth | **DITERIMA (diterima lokal)** | Socket Unix `0600` + cek direktori privat (`control-server.ts:144-158`); TCP dev hanya `127.0.0.1` (`:160-168`). Email di status benar. Dapat diterima untuk socket lokal pemilik. |
| L-02 Parsing model `split(":")` | **DITERIMA** | `entry.split(":")` memotong id/nama bertanda titik dua (`server-main.ts:135-137`); banding existing by-id saja. Fix kecil: split pada `:` pertama. |
| L-03 `mcpServers: () => []` + log signed-out berulang | **DITERIMA (rendah)** | MCP kosong permanen dari wiring ini; log tiap 5 dtk selama signed-out. Kosmetik/observabilitas. |
| L-04 Permukaan dependensi lebar | **DITERIMA (ditunda)** | `electron-updater`, SDK Anthropic/Claude, 1Password, WhatsApp, Solid ikut ter-install; Playwright 1.49.1 lama. Trimming = risiko regresi build; lakukan hanya dengan bukti e2e penuh. |
| L-05 Otorisasi tab | **SUDAH TERTANGANI sebagian** | Audit menandai "[RISIKO POTENSIAL — verifikasi pemanggil]". Verifikasi kini: router **tidak** cek owner sebelum `handleDynamicTool` generasi umum (`openbot-tool-router.ts:998-1004`) — hanya `browserTakeoverBlocks`. Tapi `toolCanUseTab` headless sendiri hanya `this.#tabs.has(tabId)` (`headless-browser-host.ts:112-114`) tanpa cek owner, berbeda dari desktop `#canUseToolTab` (`browser-host.ts:4779-4790`). Jadi kekosongan otorisasi per-agent di headless **nyata**, bukan sekadar potensial. **DITERIMA** sebagai item hardening browser (bersama H-03), bukan blocker single-owner. |
| L-06 Artefak `tsbuildinfo` ter-track | **DITERIMA — diperbaiki sebagian di pencatatan ini** | `.gitignore` tak punya `*.tsbuildinfo`; tiga file ter-track; working tree kotor ` M tsconfig.node.tsbuildinfo`. Menambah ignore + `git rm --cached` adalah mutasi git — hanya atas instruksi pemilik (lihat antrean). |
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

**Sisa antrean:**

1. **Gate `run_script`** (H-02) — default off atau page-context only.
2. **BrowserContext per-agent + owner check `toolCanUseTab`** (H-03 + L-05).
3. **Backpressure `send()` WebRTC** (M-03).
4. **Seed provider: env-wins + rotasi** (M-04) — dokumentasikan prosedur; jangan paksa HTTPS.
5. **`*.tsbuildinfo` ignore + untrack** (L-06) — mutasi git, butuh instruksi eksplisit.

Dilarang menggabung item-item di atas jadi satu commit besar. Setiap fix:
typecheck file terkait + e2e loopback relevan hijau sebelum push (pola
`update-hadam-cherrypick`).

## Koreksi terhadap laporan audit

- **L-05 bukan sekadar potensial**: `toolCanUseTab` headless hanya cek keberadaan tab.
  Router jalur umum tak menegakkan owner. Namun untuk jalur takeover/vault, registry
  desktop-style sudah cek owner (`attention-registry.ts:1613-1616,2220`).
- **H-01**: rekomendasi "default off" bertentangan keputusan pemilik yang terdokumentasi
  (`b6a8836`, F-007) dan alasan operasionalnya sah untuk single-owner NAS tanpa UI.
  Risiko tetap dicatat sebagai batas pemakaian.
- **M-07**: `HADAM_VERSION=0.85.0` adalah eksperimen sadar commit `de56640`, bukan
  penyembunyian; kapabilitas terkait sudah terverifikasi e2e.
- **M-13**: sebagian drift kini sudah disinkronkan oleh pencatatan ini.

## Status pencatatan (2026-12-07, diperbarui sesi 6)

- Dokumen diperbarui: `design-document.md`, `docs/memory-bank/progress.md`,
  `docs/memory-bank/architecture.md`, dokumen ini, memori `.opencode/skills/hadam/SKILL.md` (F-014 + sesi 6).
- Fix kode sesi 6 (HEAD `17deb65`): M-12, M-14 sebagian, M-10, M-01/M-02 sebagian, M-05, + snapshot evaluate.
  Bukti NAS: online stabil, `HEADLESS_STORAGE_REAL_OK`, `HEADLESS_BROWSER_PASSWORD_MASK_OK`.
- Perintah mutasi (rebuild NAS, rotasi, untrack, perubahan approval) tetap butuh konfirmasi pemilik.
