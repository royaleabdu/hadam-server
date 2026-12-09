---
name: hadam
description: "Memori project Hadam. Gunakan setiap kali bekerja di project ini dan butuh konteks: docs apa yang ada dan di mana, perintah build/test/run yang sudah terverifikasi, keputusan penting, atau kegagalan yang pernah terjadi beserta solusinya. Baca sebelum mencari docs atau men-debug masalah. Jangan dipakai untuk project lain. Pembaruan lewat skill global faham-project. Triggers: konteks Hadam, memori Hadam, project memory hadam, riwayat kegagalan Hadam."
---

# Memori Project: Hadam

- **Nama project:** Hadam
- **Slug:** hadam
- **Dibuat:** 2026-12-04
- **Terakhir diperbarui:** 2026-12-09
- **last_scanned_commit:** e289eb7
- **last_scanned_at:** 2026-12-09
- **Pengelola:** faham-project

> Skill ini adalah memori project. Dokumen produksi tetap di `docs/` dan dikelola lewat `opencode-coding-sop`.
>
> **Keamanan:** dilarang menulis secret, token, isi `.env`, atau path pribadi di file ini (file ini bisa ter-commit). Pakai path relatif. Untuk `.env` cukup catat bahwa file itu ada.

## Cara memakai memori ini

- Sebelum mencari docs, cek **Registri docs**.
- Sebelum menjalankan build/test/run, pakai perintah di **Kapabilitas** (perhatikan statusnya).
- Sebelum men-debug, cek **Kegagalan & solusi**, terutama entri `recurring`.
- Memori ini diperbarui manual lewat skill global `faham-project`.

## 1. Registri docs

| Path | Jenis | Status | Dicek | Catatan |
|---|---|---|---|---|
| `AGENTS.md` | operating rules | ada | 2026-12-04 | aturan SOP project |
| `docs/PRD.md` | PRD | ada | 2026-12-04 | REQ-001..008 |
| `docs/design-document.md` | design | ada | 2026-12-04 | |
| `docs/design-workflow-headless.md` | design | selesai (2026-12-07) | 2026-12-09 | Workflow headless terpasang (F-015) |
| `docs/design-browser-headless.md` | design | selesai (2026-12-09) | 2026-12-09 | Browser headless F1/F2 + F-025/F-026/F-027/F-028/F-029 (tool lengkap, login, live view) |
| `docs/design-skills-files-marketplace-headless.md` | design | selesai (2026-12-07) | 2026-12-09 | Skills/Files/Marketplace terpasang |
| `docs/design-upstream-cherrypick-0.85.md` | design | selesai (2026-12-08) | 2026-12-09 | cherry-pick 0.85 C1/C2/C6 |
| `docs/design-upstream-cherrypick-0.86.md` | design | selesai (2026-12-08) | 2026-12-09 | C9–C11 + C7/C8 terpasang; ref kini v0.86.1 `bbe8b6f`; migrasi 0076 WhatsApp sengaja tidak dibawa |
| `docs/audit-triage-2026-12-07.md` | audit triage | ada | 2026-12-07 | triase audit sesi ses_db08e2343 terhadap HEAD 94e6e3c; antrean fix aman (M-01/M-02/M-05/M-10/M-12/M-14 sebagian SELESAI â€” lihat sesi 6) |
| `docs/tech-stack.md` | tech stack | ada | 2026-12-04 | |
| `docs/implementation-plan.md` | plan (arsip historis) | selesai (Langkah 1–8 dieksekusi) | 2026-12-09 | BUKAN antrean kerja aktif; pekerjaan aktif dicatat di progress.md per slice |
| `docs/memory-bank/progress.md` | memory-bank | ada | 2026-12-09 | log eksekusi s/d F-040 (sesi 22) |
| `docs/memory-bank/architecture.md` | memory-bank | ada | 2026-12-09 | peta file aktual |
| `replica/recon.md` | recon | ada | 2026-12-04 | |
| `replica/architecture.md` | architecture | ada | 2026-12-04 | |
| `replica/features.csv` | feature matrix | ada | 2026-12-04 | |
| `docker/README.md` | deploy | ada | 2026-12-04 | build/run/login |
| `README.md` | product | hilang | 2026-12-04 | belum dibuat |

## 2. Kapabilitas

| Aspek | Perintah / nilai | Status | Diverifikasi |
|---|---|---|---|
| Stack | Bun 1.4.2 + Node 24, TS, Effect 4, SQLite node:sqlite, ws, node-datachannel; Playwright 1.49.1 + Chromium di image | - | - |
| Entry point | `src/headless/server-main.ts` (headless, tanpa Electron) | - | - |
| Install | `bun install --frozen-lockfile` | verified | 2026-12-04 |
| Typecheck (paket) | `bun run --cwd packages/contracts typecheck` | verified | 2026-12-04 |
| Typecheck file disentuh (Windows) | `& "$env:APPDATA\npm\node_modules\bun\bin\bun.exe" x tsc --ignoreConfig --noEmit --skipLibCheck --module esnext --target es2024 --lib es2024,dom --moduleResolution bundler <file>` lalu filter nama file; error modul Electron-bound transitif = noise lama (verifikasi definitif runtime/container). `bun.ps1` terblokir execution policy — pakai bun.exe langsung | verified | 2026-12-09 |
| E2E | `bun scripts/headless-*-e2e.ts` (32 script; browser butuh `PLAYWRIGHT_GLOBAL` lokal / di container `/usr/local/lib/node_modules`) | verified | 2026-12-09 |
| E2E browser slice | `headless-browser-tools-e2e.ts`, `headless-browser-login-e2e.ts`, `headless-browser-view-e2e.ts`, `headless-browser-password-mask-e2e.ts` | verified | 2026-12-09 |
| E2E container NAS | `sudo docker exec hadam env -u HADAM_DATA_DIR bun /app/scripts/<e2e>.ts` (guard M-12 menolak `/data`) | verified | 2026-12-07 |
| Build image | `docker compose -f docker/compose.yaml build` (node:24+bun+opencode-ai) | verified | 2026-12-04 (Synology x86_64) |
| Run | Docker Synology; pairing APK via akun openbot.run; turn OpenCode | verified | 2026-12-04 |
| Custom LLM | provider custom OpenAI-compatible (env HADAM_CUSTOM_PROVIDER_*) | verified | 2026-12-04 |
| Browser env | `HADAM_HEADLESS_BROWSER` (default on), `HADAM_BROWSER_MAX_TABS` (default 8), `HADAM_BROWSER_DEBUG=true` untuk log koleksi elemen | verified | 2026-12-09 |
| Cherry-pick upstream | `.openbot-ref` v0.87.0 (`9282027f8`, detached, read-only); diff per file vs ref, port manual satu slice satu commit, bukti lokal sebelum push; JANGAN merge penuh, JANGAN edit migrasi released (append saja) | verified | 2026-12-09 |

## 3. Keputusan penting

| Tanggal | Keputusan | Alasan | Ref |
|---|---|---|---|
| 2026-12-04 | Fork komponen server (bukan clean-room) | reuse kode OpenBot, non-komersial | replica/architecture.md |
| 2026-12-04 | Pairing via akun openbot.run | APK stock selalu pakai openbot.run | docs/PRD.md |
| 2026-12-04 | Provider default OpenCode | free, tanpa sign-in | docs/tech-stack.md |
| 2026-12-04 | Model default via env HADAM_DEFAULT_MODEL | ganti model tanpa ubah kode | docker/README.md |
| 2026-12-04 | API key custom TIDAK di-commit | repo publik | docker/compose.yaml |
| 2026-12-05 | Auto-approve permission headless (HADAM_AUTO_APPROVE default on) â€” **keputusan sadar pemilik**, dipertahankan setelah audit 2026-12-07 (H-01) | server di Docker, tak ada yang klik "allow"; pemilik meminta true karena terlalu banyak allow/deny | src/headless/server-main.ts (commit b6a8836) |
| 2026-12-05 | Pin versi opencode-ai di Dockerfile | cegah login wajib kambuh tiap rebuild | docker/Dockerfile |
| 2026-12-07 | Update ke 0.85 via cherry-pick (BUKAN merge penuh) | merge penuh bentrok Electron/headless yang sudah diubah; pertahankan tujuan server-only tanpa Electron | docs/design-upstream-cherrypick-0.85.md |
| 2026-12-07 | `.openbot-ref` diperbarui ke 0.85.0 (e02b18c) sebagai sumber cherry-pick | ref harus terbaru; cherry-pick fix server-side (opsi 2), uji lokal sebelum push | docs/design-upstream-cherrypick-0.85.md |
| 2026-12-08 | Sumber cherry-pick kini `.openbot-ref` **v0.86.1** (`bbe8b6f`, detached, read-only); C9–C11 + C7/C8 terpasang satu slice satu commit; migrasi 0076 (WhatsApp) sengaja TIDAK dibawa | 0.86 tanpa protokol V11; WhatsApp di luar scope headless server | docs/design-upstream-cherrypick-0.86.md |
| 2026-12-08 | Provider `vercel` key-only via Pi (gateway `ai-gateway.vercel.sh/v1`); Apps/MCP di-wire penuh (`mcpServers`/`mcpAccess`/`mcpServerOwners`/`mcpSignIns`) | Paritas desktop agar APK bisa list/save/test MCP + pasang plugin katalog | F-023, F-024 |
| 2026-12-09 | Browser headless diperbaiki berlapis: tool lengkap + shape/preview valid (F-025), jalur login + vault lokal (F-026), live view gateway terpasang (F-027), urutan frame mulai 1 (F-028), launch Chromium terkunci bersama (F-029) | Bot jatuh ke curl dan panel browser 404/invalid karena host headless tidak lengkap; bukti per lapisan di e2e masing-masing | F-025..F-029 |
| 2026-12-09 | Cherry-pick 0.87 Fase 1–2 selesai (batch1 `3a34b5f`, batch2 `0718c03`, batch3 `18ea540`, steer `c0311e5`, question card `c6f28e4`, move-back+naming `f67f53d`); Fase 3 slice 1 webhook-domain + events wiring (`c67c2a0`); Fase 3 slice 2 server-recap (`e289eb7`) | Satu slice satu commit dengan e2e lokal sebelum push; ref kini v0.87.0 `9282027f8`, protokol tetap V10, tanpa migrasi baru | F-030, F-039, F-040 |

## 4. Kegagalan & solusi

| ID | Masalah | Penyebab | Solusi | Status | Tag | Ref | Muncul |
|---|---|---|---|---|---|---|---|
| F-001 | Docker build gagal UID 1000 unique | image node punya user 1000 | openbot uid 1001 | resolved | docker | docker/Dockerfile | 1x (2026-12-04) |
| F-002 | APK "server offline" saat auth | bridge emit fingerprint DTLS kosong | hitung dari SDP saat 4 channel open | resolved | webrtc | src/headless/node-team-webrtc-bridge.ts | 1x (2026-12-04) |
| F-003 | Container crash loop di seed | save() pada provider existing throw | seed best-effort (try/catch, skip if exists) | resolved | custom-provider | src/headless/server-main.ts | 1x (2026-12-04) |
| F-004 | Custom provider model kosong | /v1/models butuh auth / kosong | seed manual via HADAM_CUSTOM_PROVIDER_MODELS | resolved | custom-provider | docker/compose.yaml | 1x (2026-12-04) |
| F-005 | Route admin/hiddenAgent 500 | AgentService dep minimal (admin undefined) | non-fatal; butuh layanan admin lengkap | open | team-api | src/main/team-api/provider-visibility.ts | 1x (2026-12-04) |
| F-006 | OpenCode minta login (dulu gratis anonim) | opencode-ai dipasang tanpa pin â†’ rebuild tarik versi baru yg wajib login | login sekali (`opencode auth login`, auth di /data) + pin versi | resolved | opencode | docker/Dockerfile | 1x (2026-12-05) |
| F-007 | Bot minta "allow" terus-menerus | approvalAutomation undefined â†’ selalu ask-first | auto-approve via ApprovalAutomationPolicy (env HADAM_AUTO_APPROVE, default on) | resolved | permission | src/headless/server-main.ts | 1x (2026-12-05) |
| F-008 | Bot putus-sambung (harus keluar-masuk APK) | ICE "disconnected" transient dianggap terminal; channel sekunder tutup bunuh peer | grace 8s + restartIce; onclose hanya rpc/events yg terminal | resolved | webrtc | src/headless/node-team-webrtc-bridge.ts | 1x (2026-12-05) |
| F-009 | Desktop connect_timeout_auth (sukses setelah beberapa coba) | host tunggu 4 channel (rpc/events/files/desktop) sebelum "connected"; auth cuma butuh rpc+events | emit "connected" saat rpc+events open (once-guard) | resolved | webrtc | src/headless/node-team-webrtc-bridge.ts | 1x (2026-12-05) |
| F-010 | Browser headless (opsi B) -32603 lalu snapshot kosong | tool browser OpenBot dibacking stub; lalu accessibility snapshot kosong; page.evaluate(COLLECT_SCRIPT) string undefined | HeadlessBrowserHost (Playwright/Chromium) + snapshot DOM async (text via body.innerText, elements via COLLECT_ELEMENTS_SCRIPT) + surface TeamApiBrowser | resolved (F1/F2) | browser | src/headless/headless-browser-host.ts | 1x (2026-12-05) |
| F-011 | Skills/Files "server too old" + install marketplace gagal | TeamApiServer headless tanpa opsi skills/admin.skills/marketplaceAgents/agentTemplates/storage/libraryFolders/agentTasks â†’ kapabilitas false | buildHeadlessAdminServices (skills+marketplace+templates+storage+libraryFolders) di-wire; e2e loopback buktikan kapabilitas true | resolved (S1/S2/S3) | team-api | src/headless/headless-admin-services.ts | 1x (2026-12-07) |
| F-012 | Files "could not load files" (client 0.85) + "Invalid admin count" 500 | stub `storage.usage` bentuk salah (tanpa scope/agentId/dll) â†’ decodeStorageUsage client throw; stub `diskUse` tanpa `userBytes` â†’ admin.response encode "Invalid admin count" 500 (routeStorage) | usage echo scope/agentId + array kosong + scannedAt; diskUse `{totalBytes,freeBytes,userBytes}`; e2e `STORAGE_USAGE_OK`+`STORAGE_DISK_ENCODE_OK true` | resolved | storage | src/headless/headless-admin-services.ts | 1x (2026-12-07) |
| F-013 | Tool agent `create_skill`/`list_local_skills` offline; skill file ada tapi tidak terdaftar | `server-main.ts` membuat AgentService tanpa opsi `localSkillTools`; router melempar "Local skill tools are unavailable." dan `read_agent` mencatat `skillsError`. File workspace saja tidak masuk `LocalSkillLibrary` | getter late-binding `localSkillTools` diteruskan ke AgentService dan diisi dari `buildHeadlessAdminServices().localSkillTools`; e2e `headless-skill-tools-e2e.ts` buktikan create/list/installed | resolved | skill-tools | src/headless/server-main.ts, src/headless/headless-admin-services.ts | 1x (2026-12-07) |
| F-014 | Server crash-loop terlihat seperti reconnect; Files selalu 0 B; snapshot browser selalu 0 elemen | Tiga regresi dari fix audit yang sama: (1) `fiber.await()` lalu `Cause.isFailure` bukan API Effect v4 â†’ TypeError tepat setelah `Host is online on Signal`; (2) stub storage headless selalu kosong/0; (3) koleksi elemen locator memakai method yang tak ada di Playwright 1.49.1 container (`setAttribute`/`getAttribute`/`inputValue`/`textContent`) â†’ throw sinkron sebelum `.catch()` membuang tiap elemen | (1) `Fiber.await(fiber)` + `Exit.isFailure`; (2) wire `StorageUsageService` upstream nyata bila `storageSources` diberikan (`server-main` memasok database+mailbox+channels); (3) satu `page.evaluate` terstruktur DOM API + masking password di halaman. Bukti NAS: online stabil, `HEADLESS_STORAGE_REAL_OK`, `HEADLESS_BROWSER_PASSWORD_MASK_OK` | resolved | publish/storage/browser | src/headless/server-main.ts, src/headless/headless-admin-services.ts, src/headless/headless-browser-host.ts | 1x (2026-12-07) |
| F-015 | Log "Channel chats are not supported by this connection." setiap membuka Workflow (APK + desktop); node output `chat-channel` selalu gagal | Dua wiring hilang di headless: (1) `TeamApiServer` dibuat tanpa opsi `channels` â†’ kapabilitas `channel-chats-v1` tidak diiklankan dan `GET /v1/channels` membalas 400 `channelsUnsupported` (`route-channels.ts`: bila `!channels`); katalog channel Workflow memanggil daftar itu saat layar dibuka; (2) engine workflow headless tidak memasang dependency opsional `channelPost` â†’ `sendChannelNote` langsung gagal `outputChannelFailed`. Desktop memasang keduanya (`application-services.ts`: `channels: service.channels`, `channelPost: service.channels.postNote`) | Teruskan `channels: agents.channels` ke `TeamApiServer` di `server-main.ts`; pasang `channelPost: (input) => agents.channels.postNote(input)` di `headless-workflow-services.ts`. Bukti lokal+NAS: `HEADLESS_WORKFLOW_CHANNELS_OK` (cap true, list 200, step done, note terposting). Di container produksi jalankan e2e dengan `env -u HADAM_DATA_DIR` (guard M-12 menolak `/data`) | resolved | workflow/channels | src/headless/server-main.ts, src/headless/headless-workflow-services.ts | 1x (2026-12-07) |
| F-016 | User tidak bisa membuat folder agent di APK | Headless `buildHeadlessAdminServices` tidak memasang `admin.folders`/`admin.channelFolders` (gerbang kapabilitas `admin?.folders !== undefined`, `team-api-server.ts:3461-3462`) â†’ kapabilitas `agent-folders-v1`/`channel-folders-v1` mati; `sidebarLayout` tak dipasang â†’ stub `unavailableSidebarLayout()` (mutate 503) padahal kapabilitas sidebar selalu true. Desktop memasang ketiganya (`application-services.ts:3115-3120, 3640`) | Pasang `createAgentFolders({service: agents, userDataPath: dir})` + `createChannelFolders` di admin; `SidebarLayoutStore` nyata (init + `reconcileAgents(agents.sidebarChatIds())`) diteruskan ke `TeamApiServer`. E2E loopback: cap agent-folders (v9) + channel-folders (v10) true, folders read/add/list 200 (vault di luar dataDir â€” folder dalam userDataPath ditolak `protected` seperti desktop), sidebar read/create 200 | resolved | folders/team-api | src/headless/headless-admin-services.ts, src/headless/server-main.ts | 1x (2026-12-08) |
| F-017 | APKâ†”server kadang terputus (harus keluar-masuk APK) | `publishLoop` headless menunggu `signalClosed|error` pertama setelah ready lalu `gateway.stop()` + start ulang + delay 5 dtk â†’ semua peer terputus; `waitForSignal` tanpa filter peerId sehingga error satu peer klien (fingerprint/data_channel/webrtc_failed) ikut me-restart server. Desktop HostService tak pernah stop/start pada signal event biasa â€” gateway men-recover internal (`move keepsOpenPeers`, peer tetap) dan hanya fase error (`onSignalRecoveryFailure`) yang stop/start | Helper baru `signal-watch.ts`: `waitForHostSignal` filter peerId host + listener permanen/cleanup (jebakan `once`); `publishLoop` hanya restart bila `recoveryFailed`/`startFiberFailed` (`shouldRestartPublish`, setelah koreksi F-018). E2E offline: error klien diabaikan, close 1012 + ready-again tak restart, restart hanya recovery-failure/fiber-gagal | resolved (koreksi F-018) | publish/webrtc | src/headless/server-main.ts, src/headless/signal-watch.ts | 1x (2026-12-08) |
| F-018 | Setelah rebuild F-017: belum bisa online, log `signal/host_unavailable` + `signal/permission_denied` | Regresi dari fix F-017 sendiri: tap kedua `Fiber.await(fiber)` menandai `startFiberEnded=true` untuk SEMUA penyelesaian fiber. Padahal `gateway.start` selesai SUKSES begitu Signal ready (join connecting fiber; lifecycle lanjut di event handler gateway) â†’ loop jaga langsung restart publish â†’ flap stop/start â†’ APK melihat host offline/permission denied | Helper `startFiberRestart(exitIsFailure)` di `signal-watch.ts`: hanya `Exit.isFailure` yang menandai restart; sukses = jalur normal. E2E offline diperluas: `START_SUCCESS_NO_RESTART` + `START_FAILURE_RESTARTS`. Bukti NAS: log `Host is online on Signal.` tunggal tanpa flap + user konfirmasi server online di APK | resolved | publish/webrtc | src/headless/server-main.ts, src/headless/signal-watch.ts | 1x (2026-12-08) |
| F-019 | Lima kapabilitas V10 0.86 belum ada di headless (file-request-id, sidebar-folder-pins, context-compaction-sizes, queue-welcome, routine-check-scripts) | Headless berbasis 0.85; konstanta kapabilitas belum dire-ekspor `current.ts`; C10 butuh kolom `check_script` (migrasi 0075) + gate `routineRunPlaces` yang belum dipasang headless | Port per slice satu commit: framing requestId opsional; `folderItems` terpisah di pins store + proyeksi per-peer; compaction sizes per-provider (default Claude 200K) + resolver `compactionWindow`; flag welcome di snapshot/event + `#skipWelcome`; check script (migrasi 0074 index + 0075 kolom, runner terkonfinasi workspace, scheduler dispatch + guard kepemilikan). E2E per slice hijau lokal + NAS (container exec `skip=skip wake=wake` untuk C10) | resolved | upstream-0.86 | src/headless/server-main.ts, src/backend/migrations/0075-agent-routine-check-script.ts | 1x (2026-12-08) |
| F-020 | Model baru di opencode.json tak muncul tanpa restart; satu delivery rusak mematahkan list_agents | (C7) driver opencode/pi tanpa `relistWhileRunning`; (C8) jalur read mailbox memakai `#requireMessage` yang throw pada pesan hilang, dan FK proyeksi menolak orphan saat seed | (C7) dua baris flag driver. (C8) read paths lewati delivery yatim (warn-once), load buang sebagai skipped row, `unresolvedAgentIds()` tanpa pesan. E2E: catalog fake ACP relist quiet; orphan dibuat dengan DELETE baris `projection_mailbox_messages` pasca-seed lalu reload (`skippedRows` di log). Bukti NAS container: kedua e2e OK | resolved | upstream-0.86 | src/backend/provider-drivers.ts, src/backend/mailbox-store.ts | 1x (2026-12-08) |
| F-021 | User tidak bisa menambah provider lewat APK (hanya OpenCode); klaim 8 provider keliru konteks; C11b folder pins hijau semu | Daftar 8 nama C9 adalah `CONTEXT_COMPACTION_SIZE_PROVIDERS` (kunci ukuran compaction), bukan provider tersedia. Halaman provider digerbang `admin.providers` (`team-api-server.ts:3537-3555`) yang headless tidak pasang; image hanya berisi CLI opencode. C11b: gate `sidebarPins !== undefined` tidak pernah dipasang `server-main`, e2e folders mengonstruksi `SidebarPinStore` manual | Slice A: `SidebarPinStore` dari builder (`openbot-sidebar-pins-v1.json`, `load()`) diteruskan ke `TeamApiServer`; e2e folders mengambil pin dari builder sehingga hijau berarti terpasang. Slice B: `ProviderUseSettingsStore` + `HermesInstaller` + `ProviderRuntimeManager` sebelum `AgentService` (late binding), `createCustomProviderChanges` sesudah service, `admin.providers` lewat builder; e2e providers dari builder produksi (`HEADLESS_PROVIDERS_OK`). Bukti NAS container Slice A: `HEADLESS_FOLDERS_OK` + log provider-runtime mengonfirmasi layer CLI (semua selain opencode not-installed/error) | resolved | team-api/provider | src/headless/headless-provider-admin.ts, src/headless/server-main.ts | 1x (2026-12-08) |
| F-022 | APK putus-sambung acak 1–12 jam; pulih saat buka APK lagi | Polyfill `node-datachannel` yang dipakai bridge headless terbukti `restartIce()` = DOMException "Not implemented" dan `createOffer()` mengembalikan deferred pertama selamanya. Panggilan native `setLocalDescription('offer', {iceUfrag, icePwd})` baru dari state `stable` **crash proses** di libdatachannel 0.24.6 (direproduksi di Windows di bawah Bun dan Node; dari `have-local-offer` init diabaikan diam-diam). Jadi restart lama tidak pernah mengirim offer baru; `failed` hanya emit error tanpa recovery | Bridge menyuntik `PeerConnection` native ke polyfill (`config.peerConnection`); renegosiasi = `setLocalDescription('offer')` kredensial-tetap + polling `localDescription()` lalu kirim offer via Signal; recovery pada `failed` dan `disconnected`; batas 10 restart/peer seperti desktop; TURN refresh berkala (`turn-refresh`) + `setConfiguration` ICE servers terbaru saat `ready`. Kredensial ICE baru sungguhan tidak bisa diputar dari headless dengan library ini (batas dicatat apa adanya). E2E `HEADLESS_ICE_RESTART_OK`: re-offer dari API dan sinyal `ice-restart`, data mengalir sesudahnya | resolved | webrtc/bridge | src/headless/node-team-webrtc-bridge.ts, scripts/headless-ice-restart-e2e.ts | 1x (2026-12-08) |
| F-023 | User minta Vercel di "Other providers" lewat API key | Belum ada provider `vercel` di kontrak/driver; gateway Vercel AI (`ai-gateway.vercel.sh/v1`) OpenAI-compatible dengan model `<provider>/<model>` dan auth Bearer | Provider key-only `vercel` mengikuti pola inception/deepseek/openrouter: `AGENT_PROVIDERS` + descriptor (`pickerOrder` 17) + `KEY_ONLY_PROVIDERS` + `LOCAL_ONLY_PROVIDERS` + auth kind `vercel` + `CONTEXT_COMPACTION_SIZE_PROVIDERS`; extension Pi ke `https://ai-gateway.vercel.sh/v1` (`openai-completions`, Bearer); `PI_CATALOG_KEY_VARIABLES.vercel = AI_GATEWAY_API_KEY`; driver `piClient("vercel", …)`; dialog kunci UI + i18n en (provider/onboarding/error). Logo jatuh ke `unknown`. E2E `HEADLESS_VERCEL_PROVIDER_OK` tanpa kunci asli | resolved | provider/contracts | packages/contracts/src/agent-providers.ts, src/backend/pi-key-providers.ts, src/backend/provider-drivers.ts | 1x (2026-12-08) |
| F-024 | Apps katalog terlihat tetapi hanya connector yang bisa dipakai; puluhan/ratusan plugin tidak bisa dari APK | Slice C hanya memasang `connectors` + `pluginCatalogLoaded`. Headless tidak meneruskan `mcpServers`/`mcpAccess`/`mcpServerOwners`/`mcpSignIns` ke `TeamApiServer` sehingga gerbang `mcp-servers-v1` (`options.mcpServers !== undefined`) mati; `AgentService` juga tidak menerima `mcpAgentAccess`/`mcpServerOwners` | `buildHeadlessMcpServices`: `McpServerOwnersStore` + `McpAccessStore`/`McpAccessControl` (refresh runtime saat access berubah, meniru desktop `application-services.ts:3440-3462`) + `McpHostSignIns`; diteruskan sebagai `mcpServers: agents` dst. ke `TeamApiServer`; `mcpAgentAccess`/`mcpServerOwners` di-late-bind ke `AgentService` (pola `localSkillTools`). E2E `HEADLESS_MCP_OK`: `CAP_MCP_V9`, list **GET** 200, save 200 (server baru wajib `id: ""` — id non-kosong yang belum ada ditolak `mcpServerGone`). `SignInRelayHost` tetap slice terpisah (butuh provider/accounts host) | resolved | mcp/team-api | src/headless/headless-mcp-services.ts, src/headless/server-main.ts | 1x (2026-12-08) |
| F-025 | Bot-bot tidak bisa mengakses browser semestinya, kebanyakan jatuh ke `curl`; panel browser APK/display 500 berulang di log NAS | Enam akar di host headless: (1) hanya 17/35 tool ditangani, sisanya error F2 → model beralih ke shell/curl; (2) `run_script` tanpa `step()`/`log()`/`role()`/`text()`/`.nth()` yang didokumentasikan, builder async membuat `text().nth()` `undefined`; (3) `maxTabs=2` bersama + eviction tutup-tab-terlama tanpa pandang owner → bot saling mengusir; (4) `listTabs` tanpa `ownerBotId` (validator beku `isProviderAwareBrowserTab`) + `capturePreview` `{tabId,image:null}` (validator `isProviderAwareBrowserPreview`: JPEG ≤960×600) → `GET /v1/browser/display` selalu throw "Invalid Team protocol v1 HTTP response"; (5) `page.title()` Playwright async dipanggil sinkron → title selalu kosong; (6) `toolCanUseTab` hanya `has(tabId)` | Host diperbaiki: shape tab valid-skema dari cache `lastTitle`/`lastUrl`; preview JPEG nyata ≤960×600; tool `fill_fields` (tolak password), `drag`, `act`, `handle_dialog` (handler per page), `set_environment`; `run_script` `step()`/`log()`/builder sinkron `.nth(i)` (method → objek polos ber-field angka); eviction hanya milik sendiri/idle (`lastUsedAt`, env `HADAM_BROWSER_MAX_TABS` default 8); `toolCanUseTab` pola desktop; self-check `ready()`. E2E `HEADLESS_BROWSER_TOOLS_OK` (20 asersi) + regresi mask hijau; Chromium NAS terbukti sehat sebelumnya | resolved | browser/headless | src/headless/headless-browser-host.ts, src/headless/server-main.ts, scripts/headless-browser-tools-e2e.ts | 1x (2026-12-09) |
| F-026 | Situs yang butuh login tidak bisa dijangkau browser headless: `importSignIn` stub `{cookies:[]}`, tanpa `prepareSecret` `submit_secret` selalu "secureAuthUnavailable", tanpa vault `list_logins` kosong | Headless tidak pernah memasang `passwordVault`/`vaultItems` dan host tidak mengimplementasikan impor sesi/`prepareSecret`. Padahal cipher file headless interface-nya persis `SecretCipher` yang dipakai `VaultStore` desktop | `importSignIn` nyata (cookie `browserSignInCookieFitsHost` saja, storage hanya origin persis, reload; SameSite wire→Playwright dipetakan); `prepareSecret` nyata (validasi target desktop, `vaultFillable` dari tipe field, `submit` tanpa secret di argumen); vault lokal `VaultService`+`VaultStore(openbot-vault-v1.json, cipher)` diteruskan ke `AgentService`. E2E `HEADLESS_BROWSER_LOGIN_OK` (16 asersi) + regresi tools/mask hijau. Batas tetap: takeover GUI no-op, connector password-manager desktop-only, `answerHttpSignIn` no-op | resolved | browser/vault | src/headless/headless-browser-host.ts, src/headless/server-main.ts, scripts/headless-browser-login-e2e.ts | 1x (2026-12-09) |
| F-027 | User belum bisa membuka browser: error `http/404/team_api_error` | String itu format gateway (`team-webrtc-host-peer.ts:896`, code default bila body tanpa `code`). Satu-satunya 404 jalur buka-panel: `route-browser.ts` viewSessions — **`browserView` tidak pernah diteruskan ke `TeamApiServer` di headless** → selalu 404 `browserViewUnavailable`. Host juga tidak menyediakan `startView`/`dispatchViewInput`/`copyViewSelection`/`answerViewDialog` (stub null) | `BrowserViewGateway` desktop dibangun di `server-main` (authenticate via `teamStore.authenticate`) dan diteruskan sebagai `browserView`; host menyediakan keempat operasi nyata (polling screenshot JPEG ~150ms, mouse/keyboard Playwright, selection text, dialog handler F-025). E2E `HEADLESS_BROWSER_VIEW_OK` (10 asersi) + regresi login/tools/mask hijau | resolved | browser/team-api | src/headless/headless-browser-host.ts, src/headless/server-main.ts, scripts/headless-browser-view-e2e.ts | 1x (2026-12-09) |
| F-028 | Setelah F-027 terpasang: desktop "Invalid browser view frame", APK "the live view of this page failed" | `startView` headless mulai `sequence = 0`; validator klien `decodeBrowserViewFrame` menolak `sequence < 1` → socket ditutup 1000 pada frame pertama. Gateway meng-encode ulang frame (magic OBV1 benar) — hanya sequence host yang salah | Sequence mulai 1; e2e kini round-trip tiap frame host lewat `encodeBrowserViewFrame`→`decodeBrowserViewFrame` (validator klien yang sama). `HEADLESS_BROWSER_VIEW_OK` seq0=1 | resolved | browser-view | src/headless/headless-browser-host.ts, scripts/headless-browser-view-e2e.ts | 1x (2026-12-09) |
| F-029 | Log NAS: `[browser] GAGAL start: Target page, context or browser has been closed` lalu `siap` sesudahnya | Race `#ensureContext` tanpa penguncian: dua caller bersamaan sama-sama launch, saling menimpa `#browser`/`#context`, yang kalah ditutup saat dipakai | Satu `#launching` promise bersama (`??=` + finally reset); e2e konkuren 4× open bersamaan 4/4 berhasil, nol Target-closed | resolved | browser/headless | src/headless/headless-browser-host.ts, scripts/headless-browser-tools-e2e.ts | 1x (2026-12-09) |
| F-030 | Cherry-pick 0.87 Fase 1–2: celah lama `agent-turn-retry` + `continuesCutReply` belum ter-port sejak 0.86; batch kecil/medium belum ada | Headless berhenti di 0.86; upstream 0.87 menambah 10 kapabilitas V10 baru; dua fitur lama hanya separuh ter-port | Fase 1 batch1–3 (`3a34b5f`/`0718c03`/`18ea540`): caps delta-item-type/ui-block-health/usage-read-failed-reason/channel-task-starts/inline-file-bodies + turn-retry; CAPTCHA guidance, skill revision, skill-loads, spaced ids, backup keep; channel no-summary-wait, own-chat note, Slack bot-ID. Fase 2 (`c0311e5` steer, `c6f28e4` question card, `f67f53d` move-back+naming): Claude steer semaphore/held, kartu tanpa expiry + closed-question notes, `agent-thread-naming-v1`. E2E `HEADLESS_087_*_OK` per slice | resolved | upstream-0.87 | packages/contracts/src/team-protocol/current.ts, src/backend/claude-client.ts, src/backend/agent-service.ts | 1x (2026-12-09) |
| F-039 | Webhook routines mati total di headless + tidak ada custom webhook domain | `TeamApiServer` headless tidak pernah menerima opsi `events` → kapabilitas `events-v1`/`webhook-tests-v1`/`webhook-sender-secret-v1`/`webhook-agent-secret-v1` mati; `HostEventsService`/`WebhookRelay`/`HostEventsRuntime` tidak pernah dibangun headless; `AgentService` tanpa `agentApiKeys` → `giveSecretToAgent` selalu invalid | Port `fa853a371`: `webhook-domain-v1` (append V10) + `webhook-domain.ts` (normalize, probe 415/401 paralel 10s, file `openbot-webhook-domain-v1.json`) + hunks `host-events-api/service/inputs`, `webhook-relay` URL domain, `route-events`, gate `team-api-server`. Builder baru `headless-events-services.ts` meniru desktop (`application-services.ts:2977-3023` versi kita + domain 0.87): relay+domain+files+`handleWebhooks`+runtime start; `AgentApiKeys` dipasang ke `AgentService` (`registerSaved`/`syncVault`/`onChanged`). EN i18n error.backend.webhookDomain* + routine.webhook.domain*. E2E `HEADLESS_087_WEBHOOK_DOMAIN_OK` (17 asersi) + regresi batch1/workflow-channels | resolved | webhook/events | src/headless/headless-events-services.ts, src/main/webhook-domain.ts, src/main/host-events-service.ts | 1x (2026-12-09) |
| F-040 | Your Year recap belum ada di headless (kapabilitas `server-recap-v1` tidak diiklankan, route tidak ada) | Headless berhenti di 0.86 untuk fitur ini; `AgentService.getServerRecap`, `readServerRecaps`, worker recap, dan route belum ter-port; `admin.timezone` juga belum dipasang headless | Port slice server-side `6854a2146`: `ipc-server-recap` (edisi 2026-08-01..2026-12-31, tutup 2027-02-01) + `server-recap-v1` append V10 + codecs; `database/server-recap.ts` (419 baris, SQL proyeksi + zoned time + per-person batch); `AgentUsage.readRecaps`; `usage-report-reader` `readServerRecapInWorker` + worker branch `recap`; `AgentService.getServerRecap` (cache batch 15 menit keyed tz+hidden, semaphore 1 read); `route-server-recap` POST `/v1/recap`; gate kapabilitas selalu true (agents selalu ada). Headless: `ServerTimezonePreferenceStore` di admin builder (`openbot-server-timezone-v1.json`, `localTimezone()`), `localReaderId` tidak dipasang (route fallback ke member.id). Renderer deck + mock + IPC local handler dilewati (headless tanpa renderer). E2E `HEADLESS_087_SERVER_RECAP_OK` (16 asersi: DB temp seed pesan+usage, hidden excluded, route 200/400, cap V10) + regresi batch1/workflow-channels | resolved | recap/team-api | src/backend/database/server-recap.ts, src/backend/agent-service.ts, src/main/team-api/route-server-recap.ts | 1x (2026-12-09) |

## 5. Catatan sesi

### 2026-12-09 - sesi (21) — Cherry-pick 0.87 Fase 3 slice 1: webhook-domain + events wiring
- Commit runtime: `c67c2a0`. HEAD `c67c2a0` == `origin/main` (docs sesi ini menyusul sebagai commit terpisah).
- Temuan slice: headless **tidak pernah** memasang `events` ke `TeamApiServer` — webhook routines mati total, bukan hanya domainnya. Dependensi semua ada (`HostEventsService`, `WebhookRelay`, `HostEventsRuntime`, `webhook-event-files`, `signal-ingress` dari Slice C, `WorkflowsHandle.receiveWebhook`, `centralAuth.registerWebhookRoute`).
- Port `fa853a371` (server-side saja; renderer/preload/i18n non-en/locales dilewati): kontrak `webhook-domain-v1` append V10 + codecs + registry; `WebhookDomainSettings` di `ipc-events` + endpoint `events:get/set-webhook-domain`; `webhook-domain.ts` (normalize label/TLD, privat ditolak, probe paralel 415=`text/plain` + 401=`application/json`, timeout 10s, `PreferenceStore`); hunks domain di `host-events-api/service/inputs`, `webhook-relay` (URL dari domain bila diset), `route-events`, gate kapabilitas.
- Scope dijaga: `removed()`/`connectAgain()` dari ref **tidak** ikut (commit host-removal lain). `domain` di `WebhookRelayOptions` dibuat opsional (`?:`) agar konstruksi desktop lama tidak pecah — perilaku sama saat tidak diset.
- Builder `headless-events-services.ts` meniru desktop 0.85 kita (`application-services.ts:2977-3023`) + domain: `hostWebhookDomain` dengan `fetch` global (headless tanpa Electron `net.fetch`; `credentials:"omit"`, `cache:"no-store"`), `ensureHost` cek `hostSiteCredential` lalu gagal jujur (registrasi host penuh ada di `ensureRegistered`/`publishLoop`), principal dari `centralAuth.getState()`. Runtime di-start agar `syncRoutes` terjadwal ulang; `openbot-webhook-domain-v1.json` + `webhook-events/` di dataDir.
- `AgentApiKeys` dipasang di `server-main` sebelum `AgentService` (pola desktop: `registerSaved` + `syncVault().ignore` + `vault.onChanged`) — prasyarat `giveSecretToAgent`. `events` diteruskan ke `TeamApiServer`; `stop()` di shutdown.
- Bukti lokal: `HEADLESS_087_WEBHOOK_DOMAIN_OK` (17 asersi: cap/route/codec, normalize valid/invalid, URL, teks i18n, service check-before-save, relay URL, route, gate, wiring) + regresi `HEADLESS_087_BATCH1_OK` (delta=101) + `HEADLESS_WORKFLOW_CHANNELS_OK`; typecheck contracts + i18n bersih; touched tsc 5 hit lama di `server-main` (bukan baris baru).
- Sisa: rebuild NAS + uji visual (routine webhook di APK; set domain kustom lewat UI desktop/APK setelah re-pair — kapabilitas baru). Fase 3 berikutnya: server-recap (slice 2 disarankan) atau keputusan port/defer per fitur (Google Workspace, WhatsApp API-key, agent-memory-source, email-multi-account).

### 2026-12-09 - sesi (22) — Cherry-pick 0.87 Fase 3 slice 2: server-recap (Your Year)
- Commit runtime: `e289eb7`. HEAD `e289eb7` == `origin/main` (docs sesi ini menyusul sebagai commit terpisah).
- Port slice server-side `6854a2146` (Your Year): kontrak `ipc-server-recap` + `server-recap-v1` append V10; backend `database/server-recap.ts` + `AgentUsage.readRecaps` + worker `readServerRecapInWorker`/branch `recap`; `AgentService.getServerRecap` (batch semua member satu scan, cache 15 menit per tz+hidden, 1 read berjalan); route `POST /v1/recap` (admin/member biasa boleh — route hanya cek kapabilitas + parse tahun).
- Headless: `ServerTimezonePreferenceStore` nyata di `headless-admin-services` (`admin.timezone`, file `openbot-server-timezone-v1.json`) — sebelumnya `admin.timezone` undefined sehingga recap akan selalu UTC dan route host-timezone mati. `localReaderId` sengaja **tidak** dipasang (route fallback ke `member.id`; unsigned host messages tidak masuk untuk joined client — paritas cukup untuk NAS single-owner).
- Scope dijaga: renderer deck (`wrapped`), mock, IPC `agent-handlers` local/remote, preload tidak ikut — headless tanpa renderer; APK/desktop joined-client mendapat data lewat route saat mereka punya UI recap sendiri.
- Bukti lokal: `HEADLESS_087_SERVER_RECAP_OK` (16 asersi: cap/edition/bad-year, seed DB temp 2 pesan user + 2 turn + tokens 200/50, range 2026-08-01..07, hidden agent/model excluded, decode round-trip, cap V10 teriklankan, route 400 tahun salah + 200 bentuk benar) + regresi `HEADLESS_087_BATCH1_OK` (delta=102) + `HEADLESS_WORKFLOW_CHANNELS_OK`; typecheck contracts + i18n bersih; touched tsc 0 hit.
- Jebakan: `git show > file` di PowerShell menulis UTF-16LE (null bytes) — worker recap di-copy ulang dengan `Copy-Item` dari `.openbot-ref` langsung (UTF-8 bersih, 52 insertion).
- Sisa: rebuild NAS + re-pair APK lalu uji visual (kartu Your Year bila APK 0.87 menampilkannya untuk joined server). Fase 3 berikutnya menunggu keputusan: Google Workspace / WhatsApp API-key / `agent-memory-source` / `email-multi-account` (port per slice atau defer tercatat).

### 2026-12-09 - sesi (20) — Sinkronisasi memori/docs sebelum cherry-pick berikutnya
- Atas instruksi user: "oke, update @hadam dan dokumen2 karena setelah ini kita akan melakukan update cherry pick".
- HEAD repo `3cc78bd` == `origin/main` (bersih). `.openbot-ref` terverifikasi v0.86.1 `bbe8b6f` detached/clean — sumber diff cherry-pick berikutnya siap tanpa perlu update ref.
- Disesuaikan: header memori (`Terakhir diperbarui`/`last_scanned_commit` → `3cc78bd`), registri docs (tambah design 0.86; status design lama → selesai; `implementation-plan.md` ditandai arsip historis, bukan antrean aktif), kapabilitas (perintah Windows bun.exe + `PLAYWRIGHT_GLOBAL`, daftar e2e browser baru, env browser, prosedur cherry-pick), keputusan penting (sumber ref v0.86.1 + 0076 tidak dibawa, Vercel, MCP, lapis browser F-025–F-029).
- Tidak diubah isinya: `design-upstream-cherrypick-0.86.md` (hasil eksekusi sudah lengkap), `progress.md`/`architecture.md` (sudah mutakhir s/d F-029; header progress masih menyebut 2026-12-07 — diperbaiki sekalian di bawah).
- Sisa antrean audit lama (belum dikerjakan, hanya bila user minta): H-02 `run_script`/`evaluate` gate, H-03 BrowserContext per-agent + L-05, M-03 backpressure, M-08 Docker hardening, M-09 supervisor DB, M-11 harness vitest, L-02, L-06 untrack `*.tsbuildinfo`. Multi-akun `providerAccounts`/`providerHostSignIns` dan `SignInRelayHost` tetap slice terpisah.

### 2026-12-09 - sesi (19) — Race launch Chromium F-029 selesai lokal
- Log user: GAGAL (Target-closed) lalu siap — race `#ensureContext` tanpa lock, bukan kerusakan browser.
- Perbaikan: `#launching` promise bersama; e2e 4× open konkuren 4/4.
- Sisa: rebuild NAS; log startup kini satu baris siap.

### 2026-12-09 - sesi (18) — Frame live view sequence F-028 selesai lokal
- User: masih belum bisa terbuka — desktop "Invalid browser view frame", APK "the live view of this page failed".
- Akar: sequence frame pertama saya 0, validator klien menolak `sequence < 1`. Satu karakter, seluruh stream mati di frame pertama.
- Perbaikan: mulai dari 1 + e2e round-trip validator klien per frame (`START_VIEW_FRAMES_VALID`).
- Bukti lokal: `HEADLESS_BROWSER_VIEW_OK`; typecheck bersih.
- Sisa: rebuild NAS + uji visual panel browser desktop/APK.

### 2026-12-09 - sesi (17) — Live view headless F-027 selesai lokal
- User: belum bisa membuka browser, `http/404/team_api_error` + log startup NAS (tidak ada error browser di log — sesi view memang tak pernah dibuat).
- Akar: `browserView` tidak pernah diteruskan ke `TeamApiServer` di `server-main` → route viewSessions selalu 404. Gateway desktop (`BrowserViewGateway`) bebas Electron dan bisa dipakai ulang; yang kurang hanya 4 operasi host.
- Host kini: `startView` polling screenshot JPEG, `dispatchViewInput` pointer/key/paste/cut, `copyViewSelection`, `answerViewDialog`. `server-main` buat gateway bila browser nyata aktif; `TeamApiServer.stop()` sudah memanggil `browserView.stop()`.
- Bukti lokal: `HEADLESS_BROWSER_VIEW_OK` (10 asersi); regresi login/tools/mask hijau; typecheck bersih.
- Sisa: rebuild NAS + uji visual panel browser APK/desktop.

### 2026-12-09 - sesi (16) — Jalur login headless F-026 selesai lokal
- Atas instruksi user "Oke kerjakan" untuk jalur login/vault yang ditunda di sesi 15.
- `importSignIn` nyata: cookie hanya yang `browserSignInCookieFitsHost`, storage hanya bila `isBrowserSignInOrigin` dan origin persis halaman; reload sesudahnya. Jebakan: SameSite wire lowercase vs Playwright kapital — petakan (`lax→Lax`, `strict→Strict`, `no_restriction→None`).
- `prepareSecret` nyata: validasi target meniru desktop; `vaultFillable` dari tipe field di halaman (bukan asumsi); `submit` mengisi via locator, secret tidak pernah lewat argumen tool.
- Vault lokal: `VaultService`/`VaultStore("openbot-vault-v1.json", cipher headless)`; interface cipher identik `SecretCipher` jadi tanpa adaptor.
- Bukti lokal: `HEADLESS_BROWSER_LOGIN_OK` (16 asersi); regresi tools/mask hijau; typecheck file disentuh bersih.
- Batas tetap: takeover GUI no-op (kartu takeover + impor sesi dari komputer user adalah jalurnya); connector 1Password/Bitwarden/ProtonPass desktop-only; `answerHttpSignIn` no-op.
- Sisa: rebuild NAS + uji visual (bot sign-in dengan login tersimpan; impor sesi dari desktop).

### 2026-12-09 - sesi (15) — Browser headless F-025 selesai lokal
- User: "bot-bot tidak bisa mengakses browser semestinya, kebanyakan masih curl. bisa ditelusuri?" lalu "oke lakukan sesuai saranmu cek di local sebelum push" + log NAS (env benar, error display berulang, mask OK di container).
- Temuan (log NAS mengonfirmasi): Chromium container SEHAT; akar di kode host — 6 hal (lihat F-025). Validator beku provider-aware-codec: tab wajib `ownerBotId`, preview wajib JPEG ≤960×600.
- Jebakan implementasi: builder `role/text/css` harus SINKRON (async → Promise, `.nth` undefined); `.nth(i)` method → objek polos ber-field angka (jangan satu objek); `page.title()` async → cache `lastTitle`/`lastUrl`; screenshot preview valid tanpa lib gambar = viewport sesaat 960×600 lalu pulihkan.
- Bukti lokal: `HEADLESS_BROWSER_TOOLS_OK` (20 asersi) + `HEADLESS_BROWSER_PASSWORD_MASK_OK`; typecheck file browser bersih (lib dom). Lokal butuh `PLAYWRIGHT_GLOBAL` ke salinan playwright cache bun (di container tetap `/usr/local/lib/node_modules`).
- Sisa: rebuild NAS + uji visual (panel browser APK, bot browsing tanpa curl). Jalur login/vault tetap slice terpisah.

### 2026-12-08 - sesi (14) — Koneksi APK (ICE) + Vercel + Apps/MCP selesai lokal
- Commit runtime: `ba08e57` (ICE), `dcbbb9f` (Vercel), `2238534` (MCP). Runtime HEAD `2238534` (docs terpisah menyusul di commit ini).
- Atas instruksi user: "lanjutkan commitnya terutama bagian connect apk, tambah custom connect vercel dan apps". Urutan per commit terverifikasi sebelum commit berikutnya.
- ICE (F-022): penyelidikan fondasi menemukan batas library, bukan sekadar wiring hilang — polyfill `restartIce` Not implemented + `createOffer` deferred statis; native offer-kredensial-baru crash dari `stable` (Bun dan Node, Windows, libdatachannel 0.24.6). Implementasi memakai native yang disuntik; jangan mencoba `createOffer({iceRestart:true})` atau init ufrag baru dari kode headless — crash proses.
- Vercel (F-023): provider `vercel` key-only via Pi ke `https://ai-gateway.vercel.sh/v1`. Perlu Pi CLI ter-download di NAS seperti inception/deepseek/openrouter; kunci disimpan lewat dialog/API credential store, tidak pernah di-commit.
- MCP (F-024): `headless-mcp-services.ts` (owners + access + host sign-ins) diteruskan ke `TeamApiServer`; late bind ke `AgentService`. Jebakan e2e: route list adalah **GET** `/v1/mcp-servers`; save server baru wajib `id: ""`.
- Bukti lokal: `HEADLESS_ICE_RESTART_OK`, `HEADLESS_VERCEL_PROVIDER_OK`, `HEADLESS_MCP_OK`; regresi loopback/bridge-signal/providers/apps hijau; contracts typecheck bersih.
- Sisa: rebuild + re-pair di NAS + uji visual user (Hermes pasca-`libatomic1` `c6d6cfe`, koneksi APK, Vercel di Other providers, pasang plugin katalog). SignInRelay/provider-accounts tetap slice terpisah.

### 2026-12-08 - sesi (13) — Slice C: wiring Apps (connectors + plugin catalog) selesai lokal
- Commit: `c25b2ba` (fix) + `5eee669` (e2e). Runtime HEAD `5eee669` (docs terpisah menyusul).
- Atas instruksi user "Aku butuh bagian dari apps itu dari apk maupun desktop" setelah pesan APK "cannot connect apps" (blocked.update). Gate produksi: `connectors-v1` <- `options.connectors !== undefined`; `plugin-catalog-v1` <- `pluginCatalogLoaded() === true` (hanya sesudah katalog remote pertama dimuat).
- Implementasi: modul baru `src/headless/headless-apps-services.ts` meniru `createMessagingServices` desktop (MessagingService + drivers Slack/Discord/Telegram/WhatsApp, SignalIngress, GitHubRelay, GitHubConnectorService, PluginCatalogService); accountSession = centralAuth headless, readHostId dari teamStore, openExternal no-op (tidak ada browser). Builder admin menerima `apps?` opsional (e2e lama tetap jalan); server-main membangun Apps sesudah builder (sidebarLayout nyata) lalu meneruskan connectors/pluginCatalogLoaded ke TeamApiServer. `stop()` saat shutdown.
- Bukti lokal: `HEADLESS_APPS_OK` — `CAP_CONNECTORS_V9 ok=true`, `CAP_PLUGIN_CATALOG_V10 ok=true` (sesudah satu `load()` katalog), `GITHUB_STATUS 200`; regresi providers/folders hijau; typecheck file disentuh bersih.
- Jebakan Slice C: (1) `plugin-catalog-v1` placement V10 dan hanya teriklankan sesudah katalog remote dimuat — memeriksa string di V10 sebelum load pertama selalu false; header protokol wajib (tanpa itu 426). (2) `Effect.runPromise` mengembalikan Promise — `.pipe` sesudahnya error; bungkus Effect di dalamnya. (3) Driver/failure/catalog path persisnya dari import desktop (slack/slack-driver dst), bukan tebakan flat.
- Bukti NAS (Synology, container): `HEADLESS_APPS_OK` dari jalur produksi — `PLUGIN_CATALOG_LOADED true`, `CAP_CONNECTORS_V9 ok=true`, `CAP_PLUGIN_CATALOG_V10 ok=true`, `GITHUB_STATUS 200`. Sisa: uji visual user (bagian Apps terbuka di APK setelah re-pair; katalog butuh egress ke API OpenBot).


### 2026-12-08 - sesi (12) â€” Slice B: wiring admin.providers produksi selesai lokal
- Commit: `be99ade` (fix) + `6da256f` (e2e). Runtime HEAD `6da256f` (docs terpisah menyusul).
- Atas instruksi user "oke, lanjut ke B" setelah bukti container Slice A. Pola desktop (`application-services.ts`): `providerUse.load()` â†’ `HermesInstaller` (menunjuk balik `service.refreshProvider`) â†’ `ProviderRuntimeManager` (callback `updateRuntime` â†’ `service.updateProviderCli`) â†’ `initialize()` â†’ `AgentService` menarik `offProviders`/`bundledExecutables`; `createCustomProviderChanges` sesudah service; `admin.providers` di 3650.
- Implementasi: modul baru `src/headless/headless-provider-admin.ts` (`headlessProviderServiceOptions` + `buildHeadlessProviderAdmin`, kontrak persis `TeamApiProviders`); `buildHeadlessAdminServices` menerima `providers?` opsional (e2e lama tanpa provider tetap jalan); `server-main` membangun manager sebelum service dengan late binding `agents` (pola `localSkillTools`), `root=provider-runtimes/`, `downloadRoot=provider-runtimes/.downloads/`, `providerRuntimes.stop()` saat shutdown. Tanpa `launchProcess` (Linux; desktop hanya Windows).
- Bukti lokal: `HEADLESS_PROVIDERS_OK` â€” provider dari builder produksi (`CAP_PROVIDERS_V9 ok=true`, `RUNTIMES_STATUS 200`, `CUSTOM_LIST 200`); regresi folders/compaction/skills/skill-tools/workflow-channels hijau; typecheck file disentuh bersih. Log e2e membuktikan manager nyata jalan (semua provider selain opencode not-installed seperti NAS).
- Jebakan Slice B: (1) kapabilitas providers/custom-provider placement-nya V9 (`current.ts:797,861`), bukan V10 â€” string V9 tidak ada di delta V10 (`encodeTeamCapabilitiesV10` hanya delta sesudah baseline), memeriksa string V9 di body V10 selalu false; header `OpenBot-Protocol-Version` wajib ada (tanpa itu 426). (2) `createCustomProviderChanges` butuh `AgentService` yang sudah ada â€” dirakit sesudah service, bukan sebelum. (3) `Effect.tap` + `runCauseEffect` mengembalikan Promise, bukan Effect â€” jangan dibungkus di jalur Effect.
- Bukti NAS (Synology, container): server online (87 model opencode) + `HEADLESS_PROVIDERS_OK` dari jalur produksi. Regresi Dockerfile pasca-Slice B (`native-runtime.lock.json` tidak disalin ke image, container crash-loop) diperbaiki di `630fd47` dan terverifikasi rebuild. Sisa: uji visual user (halaman provider terbuka di APK setelah re-pair; download CLI butuh egress internet NAS). Multi-akun/sign-in (`providerAccounts`/`providerHostSignIns`) tetap slice terpisah.

### 2026-12-08 - sesi (11) â€” Slice A: wiring sidebarPins produksi (C11b) + koreksi klaim provider
- Commit: `fd9c5a6` (fix) + `24af2bf` (e2e). Runtime HEAD `24af2bf` (docs terpisah menyusul).
- User melaporkan tidak bisa menambah provider lewat APK (hanya OpenCode tersedia) dan meminta periksa ulang klaim 8 provider + update C7â€“C11. Temuan read-only: (1) 8 nama C9 adalah `CONTEXT_COMPACTION_SIZE_PROVIDERS` â€” enum kunci ukuran compaction, bukan provider tersedia; (2) halaman provider digerbang `admin.providers !== undefined` (`team-api-server.ts:3537-3555`) dan headless tidak memasangnya (admin hanya skills/marketplace/templates/folders/agentLimit/contextCompactionSizes); `ProviderRuntimeManager`/`ProviderUseSettingsStore`/`createCustomProviderChanges` tidak pernah dibangun headless; (3) image Dockerfile hanya memasang CLI opencode (+Playwright) â€” driver backend kedelapan provider ada tetapi tanpa CLI katalognya kosong; (4) C11b gate `sidebarPins !== undefined` tidak dipasang `server-main` â€” e2e folders hijau semu karena mengonstruksi `SidebarPinStore` manual.
- Verdict C7â€“C11 vs gate produksi: C7 terpasang (efek hanya CLI yang jalan = opencode di NAS), C8 terpasang, C9 terpasang, C10 terpasang (`routineRunPlaces`), C11a terpasang di engine (e2e lama hanya adapter), C11b BELUM terpasang sebelum slice ini, C11c terpasang di framing.
- Slice A (dikerjakan atas persetujuan user "oke, A dahulu"): `SidebarPinStore` (`openbot-sidebar-pins-v1.json`, `load()`) dibangun di `buildHeadlessAdminServices` mengikuti pola `sidebarLayout`, diteruskan ke `TeamApiServer` sebagai `sidebarPins`; e2e folders kini mengambil pin dari builder.
- Bukti lokal: `HEADLESS_FOLDERS_OK` dengan pin dari builder (`CAP sidebar-folder-pins-v1 (v10) true`, set/read 200, legacy tanpa folderItems); regresi compaction/skills/skill-tools hijau; typecheck file disentuh bersih.
- Bukti NAS (Synology, container): `HEADLESS_FOLDERS_OK` dari jalur builder produksi; log provider-runtime mengonfirmasi semua provider selain opencode not-installed/error karena CLI tidak ada di image (Layer 2).
- Sisa: Slice B `admin.providers` (ProviderUse+ProviderRuntimeManager+CustomProviderChanges, butuh egress download CLI dari NAS) menunggu instruksi user. Re-pair APK wajib setelah capability set berubah.

### 2026-12-08 - sesi (10) â€” cherry-pick 0.86 C7 + C8 selesai lokal
- Commit: C7 `567c42d`+`24cd332`; C8 `d2c6d3f`+`2e524ac`. Runtime HEAD `2e524ac` (docs terpisah menyusul).
- C7: `relistWhileRunning` untuk opencode+pi (2 baris). Model yang ditambah saat server jalan kini muncul di picker tanpa restart; inception dkk tidak berubah.
- C8: jalur read mailbox melewatkan delivery yatim (warn-once); load membuangnya sebagai skipped row; `unresolvedAgentIds()` baru untuk `list_agents`.
- Bukti lokal: `HEADLESS_MODEL_RELIST_OK`, `HEADLESS_MAILBOX_MISSING_OK`; regresi mailbox lama, skill-tools, folders, skills/marketplace tetap hijau; typecheck file disentuh bersih.
- Bukti NAS (Synology, container): kedua e2e OK â€” C7 `AFTER_REREAD` memuat `added-model` + `EMPTY_REREAD_KEEPS_LIST true`; C8 `skippedRows` pada reload + semua jalur read tanpa throw.
- Jebakan C8: sumber load adalah proyeksi DB (`readMailboxState`), bukan file mentah â€” seed orphan harus lewat DELETE baris `projection_mailbox_messages` setelah seed valid, bukan menulis delivery yatim langsung (FK menolak).
- Sisa: uji visual user (model baru muncul di picker tanpa restart).

### 2026-12-08 - sesi (9) â€” cherry-pick 0.86 C9â€“C11 selesai lokal (5 slice)
- Commit: C11c `eaa6e00`+`778d8b2`; C11b `f11a409`+`ef1690a`; C9 `3d205f6`+`6095bd8`; C11a `bb99099`+`06fccbd`; C10 `4f8e0b1`+`7f0d417`. Push runtime HEAD `7f0d417` (docs terpisah menyusul).
- Isi: file-request-id (framing V10), sidebar-folder-pins (folderItems + SidebarPinStore), context-compaction-sizes (default 200K + resolver), queue-welcome (flag + skipWelcome), routine-check-scripts (migrasi 0074+0075, runner, scheduler, routineRunPlaces headless).
- Bukti lokal: kelima e2e baru + folders hijau; regresi skills/marketplace, workflow channels, publish lifecycle, bridge-signal tetap hijau; typecheck file disentuh bersih.
- Jebakan: `current.ts` harus mengekspor ulang konstanta kapabilitas baru; validator frozen queue menolak `position: 0` dan field bentuk internal â€” e2e memakai bentuk wire; `spawn` `.sh` di Windows = EFTYPE (exec penuh hanya di Linux/container).
- Bukti NAS (Synology, container): `HEADLESS_ROUTINE_CHECK_SCRIPTS_OK` dengan `EXEC skip=skip wake=wake windows=false` â€” exec check-script penuh terbukti di Linux.
- Sisa: uji visual user di APK setelah rebuild NAS; bila cache kapabilitas lama tertahan, hapus lalu pair ulang server.

### 2026-12-08 - sesi (8) â€” folder agent + putus-sambung diperbaiki & terverifikasi NAS (e2e)
- Commit: folder `fba3fe7` (wiring) + `ec7a91e` (e2e); publish `fb263d0` (fix) + `3f2601c` (e2e). Push `3f2601c` (runtime HEAD).
- Bug folder (F-016): headless tak memasang `admin.folders`/`channelFolders`/`sidebarLayout` â†’ kapabilitas mati + mutate sidebar 503. Kini nyata seperti desktop.
- Bug putus (F-017): publishLoop stop/start pada signal event pertama termasuk error peer. Kini restart hanya recovery-failure/fiber-mati; event difilter peerId host.
- Bukti lokal: `HEADLESS_FOLDERS_OK`, `HEADLESS_PUBLISH_LIFECYCLE_OK`; regresi `SKILLS_MARKETPLACE_OK`, `HEADLESS_WORKFLOW_CHANNELS_OK`, `HEADLESS_BRIDGE_SIGNAL_OK`; typecheck file disentuh bersih.
- Jebakan ditemukan e2e offline: `bridge.once("error")` terpicu event klien lalu dilepas Node (waiter kehilangan event host) + `emit("error")` tanpa listener permanen melempar `ERR_UNHANDLED_ERROR` â€” helper kini listener permanen + cleanup.
- Bukti NAS (Synology, container): `HEADLESS_FOLDERS_OK` + `HEADLESS_PUBLISH_LIFECYCLE_OK` via `docker exec hadam env -u HADAM_DATA_DIR bun /app/scripts/<e2e>.ts` â€” cap folder true, folders/sidebar 200; lifecycle offline hijau.
- Koreksi flap (F-018): fiber `gateway.start` sukses terbaca sebagai fiber mati â†’ publish flap â†’ APK `host_unavailable`/`permission_denied` setelah rebuild F-017. Kini hanya `Exit.isFailure` yang restart (`startFiberRestart`). Bukti NAS: log `Host is online on Signal.` tunggal tanpa `Signal publish restarting` berulang + user konfirmasi server online di APK.
- Sisa: â€” (folder agent sudah bisa digunakan di APK, konfirmasi user 2026-12-08). Log encode `Invalid Team protocol` dari sesi ini belum terkonfirmasi hilang â€” bila masih muncul, telusuri route-nya terpisah.

### 2026-12-07 - sesi (7) â€” Workflow channelsUnsupported diperbaiki & terverifikasi NAS
- Commit: `a9f51e5` (fix wiring) + `faa889d` (e2e regresi), push `faa889d`.
- Akar: headless tak meneruskan `channels` ke `TeamApiServer` (kapabilitas `channel-chats-v1` mati, `GET /v1/channels` 400) dan tak memasang `channelPost` ke engine workflow. Lihat F-015.
- Bukti lokal: `HEADLESS_WORKFLOW_CHANNELS_OK` (kedua cap true, list 200, output step done, note terposting); regresi `SKILLS_MARKETPLACE_OK` + `HEADLESS_SKILL_TOOLS_OK`; typecheck file disentuh bersih.
- Bukti NAS: `HEADLESS_WORKFLOW_CHANNELS_OK` via `docker exec hadam env -u HADAM_DATA_DIR bun /app/scripts/headless-workflow-channels-e2e.ts` (guard M-12 menolak `/data` produksi bila env dibiarkan).
- Sisa opsional: konfirmasi visual user di APK/desktop setelah rebuild; bila cache kapabilitas lama tertahan, hapus lalu pair ulang server di aplikasi.

### 2026-12-07 - sesi (6) â€” fix audit M-12/M-14/M-10/M-01/M-02/M-05 selesai & terverifikasi NAS
- Commit berurutan (satu fix per commit, push `17deb65`): `de91423` docs triase; `f7352f8` M-12 e2e guard temp dir + tolak `/data`; `b4df2c2`+`8b05df7` M-14 masking password + harness loopback HTTP; `1c4515d` M-10 guard `undefined` provider-visibility; `3c715d5` M-01/M-02 publishLoop once/race/timeout + bridge `error`/ICE; `67f6e5c`+`f0b2420` fix regresi Effect API (`Fiber.await`+`Exit.isFailure`); `7aa43aa` M-05 storage nyata; `17deb65` snapshot evaluate terstruktur.
- **HADAM_AUTO_APPROVE tetap default ON** (keputusan pemilik, `b6a8836`/F-007) â€” tidak diubah oleh rangkaian ini.
- Bukti lokal: `SKILLS_MARKETPLACE_OK`, `HEADLESS_SKILL_TOOLS_OK`, `HEADLESS_PROVIDER_VISIBILITY_OK`, `HEADLESS_BRIDGE_SIGNAL_OK`, `HEADLESS_STORAGE_REAL_OK`; typecheck file disentuh bersih.
- Bukti NAS (Synology): server `Host is online on Signal` stabil tanpa TypeError; `HEADLESS_STORAGE_REAL_OK` (workspace 8192 B); `HEADLESS_BROWSER_PASSWORD_MASK_OK` (`ELEMENTS 4`, `PASSWORD_LEAKED false`, `TEXT_VALUE_VISIBLE true`).
- Sisa antrean audit (belum dikerjakan): H-02 gate `run_script`, H-03 BrowserContext per-agent + L-05 owner check, M-03 backpressure, M-08 Docker hardening, L-02 parse model, L-06 untrack tsbuildinfo.

### 2026-12-07 - sesi (5) â€” triase audit
- Sumber: audit read-only sesi `ses_db08e2343ffeoxJvuCp0zjjpRv` (H-01..H-05, M-01..M-14, L-01..L-08).
- Metode: verifikasi ulang tiap temuan terhadap HEAD `94e6e3c` (kode + commit + docs). Hasil: `docs/audit-triage-2026-12-07.md`.
- **HADAM_AUTO_APPROVE default ON = keputusan sadar pemilik** (commit `b6a8836`, F-007) â€” audit H-01 diterima faktual tapi rekomendasi "default off" **ditolak**; server tetap single-owner trusted NAS. Jangan ubah default tanpa instruksi baru pemilik.
- Diterima nyata untuk antrean fix aman (belum dikerjakan): H-02 run_script di proses server, H-03 BrowserContext bersama, M-01 publishLoop listener, M-02 bridge error/ICE, M-10 guard undefined, M-12 e2e guard /data, M-14 masking password snapshot, L-02 parse model, L-05 toolCanUseTab tanpa owner check.
- Sudah disinkronkan di pencatatan ini: design-document (DB in-process + browser/marketplace in-scope; approval headless), progress (header + redaksi email + uid 1001), architecture (aktual server-main + peta komponen). Kode runtime **tidak diubah**.
- Sisa opsional: README mobile-connect/uid, centang acceptance berbasis bukti, untrack tsbuildinfo (mutasi git â€” tunggu instruksi).

### 2026-12-07 - sesi (4)
- Bug user: install skill IIR selesai di file workspace, tetapi agent melaporkan library skill offline dan skill tidak muncul di daftar aktif.
- Akar: AgentService headless tidak menerima `localSkillTools`; router menolak semua local skill tools. Bukan masalah file `SKILL.md`.
- Fix: late-binding getter di `server-main.ts` + `localSkillTools` pada `HeadlessAdminServices`.
- Bukti lokal: `scripts/headless-skill-tools-e2e.ts` â†’ `CREATE_SKILL local-skill-...`, `LIST_LOCAL_SKILLS 1`, `INSTALLED ["issuer-intelligence"]`, `HEADLESS_SKILL_TOOLS_OK`; typecheck file terkait bersih; e2e kapabilitas lama tetap `SKILLS_MARKETPLACE_OK`.
- Sisa: rebuild NAS lalu minta agent menjalankan `create_skill` dari folder yang sudah ada (atau `list_local_skills` dulu) untuk mendaftarkan IIR.

### 2026-12-07 - sesi (3)
- Commit: (fix #2) storage.usage headless dikembalikan bentuk StorageUsage SAH.
- Tujuan user: "lakukan yang terbaik" â†’ fokus #2/#3.
- Diagnosa #2: `loadAgentStorage` (mobile 0.85) â†’ POST storage/usage â†’ `decodeStorageUsage` client.
  Stub headless mengembalikan `{totalBytes,fileCount,files,mailboxBytes,libraryBytes}` (bentuk salah) â†’
  decode throw â†’ "could not load files". Fix: echo scope/agentId/conversationId + array kosong + scannedAt.
- Diagnosa #3: pesan "server offline ATAU too old" = `!online(server) || !capability`. Kapabilitas
  agent-install-v1 TERBUKTI diiklankan (e2e, encoding V10 string-based/frozen â†’ sampai ke client 0.85).
  â†’ #3 kemungkinan server tampak OFFLINE (koneksi putus / F-008 / tak ada TURN), BUKAN kapabilitas.
- Terverifikasi lokal: `STORAGE_USAGE_OK true`, `SKILLS_MARKETPLACE_OK`, exit 0.
- Sisa: #3 butuh log server saat reproduksi (cek online/offline); cherry-pick stabilitas (C3 reconnect) paralel.

### 2026-12-07 - sesi (2)
- Commit: de56640 (HADAM_VERSION=0.85.0 eksperimen + design cherry-pick).
- Tujuan user: update server ke 0.85 **via cherry-pick opsi 2** (bukan merge penuh, agar tak ganggu Electron/headless), ref `.openbot-ref` sudah 0.85.0.
- Hasil tes #2/#3: **masih gagal** â€” Files "could not load files"; Marketplace "server offline / openbot too old". Version bump tak menyelesaikan â†’ gate bukan appVersion, tapi fitur 0.85 yang server belum punya.
- Keputusan: lanjut cherry-pick fix server 0.85 (C4 cleanup â†’ C1 loop guard â†’ C2 attachment â†’ C3 reconnect â†’ C6 agent limit), satu per satu + uji lokal.
- Sisa: #2/#3 butuh fitur 0.85 (source tersedia di ref); cherry-pick stabilitas jalan paralel.
- UPDATE (sesi 3): #2 Files FIXED (F-012, storage stub) + #3 FIXED (re-pair setelah 500 diskUse dibersihkan).
  Cherry-pick C1 loop guard SELESAI di-port (acp-client general detector + key repeatedStepStopped EN; typecheck acp-client bersih, e2e OK).
- Cherry-pick C2 SELESAI (slice draft keep/expiry 24h + sweep + draft hold; welcome/lane/generation hunks DITINGGALKAN sebagai fitur terpisah). e2e OK.
- Cherry-pick C6 SELESAI (wire admin.agentLimit headless via HostAgentLimitPreferenceStore; 1â€“500, default 100; e2e AGENT_LIMIT_OK + CAP host-agent-limit-v1 true).
- Cherry-pick C3 DILEWATI (keputusan user): fix reconnect 0.85 ada di client `packages/team-client`, bukan server;
  headless sudah tertangani lokal (F-008 ICE grace, F-009 connected-on-rpc+events, publishLoop reconnect). Port C3 = risiko tanpa manfaat terukur.

### 2026-12-07 - sesi
- Commit: 20a3ead (S1/S2/S3 skills+marketplace+files), + workflow wiring.
- Tujuan: aktifkan kapabilitas skills/files/marketplace/workflow headless (hilangkan "server too old").
- Yang dikerjakan: `headless-admin-services.ts` (skills+marketplace+templates+storage+libraryFolders), `headless-workflow-services.ts` (createWorkflows), wire ke TeamApiServer; e2e loopback `headless-skills-marketplace-e2e.ts`.
- Hasil terverifikasi: `LOCAL_LIBRARY 0`, `WORKFLOWS_LIST 0`, semua CAP true (skills-admin/github-skills/skill-library/agent-install/storage-user-files/library-folders/agent-thread-files/workflows-v1), `SKILLS_MARKETPLACE_OK`, exit 0.
- Sisa: workflow run nyata (L3) butuh provider turn; storage usage stub (kosong); media/channel/github stub.

### 2026-12-05 - sesi
- Commit: f492a6e (fix beruntun: b6a8836, 1c9c240, 1d38013, f492a6e)
- Tujuan: stabilkan runtime headless â€” 3 bug operasional + audit keamanan.
- Yang dikerjakan: seed custom provider jadi upsert (FreeH/Ernie); auto-approve permission; fix WebRTC putus-sambung (ICE grace) & connect_timeout_auth (connected saat rpc+events); audit bot-bug (0 critical/high).
- Hasil terverifikasi: `Custom provider updated: Omniroute (2 models)`, OpenCode 14 model setelah login, `Host is online on Signal`.
- Sisa / blocker: F-005 non-fatal; tak ada TURN relay (getIceServers kosong) â†’ jaringan NAT keras masih bisa putus; higiene audit BUG-001/008; rebrand nama/palette/logo.

### 2026-12-04 - sesi
- Commit: f67ed74
- Tujuan: replika OpenBot headless untuk Synology + pairing APK + custom LLM.
- Yang dikerjakan: reconâ†’docker; server headless online; APK connect; turn OpenCode; custom provider omniroute (FreeH/Ernie).
- Hasil terverifikasi: `INTEGRATED_HOST_OK`, `BRIDGE_LOOPBACK_OK`, `DB_OPEN_OK`, `TEAM_API_OK`, turn OpenCode completed, APK connect.
- Sisa / blocker: route admin/hiddenAgent 500 non-fatal; hardening ICE-restart/egress; rebrand nama/palette/logo.

## 6. Arsip

Batas file ini sekitar 150 baris. Bagian ini hanya diisi setelah arsip pertama dibuat.

- `references/history.md`: catatan sesi lama.
- `references/failures.md`: kegagalan `resolved` lama.

## 7. Pointer

- Urusan dokumen produksi (PRD, design, tech stack, implementation plan, memory-bank) â†’ skill **opencode-coding-sop**.
- Pengelolaan memori ini â†’ skill global **faham-project**.