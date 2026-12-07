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
| M-01 publishLoop menggantung + listener bocor | **DITERIMA** | `server-main.ts:307-314`: `ready` hanya resolve saat `signalReady`, tanpa race `signalClosed`/timeout; listener anonim bertambah tiap iterasi; `gateway.start` di-fork tanpa handler error. Perbaikan aman: race + `once`/cleanup + timeout. Relayasi stabilitas — kandidat fix kecil berikutnya. |
| M-02 Bridge langgar kontrak | **DITERIMA** | `prepareSignal/setPrivateNetwork/egress*` no-op (`:148-188`); `getIceServers` selalu `[]` (`:203-206`); Signal `error` di-emit `"peerError"` (`:287-289`) padahal event resmi `"error"` (`team-webrtc-bridge.ts:47`, gateway `on("error")`) → error Signal tertelan. NAT keras memang sudah tercatat tak ada TURN (F-005/sesi 2026-12-05). Fix kecil aman: emit `"error"` + kembalikan ICE dari Signal bila ada. |
| M-03 `send()` tanpa backpressure | **DITERIMA** | `send` frame semua payload lalu `target.send` berurutan (`:170-176`); `bufferedAmountLowThreshold` diset (`:422`) tak pernah ditunggu. File/workflow besar berisiko memori. Fix: tunggu drain bila `bufferedAmount` lewat ambang. |
| M-04 Seed provider tak bisa rotasi + LAN hardcode + HTTP | **DITERIMA SEBAGIAN** | Fallback LAN `192.168.0.251:20129` (`server-main.ts:124`) memang ter-commit di kode+compose; update existing mempertahankan `baseUrl` lama & `apiKey` lama (`:148-160`) → rotasi via env tak berdampak (kecuali hapus file config). HTTP LAN plaintext benar. Tetapi IP LAN adalah instalasi pemilik sendiri dan key sudah via `.env` tak ter-commit. Tindak aman: dokumentasikan prosedur rotasi (hapus config→seed ulang); jangan paksa HTTPS yang bisa memutus provider LAN pemilik. |
| M-05 Storage "pura-pura sukses" | **DITERIMA SEBAGIAN** | `usage` kosong & `deleteFile/clear` no-op sukses (`headless-admin-services.ts:83-104`). Ini **punya riwayat**: bentuk usage/diskUse yang salah pernah memicu "could not load files" + 500 (F-012) — bentuk SAH sekarang adalah hasil fix. `deleteFile/clear` sukses palsu = catatan jujur yang benar. Tindak aman: ubah `deleteFile/clear` jadi error eksplisit "unavailable" (usage tetap bentuk valid). Jangan rombak usage sekarang. |
| M-06 Keyfile satu direktori dengan ciphertext | **SUDAH TERTANGANI (keterbatasan desain)** | `secret-storage.ts` memang AES-256-GCM + IV acak + `fsync` + `linkSync`/`wx` atomik; kunci di `/data` yang sama. Nilai enkripsi terbatas untuk volume-share — sudah diketahui sejak Langkah 2. Cukup dokumentasikan trust boundary (sudah). |
| M-07 Versi spoof 0.85 + kapabilitas parsial | **DITERIMA SEBAGIAN** | `HADAM_VERSION=0.85.0` di compose vs `0.0.0` Dockerfile adalah **eksperimen sadar** (commit `de56640`). Kapabilitas yang diiklankan kini ter-wire (e2e `SKILLS_MARKETPLACE_OK` semua CAP true). Sisa risiko route tak ter-wire 500 = F-005 (open, non-fatal). Triase: pertahankan; matriks advertised⇔route adalah pekerjaan hardening, bukan blocker. |
| M-08 Docker hardening | **DITERIMA (ditunda)** | Base tag tanpa digest, `bun install` tanpa `--production`, curl/unzip ikut, compose tanpa `cap_drop/limit/read_only/HEALTHCHECK`, `PATH=/data/.local/bin:...` di depan. Semua nyata. Tetap server sudah jalan produksi; ubah satu-per-satu di commit terpisah (mis. `cap_drop`+`no-new-privileges` dulu). |
| M-09 Shutdown tak tertib; DB in-process | **DITERIMA** | Shutdown hanya browser+workflows lalu `process.exit(0)` (`server-main.ts:344-352`); DB `new OpenBotDatabase(dir, null)` in-process. Perbaikan shutdown tertib aman bertahap; kembali ke child_process DB = arsitektur besar, **DITUNDA**. |
| M-10 `JSON.parse(JSON.stringify(undefined))` throw | **DITERIMA** | `provider-visibility.ts:38,47` — `JSON.stringify(undefined)` = `undefined` → `JSON.parse` throw. Ini akar historis F-005. Fix kecil aman: guard `value === undefined` sesuai kontrak route + test encode. |
| M-11 Harness test rusak | **DITERIMA** | `vitest.config.ts` impor `@solidjs/vite-plugin` & rujuk `tools/vitest/*`, `setupTests.ts`, `tsconfig.web.json` yang tidak ada di tree (glob kosong); `package.json` hanya punya `typecheck:node`. E2E loopback manual kini bukti utama. Perbaikan: trim config untuk subset server + script `test:headless`. |
| M-12 E2E bisa sentuh data produksi | **DITERIMA SEBAGIAN** | `headless-skills-marketplace-e2e.ts:35` default `HADAM_DATA_DIR \|\| "/data"` + set agent-limit 500 persisten tanpa restore. `headless-skill-tools-e2e.ts` sudah aman (`mkdtemp` `:27`). Perbaikan aman: script tolak `/data`, pakai temp dir, restore preferensi. |
| M-13 Dokumen drift | **DITERIMA — dikerjakan di pencatatan ini** | Design lama sebut SQLite child_process & browser/marketplace di luar scope; header progress/architecture basi; README `POST /v1/mobile-connect` & uid 1000 keliru; email pribadi di progress. **Sudah disinkronkan** di `design-document.md`, `progress.md`, `architecture.md` (+ dokumen ini). README belum disentuh (perbaikan tercatat). Acceptance PRD/design masih unchecked — centang berbasis bukti adalah pekerjaan lanjutan, bukan sekarang. |
| M-14 Snapshot baca password + mahal + mutasi DOM | **DITERIMA** | `inputValue()` semua input (`:241-246`) tanpa cek `type="password"`; loop ≤150 elemen × beberapa round-trip (`:223-270`); `networkidle` 5s + 400ms (`:282-286`); `data-hadam-ref` mutasi DOM hidup. Masking password = fix kecil aman (prioritas di atas perf). Refactor satu `evaluate` terstruktur = effort sedang. |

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

Urutan yang disarankan — semuanya opsional atas keputusan pemilik, **tidak dikerjakan di pencatatan ini**:

1. **Masking password di snapshot browser** (M-14 sebagian) — kecil, tanpa ubah perilaku lain.
2. **Emit `"error"` Signal** (M-02 sebagian) + `getIceServers` kembalikan ICE Signal.
3. **Guard `undefined` di provider-visibility** (M-10) + test encode.
4. **PublishLoop race/timeout + listener cleanup** (M-01).
5. **E2E guard temp dir** (M-12) — cegah sentuh `/data` produksi.
6. **Gate `run_script`** (H-02) — default off atau page-context only.
7. **BrowserContext per-agent + owner check `toolCanUseTab`** (H-03 + L-05).
8. **`deleteFile/clear` jadi error unavailable** (M-05 sebagian).
9. **`*.tsbuildinfo` ignore + untrack** (L-06) — mutasi git, butuh instruksi eksplisit.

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

## Status pencatatan (2026-12-07)

- Dokumen diperbarui: `design-document.md`, `docs/memory-bank/progress.md`,
  `docs/memory-bank/architecture.md`, dokumen ini, memori `.opencode/skills/hadam/SKILL.md`.
- Kode runtime: **tidak diubah**. `git status` hanya dokumen + artefak `tsbuildinfo` lama.
- Perintah mutasi (rebuild NAS, rotasi, untrack, perubahan approval) tetap butuh konfirmasi pemilik.
