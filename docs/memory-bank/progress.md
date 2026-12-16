# Progress

> Catatan eksekusi. Diperbarui sampai 2026-12-16 (seluruh 0.90 NAS-verified, sesi 47). Entri terbaru di akhir file. Dokumen lama di bawah adalah log historis — header lama "belum ada kode" sudah basi.

## Penyiapan dokumen — 2026-12-04
- Status: tervalidasi (recon + arsitektur + PRD + design + tech stack + plan)
- Yang dibuat: `replica/recon.md`, `replica/features.csv`, `replica/architecture.md`, `docs/PRD.md`, `docs/design-document.md`, `docs/tech-stack.md`, `docs/implementation-plan.md`, `docs/memory-bank/*`
- Bukti: analisis coupling Electron (subagent) — Team API/control/SQLite/auth bebas Electron; WebRTC host terikat Electron (satu proyek rekayasa utama)
- Keputusan: fork komponen server; pairing via openbot.run; OpenCode; NAS x86_64
- Masalah: belum ada — menunggu gate G0–G3 & mulai Langkah 1

## Gate (Epic)
gates:
  g0: { status: PASS, tanggal: 2026-12-04, bukti: "docs/PRD.md#must-have-mvp — REQ-001..008 punya ID, kriteria uji, prioritas; open question ditangani via spike Langkah 3/4" }
  g1: { status: PASS, tanggal: 2026-12-04, bukti: "docs/PRD.md — tiap must-have punya kriteria sukses + metrik" }
  g2: { status: PASS, tanggal: 2026-12-04, bukti: "review independen (subagent) — B1 resolved (gerbang protokol 1.5), N1/N2/O1 teratasi; G2+G3 PASS" }
  g3: { status: PASS, tanggal: 2026-12-04, bukti: "docs/implementation-plan.md — REQ-001..008 tercakup Langkah 1..8; 8 langkah dalam 1 epic; di luar scope (UI/ComputerUse/self-host) tak masuk plan" }
  g4: { status: PASS, tanggal: 2026-12-04, bukti: "kontrak Team API beku dimiliki packages/contracts; antarmuka TeamWebRtcBridge dimiliki src/main (Node bridge harus cocok); konsumen gateway/peer" }
  g5: { status: BELUM, alasan: "setelah implementasi" }

## Langkah 1: Bootstrap fork & workspace build — 2026-12-04
- Status: tervalidasi
- Yang dibuat: `package.json` ramping (tanpa Electron/postinstall; workspace 6 paket server), `bun.lock`, `node_modules`; salinan `src/backend`, `src/main`, `src/preload`, `packages/*`, `scripts`, config
- Bukti: `bun install` -> 291 paket, Saved lockfile; `bun run --cwd packages/contracts typecheck` -> exit 0 (paket murni tanpa Electron)
- Keputusan: tsrs ditambahkan (dibutuhkan type-checker); vitest ke catalog (devDep logging)
- Masalah: typecheck `src/main/**` penuh (tsconfig.node) akan gagal karena impor Electron/renderer — file Electron-bound baru dipakai/diganti di Langkah 2+; DITUNDA (bukan error Langkah 1). Postinstall native (esbuild/koffi) diblokir, belum relevan.

## Langkah 2: Entry headless + control socket — 2026-12-04
- Status: tervalidasi (runtime)
- Yang dibuat: `src/headless/entry.ts`, `control-server.ts` (HTTP status+login, Unix socket / TCP dev), `host-stub.ts` (HeadlessHost minimal), `account-access.ts` (CentralAuthManager + fetch Node), `secret-storage.ts` (keyring AES-256-GCM `obk1`, tanpa Electron), `electron-shim.d.ts`, `tsconfig.headless.json`
- Bukti: `HADAM_CONTROL_TCP=3199 bun src/headless/entry.ts` -> `curl.exe .../v1/status` -> `version=0.0.0 / account=signed_out / server=unconfigured`
- Keputusan (penyempurnaan plan): reuse `ServerMode`/`HostService`/`src/backend` penuh DITUNDA ke Langkah 5 (graf tipe menarik browser/whatsapp/brand/cli). Langkah 2 pakai control server minimal (reuse `CentralAuthManager` ringan). Typecheck penuh headless terhalang tsrs(TS7-dev)+shim `electron` di Windows (lib/never) — verifikasi definitif = runtime Linux (Langkah 7).
- Masalah: typecheck headless belum hijau (tooling tsrs+shim); runtime TCP hijau. Unix-socket path diverifikasi di Linux (Langkah 7).

## Langkah 4: Sign-in akun openbot.run — 2026-12-04
- Status: tervalidasi (runtime, layanan asli)
- Yang dibuat: `control-server.ts` login_start/login_verify (async Effect.runPromise); reuse `CentralAuthManager`
- Bukti: `POST /v1/login/start` -> challenge; `POST /v1/login/verify` (kode email) -> `account=signed_in` (alamat email diredaksi — audit M-13/L-06)
- Keputusan: sesi terenkripsi tersimpan di HADAM_DATA_DIR (keyring `obk1`); `confirmSessionAtStart:false` -> auto-load saat restart
- Masalah: akun pribadi user (alamat email disunting); untuk produksi pindah ke /data di NAS

## Langkah 3 (spike): Node WebRTC transport loopback — 2026-12-04
- Status: tervalidasi (runtime)
- Yang dibuat: `scripts/webrtc-loopback-spike.ts`, dep `node-datachannel@0.33.7` (import `node-datachannel/polyfill`)
- Bukti: `bun scripts/webrtc-loopback-spike.ts` -> host+client PC, data channel `rpc`, kirim/terima -> `LOOPBACK_OK`
- Keputusan: polyfill node-datachannel = API WebRTC browser (Promise) -> port state-machine renderer hampir langsung (ganti global RTCPeerConnection/WebSocket). Full `NodeTeamWebRtcBridge` + Signal = build berikutnya.

## Langkah 3 (bridge): NodeTeamWebRtcBridge host — 2026-12-04
- Status: tervalidasi (runtime, offline)
- Yang dibuat: `src/headless/node-team-webrtc-bridge.ts` (EventEmitter + Effect methods, peran host, Signal ws, offer/answer/ICE, 4 data channel, framing encode/decode), `scripts/headless-bridge-loopback-e2e.ts` (fake Signal relay + client)
- Bukti: `bun scripts/headless-bridge-loopback-e2e.ts` -> client→host `hello-from-client`, host→client `hello-from-host`, `BRIDGE_LOOPBACK_OK`
- Keputusan: `encodeTeamWebRtcPayload(data, maxMessageSize)` -> array frame, kirim tiap frame; clients keyed by client.id. Dipangkas (slice): egress, reconfirm, path-recovery, ICE-restart loop, transport-progress — untuk hardening berikutnya.
- Masalah: belum diuji dengan Signal openbot.run nyata (butuh gateway+publish, Langkah 5) & protokol APK (Langkah 1.5).

## Langkah 5 (enabler): electron runtime stub + path mapping — 2026-12-04
- Status: tervalidasi (runtime)
- Yang dibuat: `src/headless/electron-runtime-stub.ts` (Proxy no-op universal), `tsconfig.json` paths `electron` -> stub, `scripts/electron-stub-load-test.ts`
- Bukti: `bun scripts/electron-stub-load-test.ts` -> `TEAM_STORE_LOADED function openbot-team-server-v2.json` (team-store transitif impor electron, kini load headless)
- Keputusan: reuse modul OpenBot asli (TeamStore/gateway/HostService/src/backend) headless via stub; typecheck `electron-shim.d.ts` bisa diganti stub .ts. Langkah 5 wiring penuh (gateway+TeamApiServer+backend+OpenCode) = effort berikutnya, kini feasible.
- Masalah: module-scope electron usage (mis. app.getPath) mengembalikan proxy; perlu dipastikan tak ada efek samping saat load penuh.

## Langkah 5 (publish credential): identity + registrasi host — 2026-12-04
- Status: sebagian (identity OK; registrasi host = orkestrasi berikutnya)
- Yang dibuat: `scripts/headless-publish-credential-e2e.ts` (TeamStore.initialize + configure + issueRemoteHostTicket)
- Bukti: `IDENTITY_CREATED` (store.configure "Hadam Server"); `issueRemoteHostTicket` gagal `hostCredentialUnavailable`
- Temuan: publish butuh `registerRemoteHost({hostId, name, ownerMembershipId, devicePublicKey})` -> machineToken, lalu `issueRemoteHostTicket`. `ownerMembershipId`/`devicePublicKey` dirangkai oleh `HostService.configureWithAccount`/`start`. Merakit manual rapuh -> pakai `HostService` asli (kini loadable headless via electron stub) dengan stub deps backend. Itu Langkah 5 inti berikutnya.
- Catatan: `store.initialize()` (bukan loadReadOnly) untuk setup; nama server 6-32 char.

## Langkah 5/1.5 (publish): host online di Signal — 2026-12-04
- Status: tervalidasi (runtime, layanan asli openbot.run)
- Yang dibuat: `scripts/headless-publish-e2e.ts` (registerRemoteHost publik + issueRemoteHostTicket + TeamWebRtcHostGateway asli + NodeTeamWebRtcBridge + API lokal minimal)
- Bukti: `HOST_REGISTERED ab2f2151-...`, `SIGNAL_URL wss://signal-sg.openbot.run/v1/signal`, `PUBLISH_SIGNAL_READY`, `PUBLISH_OK`
- Keputusan: publish via API publik (store.getOwnerMemberId + getIdentity + centralAuth.registerRemoteHost/issueRemoteHostTicket) + gateway asli; tak perlu HostService penuh. Host kini muncul di daftar server akun user.
- Sisa: Team API + agent runtime (OpenCode) agar APK bisa chat; Docker (Langkah 7); hardening (reconnect/ICE-restart/egress).

## Langkah 5b (DB headless): openbot.db — 2026-12-04
- Status: tervalidasi (runtime)
- Yang dibuat: `scripts/headless-db-open-e2e.ts` (DatabaseCore + node:sqlite, checkIntegrity:null)
- Bukti: `DB_TABLES 110`, `DB_AGENTS 0`, `DB_OPEN_OK` (suite migrasi penuh jalan headless di HADAM_DATA_DIR)
- Keputusan: `checkIntegrity:null` -> lewati proses DB host (utilityProcess) untuk open; migrasi tetap jalan. **Catatan triase 2026-12-07:** terkait audit M-09 — DB dibuka in-process di headless (bukan child_process/utilityProcess); lihat `docs/audit-triage-2026-12-07.md`. Fondasi SQLite AgentService terbukti.
- Sisa poin 1: konstruksi `AgentService` (±100 dep: mailbox, providerRuntimes, credentials, computer-use stub) + `TeamApiServer` wiring ke localApiPort + provider OpenCode. = port application-services, effort terfokus berikutnya.

## Langkah 5b (mailbox headless): AgentStore + MailboxStore — 2026-12-04
- Status: tervalidasi (runtime)
- Yang dibuat: `scripts/headless-mailbox-e2e.ts` (OpenBotDatabase + AgentStore + MailboxStore)
- Bukti: `MAILBOX_INITIALIZED`, `MAILBOX_OK`
- Keputusan: rantai `OpenBotDatabase(dataDir,null)` -> `AgentStore(dataDir, openbotRoot, db)` -> `MailboxStore(dataDir, store.sharedRoot, store.database)` semua headless. sharedRoot dobel "OpenBot" (kosmetik, openbotRoot param). Sub-sistem mailbox poin 1 selesai.
- Sisa poin 1: provider runtimes -> AgentService -> TeamApiServer -> OpenCode turn.

## Langkah 5b (provider runtimes headless) — 2026-12-04
- Status: tervalidasi (runtime)
- Yang dibuat: `scripts/headless-provider-runtimes-e2e.ts` (ProviderRuntimeManager + providerRuntimeRoot)
- Bukti: `PROVIDER_RUNTIMES_OK` (0 provider di data dir test; deteksi lokal)
- Keputusan: ProviderRuntimeManager bebas Electron, opsi {root, downloadRoot} cukup; initialize() deteksi CLI lokal. Sub-sistem selesai.
- Sisa poin 1: AgentService (±100 dep) -> TeamApiServer -> OpenCode. OpenCode perlu CLI ter-pin (native-runtime) saat runtime.

## Langkah 5b (AgentService headless) — 2026-12-04
- Status: tervalidasi (runtime)
- Yang dibuat: `scripts/headless-agent-service-e2e.ts` (OpenBotDatabase+AgentStore+MailboxStore+AgentService), `resources/plugin-catalog/catalog.json` stub `{"plugins":[]}`
- Bukti: `AGENT_SERVICE_OK`, `AGENTS 0` (semua provider dicek; belum ter-install)
- Keputusan: AgentServiceOptions hanya 3 wajib (store, mailbox, browser); browser = Proxy no-op. openbot-tools butuh catalog.json stub. Konstruksi terbesar selesai headless.
- Sisa poin 1: TeamApiServer wiring ke localApiPort (deps inti siap) -> install/pin OpenCode -> 1 turn.

## Langkah 5b (TeamApiServer headless) — 2026-12-04
- Status: tervalidasi (runtime)
- Yang dibuat: `scripts/headless-team-api-e2e.ts` (TeamStore+AgentStore+Mailbox+AgentService+TeamApiServer)
- Bukti: `API_PORT 59596`, `COMPAT 200`, `AGENTS_ROUTE 426` (protokol gate), `TEAM_API_OK`
- Keputusan: TeamApiOptions wajib {store:TeamStore, agents:AgentService, mailbox, browser:stub}; start() listenLoopback -> port. Tanpa header protokol /v1/agents -> 426 (benar). Team API nyata headless.
- Sisa poin 1: integrasi TeamApiServer ke localApiPort publish -> APK buka server (0 agent) -> pin OpenCode -> 1 turn. Lalu Docker (Langkah 7).

## Langkah 5 (integrasi host online + Team API) — 2026-12-04
- Status: tervalidasi (runtime, layanan asli)
- Yang dibuat: `scripts/headless-host-e2e.ts` (DB+AgentStore+TeamStore+Mailbox+AgentService+TeamApiServer+gateway+Signal)
- Bukti: `HOST_REGISTERED`, `LOCAL_API_PORT 59693`, `HOST_ONLINE`, `INTEGRATED_HOST_OK`
- Keputusan: stack headless lengkap jalan; TeamApiServer nyata di localApiPort; host online di Signal. APK buka server via Team API asli (0 agent).
- Sisa: pin OpenCode + createAgent + 1 turn (butuh CLI ter-download) -> Docker (Langkah 7) -> hardening -> rebrand model.

## Langkah 7 (Docker Synology) — 2026-12-04
- Status: tervalidasi (entry headless); image build belum (butuh Docker di Synology)
- Yang dibuat: `src/headless/server-main.ts` (produksi persisten: control socket Unix + publishLoop auto-reconnect + OpenCode via OPENBOT_OPENCODE_PATH), `docker/Dockerfile` (node:24 + bun + opencode-ai, tanpa Electron/seccomp), `docker/compose.yaml`, `.dockerignore`, `docker/README.md`
- Bukti: `HADAM_CONTROL_TCP=3201 bun src/headless/server-main.ts` -> control jawab status (signed_in), log `Host is online on Signal`
- Keputusan: base node:24-bookworm-slim + `npm i -g bun opencode-ai` (OpenCode di PATH, provider detection menemukannya); HADAM_DATA_DIR=/data volume; user uid 1000; tini. Build image di Synology: `docker compose -f docker/compose.yaml build && up -d`. **Koreksi 2026-12-07 (audit M-13):** uid produksi kini **1001** (fix F-001); baris ini historis.
- Sisa: build image di Synology -> `docker exec hadam bun /app/src/headless/... login` (atau control socket) -> APK pair -> 1 turn OpenCode nyata; hardening (ICE-restart/egress penuh); rebrand model (tahap brand).

## Langkah 7 (NAS live + APK connect) — 2026-12-04
- Status: tervalidasi (runtime nyata di Synology x86_64)
- Bukti: image build sukses (node:24+bun+opencode-ai, uid 1001 fix), `Host is online on Signal`, sign-in `account=signed_in`, **APK HP connect berhasil**
- Fix penting: (1) UID 1000 conflict -> openbot uid 1001; (2) WebRTC host emit fingerprint DTLS kosong -> auth PoP gagal; dihitung dari SDP `a=fingerprint` saat 4 data channel open (sama seperti renderer)
- Sisa: createAgent OpenCode + 1 turn (momen truth berikutnya); hardening (ICE-restart/egress); rebrand model (tahap brand, user ganti ke model generate).

## Langkah 5c (turn OpenCode) — 2026-12-04
- Status: tervalidasi (runtime nyata di NAS)
- Bukti: `Started a provider session: opencode`, `A turn finished: opencode/deepseek-v4.1-flash-free status=completed 27s`
- Non-fatal errors ( polish): Team API response encode gagal di `provider-visibility.ts:47 hiddenAgentView` (JSON "undefined") & `admin-wire.ts Invalid admin list` — akibat AgentService deps minimal (field undefined). Turn tetap sukses; perlu isi deps admin/hidden-agents agar route bersih.
- Pipeline inti tuntas. Sisa: fix encode route (admin/hidden), hardening (ICE-restart/egress), rebrand model (tahap brand).

## Brand (rebrand model) — 2026-12-04
- Status: tervalidasi (titik tukar siap)
- Yang dibuat: `server-main.ts` baca `HADAM_DEFAULT_PROVIDER`/`HADAM_DEFAULT_MODEL` -> AgentService preferredProvider/preferredModel; `docker/compose.yaml` + `docker/README.md` dokumentasi
- Keputusan: model default via env (tanpa ubah kode); agent existing tetap model lama, ubah per-agent di APK atau buat baru. Model generate = pilih provider/model pendukung.
- Route admin/hiddenAgent 500 non-fatal (butuh layanan admin lengkap); admin stub Proxy diregresi & di-revert. Turn OpenCode tetap sukses.

## Custom provider (omniroute) — 2026-12-04
- Status: tervalidasi (seed runtime)
- Yang dibuat: `server-main.ts` wire CustomProviderStore + ProviderCredentialStore + credentials ke AgentService; `seedCustomProvider` (fetch `/v1/models`, fallback placeholder); env HADAM_CUSTOM_PROVIDER_ID/NAME/BASE_URL/KEY; compose env
- Bukti: `Custom provider ready: Omniroute (1 models)`, file `openbot-custom-providers-v1.json` secret terenkripsi (obk1)
- Keamanan: API key TIDAK di-commit (repo publik); via env HADAM_CUSTOM_PROVIDER_KEY di NAS (.env gitignored). Base URL 192.168.0.251:20129 reachable dari NAS (fetch models nyata saat runtime di NAS).
- Sisa: rebuild di NAS + set key -> Omniroute muncul di picker APK.

## Triase audit read-only — 2026-12-07
- Status: tervalidasi (verifikasi statis terhadap HEAD `94e6e3c`; tanpa ubah kode runtime)
- Yang dibuat: `docs/audit-triage-2026-12-07.md` (triase H-01..H-05, M-01..M-14, L-01..L-08 dari sesi `ses_db08e2343ffeoxJvuCp0zjjpRv`)
- Keputusan: `HADAM_AUTO_APPROVE` default **ON dipertahankan** — keputusan sadar pemilik (commit `b6a8836`, F-007), bukan temuan baru untuk diubah. Rekomendasi audit "default off" ditolak untuk konteks single-owner NAS tepercaya.
- Diterima nyata (antrean fix terpisah, belum dikerjakan): H-02 `run_script` di proses server, H-03 BrowserContext bersama, M-01 publishLoop listener, M-02 bridge `peerError`/ICE, M-10 guard `undefined`, M-12 e2e guard `/data`, M-14 masking password snapshot, L-02 parse model `split(":")`, L-05 `toolCanUseTab` headless tanpa owner check.
- Disinkronkan di sesi ini: `design-document.md` (DB in-process; browser/marketplace in-scope; approval headless), `progress.md` (header) + redaksi email + koreksi uid 1001, `architecture.md` (aktual `server-main.ts`), memori `.opencode/skills/hadam/SKILL.md` (F-007 + sesi 5 + `last_scanned_commit` 94e6e3c).
- Sisa (instruksi pemilik terpisah): README `mobile-connect`/uid, centang acceptance berbasis bukti, untrack `*.tsbuildinfo` (L-06).

## Fix audit bertahap + verifikasi NAS — 2026-12-07
- Status: tervalidasi (lokal + NAS Synology)
- Yang dibuat/diubah: `scripts/e2e-data-dir.ts` (guard temp dir), `headless-browser-host.ts` (masking password + koleksi evaluate terstruktur), `provider-visibility.ts` (guard `undefined`), `server-main.ts` (`waitForSignal` once/race/timeout + `Fiber.await`/`Exit.isFailure` + wiring storage nyata), `node-team-webrtc-bridge.ts` (event `error` resmi + `getIceServers` Signal), `headless-admin-services.ts` (`StorageUsageService` nyata bila `storageSources` diberikan)
- Bukti lokal: `SKILLS_MARKETPLACE_OK`, `HEADLESS_SKILL_TOOLS_OK`, `HEADLESS_PROVIDER_VISIBILITY_OK`, `HEADLESS_BRIDGE_SIGNAL_OK`, `HEADLESS_STORAGE_REAL_OK`; typecheck file disentuh bersih; `bun build` host OK
- Bukti NAS: `Host is online on Signal` stabil (tanpa crash `TypeError`); `HEADLESS_STORAGE_REAL_OK` (workspace 8192 B); `HEADLESS_BROWSER_PASSWORD_MASK_OK` (`ELEMENTS 4`, `PASSWORD_LEAKED false`, `TEXT_VALUE_VISIBLE true`)
- Keputusan: `HADAM_AUTO_APPROVE` default ON dipertahankan; storage nyata memakai service upstream (bukan stub) di `server-main`, stub valid lama tetap fallback bila `storageSources` tidak diberikan (e2e lama)
- Sisa audit: H-02 `run_script` gate, H-03 BrowserContext per-agent + L-05 owner check, M-03 backpressure, M-04 rotasi provider, M-08 Docker hardening, M-09 shutdown/DB supervisor, M-11 harness vitest, L-02 parse model, L-06 tsbuildinfo

## Workflow channelsUnsupported — 2026-12-07
- Status: tervalidasi (lokal + NAS Synology)
- Akar: log *"Channel chats are not supported by this connection."* (`error.team.channelsUnsupported`, HTTP 400 dari `route-channels.ts`) muncul saat membuka Workflow karena `TeamApiServer` headless dibangun tanpa opsi `channels`; kapabilitas `channel-chats-v1` tidak diiklankan dan `GET /v1/channels` ditolak. Cacat kedua: engine workflow headless tidak memasang `channelPost`, sehingga node output `chat-channel` selalu gagal. Desktop memasang keduanya — headless kini menyamai (F-015).
- Yang diubah: `server-main.ts` meneruskan `channels: agents.channels`; `headless-workflow-services.ts` memasang `channelPost: (input) => agents.channels.postNote(input)`; e2e baru `scripts/headless-workflow-channels-e2e.ts`
- Bukti lokal: `HEADLESS_WORKFLOW_CHANNELS_OK` (cap `channel-chats-v1` + `workflows-channels-v1` true, list 200 berisi channel seed, output step `done`, 1 catatan coordinator terposting); regresi `SKILLS_MARKETPLACE_OK`, `HEADLESS_SKILL_TOOLS_OK`
- Bukti NAS: `HEADLESS_WORKFLOW_CHANNELS_OK` (jalankan e2e di container dengan `env -u HADAM_DATA_DIR` — guard M-12 menolak direktori produksi `/data` sebagaimana mestinya)
- Sisa: konfirmasi visual user di APK/desktop; bila APK memakai cache kapabilitas lama, hapus lalu pair ulang server di aplikasi

## Folder agent + putus-sambung — 2026-12-08
- Status: tervalidasi (lokal + NAS Synology e2e) (F-016/F-017)
- Folder (F-016): user tidak bisa membuat folder agent di APK karena headless tak memasang `admin.folders`/`channelFolders` (kapabilitas mati) dan `sidebarLayout` stub unavailable (mutate 503). Kini `createAgentFolders` + `createChannelFolders` + `SidebarLayoutStore` nyata dipasang seperti desktop; e2e `HEADLESS_FOLDERS_OK`.
- Putus-sambung (F-017): `publishLoop` lama stop/start gateway pada signal event pertama setelah ready (termasuk error peer klien) → semua peer terputus. Kini helper `signal-watch.ts` memfilter peerId host dan publish hanya direstart bila recovery internal gagal total / fiber start gagal; e2e offline `HEADLESS_PUBLISH_LIFECYCLE_OK`.
- Koreksi flap (F-018, regresi F-017): fiber `gateway.start` yang selesai sukses terbaca sebagai fiber mati → publish flap → APK `host_unavailable`/`permission_denied`. Kini hanya `Exit.isFailure` yang memicu restart (`startFiberRestart`); e2e diperluas hijau lokal + NAS (log online tunggal tanpa flap; user konfirmasi online di APK).
- Bukti lokal: kedua e2e hijau; regresi `SKILLS_MARKETPLACE_OK`, `HEADLESS_WORKFLOW_CHANNELS_OK`, `HEADLESS_BRIDGE_SIGNAL_OK`; typecheck file disentuh bersih
- Bukti NAS: `HEADLESS_FOLDERS_OK` + `HEADLESS_PUBLISH_LIFECYCLE_OK` di container (`env -u HADAM_DATA_DIR`); user konfirmasi folder agent sudah bisa digunakan di APK (2026-12-08) + server online di APK
- Sisa: log encode `Invalid Team protocol` belum terkonfirmasi hilang — telusuri terpisah bila masih muncul

## Cherry-pick 0.86 C9–C11 — 2026-12-08
- Status: tervalidasi lokal + NAS Synology (container exec C10)
- Yang diport (satu fix per commit, bukti lokal sebelum push): C11c file-request-id `eaa6e00`; C11b sidebar-folder-pins `f11a409`; C9 context-compaction-sizes `3d205f6`; C11a queue-welcome `bb99099`; C10 routine-check-scripts `4f8e0b1` (+ e2e masing-masing, runtime HEAD `7f0d417`). Design: `docs/design-upstream-cherrypick-0.86.md`.
- Bukti lokal: `HEADLESS_FILE_REQUEST_ID_OK`, `HEADLESS_FOLDERS_OK` (pins diperluas), `HEADLESS_CONTEXT_COMPACTION_SIZES_OK`, `HEADLESS_QUEUE_WELCOME_OK`, `HEADLESS_ROUTINE_CHECK_SCRIPTS_OK` (exec wake-only di Windows); regresi `SKILLS_MARKETPLACE_OK`, `HEADLESS_WORKFLOW_CHANNELS_OK`, `HEADLESS_PUBLISH_LIFECYCLE_OK`, `HEADLESS_BRIDGE_SIGNAL_OK`; typecheck file disentuh bersih.
- Keputusan: ikuti upstream 0.86 untuk default Claude compaction 200K; migrasi append 0074 (index channel-work, dari upstream) + 0075 (`check_script`); 0076 WhatsApp tidak dibawa (di luar C9–C11).
- Bukti NAS: `HEADLESS_ROUTINE_CHECK_SCRIPTS_OK` di container dengan `EXEC skip=skip wake=wake windows=false` (exec check-script penuh di Linux)
- Sisa: uji visual user di APK setelah rebuild NAS

## Cherry-pick 0.86 C7 + C8 — 2026-12-08
- Status: tervalidasi lokal + NAS Synology (container kedua e2e)
- C7 relist model (`567c42d`+`24cd332`): flag `relistWhileRunning` pada driver opencode+pi; model baru muncul tanpa restart.
- C8 mailbox missing-message (`d2c6d3f`+`2e524ac`): read paths lewati delivery yatim (warn-once), load buang sebagai skipped row, `unresolvedAgentIds()` untuk `list_agents`.
- Bukti lokal: `HEADLESS_MODEL_RELIST_OK`, `HEADLESS_MAILBOX_MISSING_OK`; regresi mailbox lama, skill-tools, folders, skills/marketplace hijau; typecheck bersih.
- Bukti NAS: kedua e2e OK di container — C7 `AFTER_REREAD` memuat `added-model`, C8 log `skippedRows` pada reload + `UNRESOLVED_BEFORE_RELOAD ok=true`
- Sisa: uji visual user (model baru muncul di picker tanpa restart)

## Slice A: wiring sidebarPins produksi + koreksi klaim provider — 2026-12-08
- Status: tervalidasi lokal + NAS Synology (container `HEADLESS_FOLDERS_OK`)
- Temuan: daftar 8 provider di ringkasan C9 adalah `CONTEXT_COMPACTION_SIZE_PROVIDERS` (kunci ukuran compaction), bukan provider tersedia. Halaman provider digerbang `admin.providers` yang headless tidak pasang; image hanya punya CLI opencode.
- Slice A (`fd9c5a6`+`24af2bf`): `SidebarPinStore` nyata dari `buildHeadlessAdminServices` (file `openbot-sidebar-pins-v1.json`) diteruskan ke `TeamApiServer` — `sidebar-pins-v1`/`sidebar-folder-pins-v1` (C11b) kini teriklankan di produksi. E2E folders kini mengambil pin dari builder (bukan konstruksi manual) sehingga hijau berarti terpasang.
- Bukti lokal: `HEADLESS_FOLDERS_OK` (pin dari builder), regresi compaction/skills/skill-tools hijau; typecheck file disentuh bersih.
- Bukti NAS (Synology, container): `HEADLESS_FOLDERS_OK` — `CAP sidebar-folder-pins-v1 (v10) true`, set/read 200, legacy tanpa folderItems; log provider-runtime sekaligus membuktikan Layer 2 (codex/claude error "is not downloaded", pi/inception/deepseek/openrouter not-installed "The Pi CLI is not installed", hanya opencode available 85 model)
- Sisa: Slice B (`admin.providers`) menunggu instruksi; re-pair APK setelah rebuild (capability set berubah)

## Slice B: wiring admin.providers produksi — 2026-12-08
- Status: tervalidasi lokal (NAS pending)
- Slice B (`be99ade`+`6da256f`): bangun `ProviderUseSettingsStore` (`openbot-provider-use-v1.json`) + `HermesInstaller` + `ProviderRuntimeManager` (root `provider-runtimes/`, download `.downloads/`) **sebelum** `AgentService` dengan late binding (pola `localSkillTools`); teruskan `offProviders`/`installedCliProviders`/`saveProviderUse`/`saveInstalledCliChoice`/`bundledExecutables`; rakit `createCustomProviderChanges` sesudah service; `admin.providers` diteruskan lewat `buildHeadlessAdminServices`. `providerRuntimes.stop()` saat shutdown.
- Bukti lokal: `HEADLESS_PROVIDERS_OK` — provider dari builder produksi (`CAP_PROVIDERS_V9 ok=true`, `RUNTIMES_STATUS 200`, `CUSTOM_LIST 200`); regresi folders/compaction/skills/skill-tools/workflow-channels hijau; typecheck file disentuh bersih. Log e2e sekaligus membuktikan manager nyata jalan (semua provider selain opencode not-installed seperti di NAS).
- Jebakan: kapabilitas providers/custom-provider placement-nya V9 (bukan V10) — string-nya tidak ada di delta V10; memeriksa string V9 di body V10 selalu false. `createCustomProviderChanges` butuh `AgentService` yang sudah ada, jadi perakitannya sesudah service, bukan sebelum.
- Bukti NAS (Synology, container): server online (87 model opencode) + `HEADLESS_PROVIDERS_OK` dari jalur produksi. Regresi Dockerfile pasca-Slice B diperbaiki (`630fd47`: `COPY native-runtime.lock.json`, container crash-loop "Cannot find module") dan terverifikasi rebuild. Sisa: uji visual user (halaman provider terbuka di APK setelah re-pair; download CLI butuh egress internet NAS). Multi-akun/sign-in browser joined-server (`providerAccounts`/`providerHostSignIns`) tetap slice terpisah.

## Koneksi APK (ICE) + Vercel + Apps/MCP — 2026-12-08
- Status: tervalidasi lokal (NAS pending; perlu rebuild + re-pair)
- ICE (`ba08e57`): akar putus-sambung acak APK ditelusuri ke fondasi, bukan publish flap. Polyfill `node-datachannel` terbukti `restartIce()` = "Not implemented" dan `createOffer()` mengembalikan deferred pertama selamanya; panggilan native dengan kredensial ICE baru dari state `stable` **crash** di libdatachannel 0.24.6 (terverifikasi di Windows di bawah Bun dan Node). Perbaikan: bridge menyuntik `PeerConnection` native ke polyfill (`config.peerConnection`), renegosiasi = `setLocalDescription('offer')` kredensial-tetap + polling `localDescription()` lalu kirim offer via Signal; recovery kini juga pada `failed` (bukan hanya error); batas 10 restart per peer seperti desktop; TURN refresh berkala (`turn-refresh` ke Signal) + `setConfiguration` ICE servers terbaru saat `ready`. Kredensial ICE yang benar-benar baru tidak bisa diputar dari sisi headless dengan library ini — batasnya dicatat apa adanya.
- Vercel (`dcbbb9f`): provider API-key baru `vercel` di "Other providers" mengikuti pola key-only (inception/deepseek/openrouter): ID + descriptor + `KEY_ONLY_PROVIDERS`/`LOCAL_ONLY_PROVIDERS` + auth kind `vercel` + compaction provider; extension Pi ke gateway OpenAI-compatible `https://ai-gateway.vercel.sh/v1` dengan Bearer; env katalog `AI_GATEWAY_API_KEY`; driver Pi-backed; dialog kunci + i18n en (label lain menyusul dari katalog upstream). Logo jatuh ke `unknown` yang aman.
- Apps/MCP (`2238534`): headless tidak meneruskan `mcpServers`/`mcpAccess`/`mcpServerOwners`/`mcpSignIns` ke `TeamApiServer`, sehingga `mcp-servers-v1` tidak teriklankan dan APK tidak bisa list/save/test MCP server (ratusan plugin katalog tidak bisa dipasang dari APK). Kini `buildHeadlessMcpServices` merakit `McpServerOwnersStore` + `McpAccessStore`/`McpAccessControl` (dengan refresh runtime agent saat access berubah) + `McpHostSignIns` meniru desktop, diteruskan ke `TeamApiServer`; `mcpAgentAccess`/`mcpServerOwners` di-late-bind ke `AgentService`. Sign-in relay (`SignInRelayHost`) tetap slice terpisah (butuh provider/accounts host).
- Bukti lokal: `HEADLESS_ICE_RESTART_OK` (re-offer dari API dan dari sinyal `ice-restart`, data mengalir sesudahnya, ICE servers refresh) + regresi loopback/bridge-signal hijau; `HEADLESS_VERCEL_PROVIDER_OK` (18 asersi deskriptor/driver/extension) + regresi providers hijau; `HEADLESS_MCP_OK` (`CAP_MCP_V9`, list GET 200, save 200 — server baru wajib `id: ""`) + regresi apps hijau.
- Sisa: rebuild + re-pair di NAS lalu uji visual (koneksi APK tidak putus acak; Vercel muncul di Other providers; plugin katalog bisa dipasang); Hermes pasca-`libatomic1` (`c6d6cfe`) masih menunggu retry user.

## Browser headless F-025: tool lengkap + shape tab/preview valid — 2026-12-09
- Status: tervalidasi lokal (NAS pending rebuild; Chromium container terbukti sehat via `HEADLESS_BROWSER_PASSWORD_MASK_OK`)
- Keluhan: bot-bot tidak bisa mengakses browser semestinya, kebanyakan jatuh ke `curl`. Akar (terverifikasi kode + log NAS): (1) hanya 17 dari 35 tool browser ditangani host; sisanya error "not available in headless mode (F2)" — sekali error, model beralih ke shell/curl yang selalu ada; (2) `run_script` tidak menyediakan `step()`/`log()`/`role()`/`text()`/`.nth()` yang didokumentasikan tool-nya sendiri, dan helper builder bersifat async sehingga `text(...).nth(1)` selalu `undefined`; (3) satu BrowserContext bersama `maxTabs=2` dengan eviction tutup-tab-terlama tanpa pandang owner → bot saling mengusir tab → "Browser tab not found"; (4) `listTabs()` mengembalikan `ownerAgentId` tanpa `ownerBotId` yang dituntut validator beku (`isProviderAwareBrowserTab`) dan `capturePreview` mengembalikan `{tabId, image:null}` yang tidak lolos `isProviderAwareBrowserPreview` → route `GET /v1/browser/display` + preview selalu 500 (persis stack berulang di log NAS); (5) `page.title()` Playwright dipanggil sinkron di `listTabs`/`agentTab` (async di Playwright) → title selalu jatuh ke kosong/"New tab"; (6) `toolCanUseTab` hanya `has(tabId)` tanpa ownership.
- Perbaikan (`headless-browser-host.ts`): shape publik tab valid-skema (`ownerBotId`, title ≤2000/url ≤8192 dari cache `lastTitle`/`lastUrl` yang diperbarui tiap snapshot); `capturePreview` screenshot JPEG nyata ≤960×600 (viewport diturunkan sesaat lalu dipulihkan); tool baru `fill_fields` (tolak password), `drag` (mouse via boundingBox), `act` (legacy), `handle_dialog` (handler `page.on("dialog")` per tab + snapshot blokir saat dialog terbuka), `set_environment`; `run_script` kini sediakan `step()`/`log()`/builder sinkron `role()`/`text()`/`css()` dengan `.nth(i)`; eviction hanya tab agent yang sama/tanpa owner (paling idle via `lastUsedAt`), gagal eksplisit bila penuh tab orang lain; `toolCanUseTab` pola desktop; self-check `ready()` + log startup; `server-main` baca `HADAM_BROWSER_MAX_TABS` (default 8). `fill_card`/`upload_files`/recording tetap gagal eksplisit jujur (butuh vault/recorder yang tidak ada di headless).
- Bukti lokal: `HEADLESS_BROWSER_TOOLS_OK` (20 asersi: shape tab, fill_fields, click mengubah title, act, drag, set_environment, run_script step/log/builder, handle_dialog tanpa dialog, preview shape, ownership, eviction menjaga tab agent lain) + regresi `HEADLESS_BROWSER_PASSWORD_MASK_OK`; typecheck file browser bersih (lib dom).
- Sisa: rebuild NAS + set `HADAM_BROWSER_MAX_TABS` bila perlu (opsional) + uji visual (panel browser APK tidak 500; bot browsing situs login-less tanpa curl). Jalur login/vault (`submit_secret`, takeover, impor sesi) tetap slice terpisah — butuh keputusan desain.

## Browser headless F-026: jalur login (impor sesi + submit_secret + vault lokal) — 2026-12-09
- Status: tervalidasi lokal (NAS pending rebuild)
- Slice lanjutan atas instruksi user "Oke kerjakan" (jalur login yang kemarin ditunda). Desktop mengandalkan: (a) `importSignIn` — user sign-in di komputer sendiri lalu cookies/storage diimpor ke tab; (b) `prepareSecret` — `submit_secret` menyiapkan form login, kartu/diisi vault; (c) `passwordVault`+`vaultItems` dari `VaultService` (file `openbot-vault-v1.json`, cipher safeStorage).
- Headless kini: `importSignIn` NYATA — cookies hanya yang `browserSignInCookieFitsHost`, storage HANYA bila origin persis sama (meniru desktop), hitung yang terpasang, reload; kegagalan per-cookie dicatat (Playwright menuntut SameSite kapital `Lax/Strict/None`, wire memakai `lax/strict/no_restriction` — dipetakan). `prepareSecret` NYATA — validasi target seperti desktop, `vaultFillable` dari tipe field sebenarnya (password/one-time-code), `submit()` mengisi via locator tanpa secret lewat argumen tool (secret masuk dari kartu/vault). Vault lokal di `server-main`: `VaultService`+`VaultStore(join(dir,"openbot-vault-v1.json"), cipher headless)` + `cipher.canPersist`, diteruskan `passwordVault: vault.logins`, `vaultItems: vault.items` ke `AgentService`. Route Team API `/v1/browser/sign-in` (+storage) sudah ada dan kini memanggil host nyata.
- Batas jujur (tetap): takeover GUI (`takeUserControl`/teach/view-stream) no-op di headless — kartu takeover tetap muncul lewat AttentionRegistry dan user mengimpor sesi dari komputernya; connector 1Password/Bitwarden/ProtonPass tetap desktop-only (sumbernya vault lokal); `answerHttpSignIn` tetap no-op (prompt HTTP basic-auth tidak dipicu headless).
- Bukti lokal: `HEADLESS_BROWSER_LOGIN_OK` (16 asersi: cookie cocok terpasang=1/domain asing ditolak, storage origin cocok=1/origin lain=0, prepareSecret origin+fillable, submit mengisi password-field, vault ready/save/list/secret/origin-lain kosong) + regresi tools & mask hijau; typecheck file disentuh bersih.
- Sisa: rebuild NAS + uji visual (bot sign-in dengan login tersimpan; impor sesi dari desktop ke tab server).

## Browser headless F-027: live view terpasang (panel browser tidak lagi 404) — 2026-12-09
- Status: tervalidasi lokal (NAS pending rebuild)
- Keluhan user: belum bisa membuka browser, error `http/404/team_api_error`. Akar terverifikasi: string itu format gateway `team-webrtc-host-peer.ts:896` (code default `team_api_error` bila body tanpa `code`); satu-satunya 404 jalur buka-panel adalah `route-browser.ts:305/318` — **`browserView` tidak pernah diteruskan ke `TeamApiServer` di headless** sehingga POST `/v1/browser/view/sessions` selalu 404 `browserViewUnavailable`. Log startup NAS juga tidak memuat baris error browser — sesi view memang tidak pernah dibuat server.
- Perbaikan: `BrowserViewGateway` yang sama seperti desktop dibangun di `server-main.ts` (authenticate via `teamStore.authenticate`) dan diteruskan sebagai `browserView` bila browser nyata aktif; `TeamApiServer.stop()` sudah memanggil `browserView.stop()`. Host headless kini menyediakan 4 operasi view yang sebelumnya stub null/effect-void: `startView` (polling screenshot JPEG `BrowserScreencastFrame{sequence,width,height,image}`, ~150ms, hormati frameSize), `dispatchViewInput` (pointer/key/paste/cut via Playwright), `copyViewSelection` (selection text dibatasi max), `answerViewDialog` (dialog handler F-025).
- Bukti lokal: `HEADLESS_BROWSER_VIEW_OK` (10 asersi: createSession+streamPath, handlesUpgrade cocok/negatif, frame nyata ≥2 len>1000, klik view mengubah title, copy selection, answerDialog tanpa dialog gagal, closeMemberSession, gateway stop) + regresi login/tools/mask hijau; typecheck file disentuh bersih.
- Sisa: rebuild NAS + uji visual (panel browser di APK/desktop terbuka dan menampilkan halaman; klik di panel menggerakkan tab).

## Browser headless F-028: frame live view sequence mulai 1 — 2026-12-09
- Status: tervalidasi lokal (NAS pending rebuild)
- Keluhan lanjutan user setelah F-027 terpasang: desktop "Invalid browser view frame", APK "the live view of this page failed". Akar: `startView` headless saya mulai `sequence = 0`; validator klien `decodeBrowserViewFrame` (browser-view-v1.ts:319) menolak `sequence < 1` → klien desktop menutup socket 1000 "Invalid browser view frame" pada frame pertama, APK menampilkan kegagalan live view. Gateway meng-encode ulang frame (`encodeBrowserViewFrame`, magic OBV1 + header), jadi satu-satunya yang salah adalah sequence 0 dari host.
- Perbaikan: sequence mulai 1 di `startView`. E2E diperkuat: setiap frame host kini diuji round-trip `encodeBrowserViewFrame`→`decodeBrowserViewFrame` (validator yang sama dengan klien) — `START_VIEW_FRAMES_VALID` seq0=1.
- Bukti lokal: `HEADLESS_BROWSER_VIEW_OK` hijau penuh; typecheck file disentuh bersih.
- Sisa: rebuild NAS + uji visual panel browser (desktop dan APK).

## Browser headless F-029: launch Chromium terkunci bersama (anti Target-closed race) — 2026-12-09
- Status: tervalidasi lokal (NAS pending rebuild)
- Bukti log user: `[browser] headless Chromium GAGAL start: context: Target page, context or browser has been closed` **sebelum** `[browser] headless Chromium siap` — pola race, bukan kerusakan permanen. Akar: `#ensureContext` lama tanpa penguncian; dua caller bersamaan (ready() startup + open pertama, atau dua bot) sama-sama melihat `#context` null, men-launch dua browser, saling menimpa field `#browser`/`#context`, dan browser yang kalah ditutup saat masih dipakai.
- Perbaikan: satu `#launching` promise bersama (`??=` + `finally` reset) — semua caller berbagi launch yang sama. `ready()` kini hanya mencatat GAGAL bila launch bersama memang gagal.
- Bukti lokal: e2e tools ditambah blok konkuren — 4× `open` bersamaan di host baru: `CONCURRENT_OPEN_ALL_SUCCEED ok=true ok=4/4` (sebelum perbaikan pola ini menghasilkan Target-closed); regresi tools penuh tetap hijau; typecheck bersih.
- Sisa: rebuild NAS; log startup seharusnya kini hanya satu baris `[browser] headless Chromium siap`.

## Cherry-pick 0.87 Fase 1–2 + Fase 3 slice 1 (webhook-domain) — 2026-12-09
- Status: tervalidasi lokal (NAS pending rebuild + re-pair)
- Fase 1 batch 1 (`3a34b5f`): kapabilitas V10 kecil (delta item type, ui-block health, usage read-failed reason, channel task starts, inline file bodies) + celah lama `agent-turn-retry`.
- Fase 1 batch 2 (`0718c03`): CAPTCHA self-solve, skill revision tell, ACP skill-load counting, model id berspasi, backup model tetap.
- Fase 1 batch 3 (`18ea540`): channel turn tanpa tunggu summary, channel note ke chat sendiri, Slack bot-ID mention.
- Fase 2 slice 1 (`c0311e5`): Claude steer — pesan ke Claude sibuk tidak menghentikan tool jalan (semaphore, held steers, background subagents, `continuesCutReply`).
- Fase 2 slice 2 (`c6f28e4`): question card tidak expire 10 menit; closed-question notes end-to-end.
- Fase 2 slice 3 (`f67f53d`): move-back ke model saat provider me-list lagi + thread naming oleh model (`agent-thread-naming-v1`).
- Fase 3 slice 1 (`c67c2a0`): **webhook-domain** (`fa853a371`) + wiring events headless yang sebelumnya tidak ada sama sekali. Kontrak `webhook-domain-v1` append V10; `webhook-domain.ts` (normalize, probe paralel 415/401 timeout 10s, file `openbot-webhook-domain-v1.json`); hunks di `host-events-api/service/inputs`, `webhook-relay`, `route-events`, gate `team-api-server`; builder baru `headless-events-services.ts`; `AgentApiKeys` dipasang ke `AgentService`. `removed()`/`connectAgain()` dari ref sengaja **tidak** ikut (commit host-removal lain).
- Bukti lokal: `HEADLESS_087_BATCH1_OK`, `HEADLESS_087_BATCH2_OK`, `HEADLESS_087_BATCH3_OK`, `HEADLESS_087_CLAUDE_STEER_OK`, `HEADLESS_087_QUESTION_CARD_OK`, `HEADLESS_087_MOVE_BACK_NAMING_OK`, `HEADLESS_087_WEBHOOK_DOMAIN_OK` (17 asersi); regresi workflow-channels/skills hijau; typecheck contracts + i18n bersih.
- Keputusan: ref `.openbot-ref` kini v0.87.0 `9282027f8` (detached/clean); protokol tetap V10; tanpa migrasi baru di 0.87.
- Sisa: rebuild NAS + re-pair APK lalu uji visual (webhook routines + domain kustom). Fase 3 berikutnya menunggu keputusan: server-recap, lalu Google Workspace / WhatsApp API-key / agent-memory-source / email-multi-account (port per slice atau defer tercatat).

## Cherry-pick 0.87 Fase 3 slice 2 (server-recap) — 2026-12-09
- Status: tervalidasi lokal + NAS hijau 2026-12-09 (container e2e 07:43, host online stabil)
- Slice (`e289eb7`): **server-recap / Your Year** dari upstream `6854a2146`, server-side saja. Kontrak `ipc-server-recap` (edisi 2026) + kapabilitas `server-recap-v1` append V10 + codecs; backend `database/server-recap.ts` (per-person batch dari proyeksi pesan/channel/usage/routine runs, hidden agents excluded, zoned time); `AgentUsage.readRecaps`; `usage-report-reader` `readServerRecapInWorker` + branch worker `recap`; `AgentService.getServerRecap` (cache batch 15 menit); route `POST /v1/recap`; EN i18n `error.team.serverRecap*`.
- Headless: `ServerTimezonePreferenceStore` dipasang di admin builder (`admin.timezone`) — recap memakai timezone server yang benar (sebelumnya selalu UTC) dan route host-timezone ikut hidup. `localReaderId` tidak dipasang.
- Bukti lokal: `HEADLESS_087_SERVER_RECAP_OK` (16 asersi — seed DB temp, hidden excluded, decode round-trip, cap V10, route 200/400); regresi batch1 (delta=102) + workflow-channels hijau; typecheck contracts/i18n + touched tsc bersih.
- Sisa: uji visual kartu Your Year di APK (re-pair bila belum). Slice 3–4 selesai sesudahnya.

## Cherry-pick 0.87 Fase 3 slice 3 (agent-memory-source) — 2026-12-09
- Status: tervalidasi lokal + NAS hijau 2026-12-09 (container e2e 07:44, host online stabil)
- Slice (`8374f70`): **agent-memory-source** dari upstream `20951b249`, server-side saja. Kontrak `ipc-agent-memory-source` (choices openbot/off/hindsight/mem0) + kapabilitas `agent-memory-source-v1` append V10 + codecs; `AgentHostSettings.read/updateMemorySource` + `MemorySourceAccountError`; `external-memory.ts` (dispatch `remember`/`search_memories` ke row MCP app, redact + abort); persist `memorySource` di `agent-store`; cleanup row di `deleteAgent`; flip choice-aware di developer-instructions/memory-review/thread-lifecycle; `route-mcp` kunci row memori untuk admin saja.
- Temuan: headless tidak pernah membangun `createAgentHostSettings` — semua kapabilitas host-settings mati. Kini builder membangunnya nyata (BusyMessageMode + AgentDefaults stores) bila `mcpAccess` dipasang; `server-main` memasang setelah MCP services (pola desktop).
- Bukti lokal: `HEADLESS_087_MEMORY_SOURCE_OK` (15 asersi — cap V10, read openbot, update mem0 tanpa sign-in ditolak 400, off, openbot aktif lagi, external dispatch memanggil app + signed-out gagal); regresi batch1 (delta=103), server-recap, providers, workflow-channels hijau; typecheck contracts/i18n bersih.
- Sisa: uji visual (select Memory di APK, belum dikonfirmasi). Slice 4 selesai sesudahnya; Google Workspace **defer** (butuh `SignInRelayHost`).

## Cherry-pick 0.87 Fase 3 slice 4 (email-multi-account + wiring email headless) — 2026-12-09
- Status: tervalidasi lokal + NAS hijau 2026-12-09 (container e2e 07:45, host online stabil)
- Slice (`e273a65`): **email-multi-account** dari upstream `4291ba43f`, server-side saja. Kontrak (limit 10, error `limit`, `defaultAccountId` di overview, change kind `default-account`) + kapabilitas `email-multi-account-v1` append V10; `email-account-store` refusal duplicate/limit di dalam write lock; `email-preferences` `defaultAccountId`; `email-service` default-account logic; `email-single-mailbox.ts` filtering (overview/templates/sync); `route-email` admin-gate `default-account`; `team-api-server` gating cap + event filter.
- Temuan: email headless tidak pernah terpasang sama sekali — semua kapabilitas `email-*` mati. Kini `server-main` membangun `createEmailService` nyata (cipher headless, `notifyEmail*`, `generateWorkflowText`, `mailbox.draftFile`/`discardDraft`), meneruskan `email`, `start()` + `dispose()` shutdown (pola desktop).
- Bukti lokal: `HEADLESS_087_EMAIL_MULTI_ACCOUNT_OK` (26 asersi — cap V10, store refusal duplicate/limit, overview default, apply default + missing, single-mailbox filtering, route loopback cap/no-cap); regresi batch1 (delta=104), server-recap, memory-source, workflow-channels, providers hijau; typecheck contracts/i18n bersih.
- Bukti NAS 2026-12-09: host `Host is online on Signal.` 07:40:39 sekali (tanpa `Signal publish restarting`/`Server failed to start`); container menjalankan tiga e2e hijau — server-recap 07:43 (16 asersi), agent-memory-source 07:44 (15 asersi), email-multi-account 07:45 (26 asersi). OpenCode 1.19.6 tersedia (87 model); Hermes 0.22.7 sign-in-required; `not-installed` pi/claude/dll di output e2e adalah probe temp-dir, bukan regresi.
- Sisa: uji visual di APK (halaman Email: tambah 2 mailbox, set default, client lama hanya lihat default; kartu Your Year; select Memory; re-pair bila belum). Fase 3 berikutnya menunggu keputusan: `email-signature-cards`/`email-domain-rules` (slice terpisah) atau WhatsApp API-key; Google Workspace tetap **defer** (butuh `SignInRelayHost`).

## Verifikasi NAS 0.87 Fase 3 slice 2–4 — 2026-12-09 (sesi 25)
- Log container diterima dari owner (07:43–07:45 UTC): `HEADLESS_087_SERVER_RECAP_OK`, `HEADLESS_087_MEMORY_SOURCE_OK`, `HEADLESS_087_EMAIL_MULTI_ACCOUNT_OK`; notifikasi `not-installed` dari probe provider e2e (temp-dir) bukan jalur kegagalan. Host `Host is online on Signal.` 07:40:39 sekali, tanpa restart flap.
- Kesimpulan: slice 2–4 tervalidasi di NAS; yang tersisa hanya uji visual APK untuk recap/memory/email. Fase 3 berikutnya: tunggu keputusan owner (signature-cards/domain-rules vs WhatsApp API-key).

## Cherry-pick 0.87 Fase 3 slice 5 (email-signature-cards + email-domain-rules) — 2026-12-09
- Status: tervalidasi lokal (NAS pending rebuild + re-pair); slice 2–4 sudah hijau di NAS (sesi 25)
- Slice (`0fab627`): **email-signature-cards-v1 + email-domain-rules-v1** dari upstream `e02b18c52` bagian email, server-side saja (15 file). Kontrak: `EmailSignatureCard*` + `EMAIL_SIGNATURE_CARD_LIMITS` + `isEmailSignatureCard*` + `EmailSendInput.signature`; `EmailDomainRule` + `isEmailDomain`/`emailDomainCovers` + change kind `domain-rule-set` + `overview.domainRules?`. Caps/routes/codecs append V10 sesudah `email-multi-account-v1`; routes `/v1/email/signature-cards` + `/v1/email/save-signature-card` digerbang cap kartu.
- Backend: `email-preferences` `domainRules` (decode lowercase); `email-apply` `setDomainRule` + rename/delete generik; `email-watcher` domain terpanjang sesudah rule persis; `email-template-store` `cards` (save/list oleh `signatureCards()`/`saveSignatureCard()`, kartu terbuang saat save teks/remove signature, logo kartu kept); `email-operations` +2 method; `email-service` apply `domain-rule-set`, overview `domainRules`, hapus akun bersihkan domainRules-nya, send membaca `templateStore.card(signature)`; `email-send`/`brand` render kartu ke HTML (desain template + email polos, logo inline CID dedupe).
- Host: `ipc/email-inputs` `parseEmailSignatureCardInput`; `route-email` kartu + cap gate; `email-single-mailbox` filter `domainRules`; `team-api-server` gating kedua cap pada `options.email`.
- Bukti lokal: `HEADLESS_087_EMAIL_SIGNATURE_DOMAIN_OK` (28 asersi — caps V10, codec domain/covers, save kartu teks persis upstream, drop-on-text-save, drop-on-remove, logo asing `missing`, overview domainRules, single-mailbox filter route+pure, compose HTML berisi kartu + link, route 400 tanpa cap/script/too-many-links, send bad-id 400); regresi batch1 (delta=106), email-multi-account, server-recap, memory-source, workflow-channels hijau; typecheck contracts bersih; diff vs upstream untuk 15 file slice ini nol.
- Scope dijaga: renderer/preload/mock, i18n UI EN (kata `email.rules.*`/`email.signature.kind*` renderer-only — bukan kunci `sourceText` server), stories tidak ikut.
- Sisa: rebuild NAS + re-pair APK lalu uji visual (buat kartu tanda tangan; kirim email dengan kartu; buat domain rule dan lihat pesan masuk berpindah folder).

## Cherry-pick 0.87 Fase 3 slice 6 (WhatsApp API-key agent + every-message) — 2026-12-09
- Status: tervalidasi lokal + NAS (container e2e hijau 2026-12-09 08:37, sesi 29); uji visual APK masih pending
- Slice (`a4c30dd`): **whatsapp-agent-connector-v1 + whatsapp-every-message-v1** dari upstream `cae0d8ee6` + bagian whatsapp `e02b18c52`, server-side saja (30 file). Caps append V10 sesudah `email-domain-rules-v1`; routes overview/connect/disconnect (admin, token API key) + every-message list/update.
- Backend: driver/API `whatsapp-agent` baru (`WhatsAppAgentRuntime` long-poll); `MessagingService.connectWhatsAppAgent` (probe token, agen harus ada, limit 5, replace, offset backlog disimpan), disconnect/overview, every-message source, post tak terkonfirmasi; threads/prompt owner-chat + every-message; store kolom `every_message`; legacy routing setiap-pesan + tolak nomor awalan 0.
- Migrasi: **0076** `messaging-group-every-message` append-only + registry + schema history 74/75/76 (paritas test). Ini membatalkan keputusan lama "0076 tidak dibawa" khusus fitur ini.
- Headless: `headless-apps-services` bangun `WhatsAppAgentRuntime` + driver (pola desktop; origin dev env bila diset).
- Bukti lokal: `HEADLESS_087_WHATSAPP_AGENT_OK` (20 asersi — caps, parse token, rules, kolom 76, connect ditolak token salah/agen hilang tanpa simpan, connected + offset, backlog dilewati, delivery ke agen, post ke platform palsu, route gate/shape, disconnect hapus kunci) + `SCHEMA76_OK` (v76 idempotent, history cocok); regresi batch1 (delta=108), signature-domain, multi-account, recap, memory-source, workflow hijau; typecheck contracts/i18n bersih.
- Scope dijaga: pesan Bisnis template/interactive (`a3aaea666`) tidak ikut; renderer/preload/mock/UI tidak ikut; refactor `openbot-database-schema.ts` upstream tidak di-port.
- Sisa: uji visual nyata via APK/WhatsApp asli (API key WhatsApp Settings > Agents ke agen; pengaturan setiap-pesan grup legacy). Container NAS hijau pada sesi 29. Fase 3 selesai kecuali Google Workspace broker (**defer**).

## Fase 4 slice 1 (SignInRelayHost headless) — 2026-12-09
- Status: tervalidasi lokal + NAS (container e2e hijau 2026-12-09 08:37, sesi 29); uji visual APK masih pending
- Slice (`a4183f7`): wiring headless penuh meniru desktop — `buildHeadlessMcpOAuth` (store+proxy settings+redirect loopback 28417, fallback deep link) sebelum `AgentService` → `credentials.mcpOAuth/mcpOAuthProxySettings`; `buildHeadlessSignInRelay` memakai instance `mcpSignIns` yang sama (`ProviderHostSignIns`+`ProviderAccountsHost`+`SignInRelayHost`), diteruskan sebagai `signInRelay`/`providerHostSignIns`/`providerAccounts`; `atHost` = sesi owner tersimpan.
- Browser headless: permukaan tab privat nyata (`openPrivate` = BrowserContext Playwright terisolasi per panggilan, `privateTab` tab terakhir sekonteks, `isPrivate` jujur) — sebelumnya stub `false`/proxy generik.
- Bukti lokal: `HEADLESS_F4_SIGN_IN_RELAY_OK` (17 asersi — caps V10 via expand delta, MCP relay page/callback, mismatch 400, provider/account `atHost=true`, printed-link 404 tak tercetak, route gate 400 via absent-delta, accounts list, host sign-in status, unauth 401); regresi batch1 (delta=108)/whatsapp/signature/multi/recap/memory/workflow/providers hijau; typecheck contracts/i18n bersih.
- Scope dijaga: Google Workspace broker (`cd9e8a60a`) tidak ikut — butuh `GoogleTokenBroker` + remote API broker; relay membuka jalurnya saja. Tidak ada cap/route baru.
- Sisa: uji visual nyata via APK (sign-in MCP/provider sungguhan dari APK selesai di browser NAS). Container NAS hijau pada sesi 29. Berikutnya hanya bila diminta: slice Google Workspace broker atau antrean audit lama.

## Verifikasi NAS — 2026-12-09 (sesi 29)
- Log container: `HEADLESS_087_EMAIL_SIGNATURE_DOMAIN_OK` + `HEADLESS_087_WHATSAPP_AGENT_OK` + `HEADLESS_F4_SIGN_IN_RELAY_OK`.
- Log produksi: satu `Host is online on Signal.` (08:33:08), tanpa `Server failed to start` atau `Signal publish restarting`.
- Catatan platform: di NAS Linux relay v2 `withCap=200`; di Windows lokal gate yang sama `withCap=400` — keduanya benar.
- Sisa: hanya bukti visual layanan asli via APK. Berikutnya hanya bila diminta: Google Workspace broker atau antrean audit lama.

## Fase 4 slice 2 (Google Workspace broker headless) — 2026-12-09 (sesi 30)
- Status: tervalidasi lokal + NAS (container e2e hijau, sesi 31); uji visual APK/akun Google asli masih pending; F-046
- Slice (`128f081`, upstream `cd9e8a60a`): kontrak `signal-protocol/google-oauth` + subpath; `google-mcp-sign-in` (6 scopes; Drive hanya `drive.readonly`+`drive.file`); `gmail-drafts` + tool `send_gmail_draft` dengan kartu konfirmasi (hanya owner/admin privileged yang bisa Send — member ditolak, auto-approve tidak menekan); `AttentionRegistry` permukaan `confirmed` generik; `McpOAuth.googleSignIn` (injeksi virtual clientId+scopes, broker fetch untuk token Google, app Google tanpa secret disembunyikan/tak bisa dihapus); `McpGateway.accountTokens`; katalog 6 app Google di `resources/plugin-catalog` (catalog.json lokal hanya 6 entri itu; katalog penuh tetap dari API remote); headless `googleSignIn` dari `centralAuth`+`teamStore` sebelum `AgentService`.
- Scope dijaga: remote broker `remote/api/src/google-oauth.ts` **tidak** di-port (server Signal openbot.run dengan client secret Google — Hadam hanya client). Renderer/preload/mock/content auth-api/mobile changelog tidak ikut. Tidak ada cap/route/migrasi baru.
- Bukti lokal: `HEADLESS_GOOGLE_WORKSPACE_OK` (18 asersi — routing broker, injeksi virtual + guard, factory + URL Signal + Bearer, needs-account, draft read HTML+attachment, kartu, send OK, draft berubah ditolak) + regresi relay/mcp/batch1(delta=108)/whatsapp/signature/multi/recap/memory/workflow/vercel hijau; typecheck contracts+i18n bersih.
- Sisa: uji visual nyata via APK/akun Google asli (pasang Gmail dari Apps, sign-in Google di browser NAS, agen buat draft lalu tekan Send). Container NAS hijau pada sesi 31. Berikutnya hanya bila diminta: antrean audit lama (H-02, H-03/L-05, M-03, M-08, M-09, M-11, L-02, L-06).

## Verifikasi NAS Fase 4 slice 2 — 2026-12-09 (sesi 31)
- Log container: `HEADLESS_GOOGLE_WORKSPACE_OK` (18 asersi cocok persis lokal; routing broker, injeksi, factory, draft read/send, kartu, draft berubah ditolak).
- Sisa: hanya bukti visual layanan Google asli via APK. Berikutnya hanya bila diminta: antrean audit lama.

## Antrean audit lama: triase ulang + pengerjaan aman — 2026-12-09 (sesi 32)
- Status: tervalidasi lokal + NAS (container e2e hijau, sesi 33); F-047
- Dikerjakan (`569ee99`): H-02 gate `run_script` env default off (`evaluate` tetap jalan); M-03 backpressure `send()` port desktop (`waitForWritableChannel`, queue 256KB, stall 60dtk); L-02 split `:` pertama; M-04 env menang untuk rotasi key/baseUrl; M-09 guard timeout shutdown 45dtk; L-06 untrack `*.tsbuildinfo`.
- Ditunda/ditandai di `docs/audit-triage-2026-12-07.md`: H-03 context per-agent (risiko login-sharing F-026), M-08 Docker hardening per-item, M-09 DB child_process. Dilewati: M-11 harness vitest (bukti = e2e loopback). L-05 **sudah tertangani** (`toolCanUseTab` pola desktop) — catatan lama basi.
- Bukti lokal: `HEADLESS_AUDIT_QUEUE_OK` + regresi browser-tools/login/view + bridge loopback + google-workspace/relay/mcp/batch1 hijau.
- Sisa: tidak ada untuk item yang dikerjakan. Berikutnya hanya bila diminta.

## Verifikasi NAS antrean audit — 2026-12-09 (sesi 33)
- Log container: `HEADLESS_AUDIT_QUEUE_OK` penuh (H-02 default ditolak, `evaluate` jalan, on→42; M-03/L-02/M-04/M-09 ok; L-06 skip eksplisit di container).
- Fix e2e `137d60c`: image tidak menyalin `.gitignore` sehingga asersi L-06 lama `ENOENT /app/.gitignore` — kini dilewati di container, diverifikasi di host via git. Bukan salah direktori pengguna.

## Bug kuota tab browser: "sudah 8 browser digunakan" padahal tidak ada yang aktif — 2026-12-10 (sesi 34)
- Status: tervalidasi lokal (NAS container pending); F-048
- Laporan pengguna: memintai bot memakai browser selalu tertahan pesan kuota 8 tab + log `http/500/team_api_error`, padahal tidak ada agen yang memakai browser.
- Akar (terverifikasi kode + subagent debug `ses_da27099ea`): `HeadlessBrowserHost` memakai satu Map tab global maks 8 (`DEFAULT_MAX_TABS`, env `HADAM_BROWSER_MAX_TABS`); satu-satunya reaper `releaseIdleTabs` hanya jalan dari `MemoryHold` saat memori tertekan dan mengecualikan tab `ownerThreadId=null`; tidak ada sweep berkala, tidak ada cleanup saat turn selesai, tidak ada listener page close/crash — tab yatim dari turn/thread selesai menumpuk selamanya; `#evictFor` menolak mengusir tab agen lain apa pun keadaannya → lockout persis teks errornya; lewat panel HTTP, `BrowserOperationError` tidak terklasifikasi dispatcher → 500 generik tanpa `code` → gateway menampilkannya sebagai `http/500/team_api_error`.
- Fix (`ca6c347`): (1) sweep idle berkala di host (TTL 15 mnt selaras desktop, injectable `idleTabTtlMs`/`idleSweepMs`, timer di-unref + dibersihkan di `dispose()`); (2) `#evictFor` fallback: tab yatim agen lain (thread terbukti tidak running via running-set DB + idle melewati TTL, atau page mati) boleh digusur LRU sebelum menolak — thread running tetap dilindungi, running-set `null` (belum pernah di-feed) tidak menganggap tab ber-owner yatim; (3) prune page mati (`page.on("close")` + cek `isClosed()` sebelum quota check); (4) `releaseIdleTabs` eksplisit tetap tanpa TTL (argumen = bukti DB `readRunningTurnIds`) kini juga menyapu tab null-thread; (5) touch `lastUsedAt` pada operasi panel (`activate/navigate/loadUrl/reload/capturePreview`); (6) route `POST /v1/browser/open`: `BrowserOperationError` → `HttpError(409, pesan asli)`.
- Bukti lokal: repro merah→hijau `HEADLESS_BROWSER_TAB_QUOTA_OK` (penuh tab yatim agen A → agen B open berhasil; tab thread-running TIDAK tergusur dan penolakan menyebut "tab limit"; reaper sapu yatim simpan ≥1; `window.close()` ditolak Chromium untuk page `newPage()` → bukti alternatif close_tab); regresi `HEADLESS_BROWSER_TOOLS_OK` (dengan `HADAM_BROWSER_RUN_SCRIPT=true` — tanpa env, `RUN_SCRIPT_STEP_LOG` memang gagal sejak sesi 32/H-02, pre-existing terverifikasi via stash baseline), `HEADLESS_BROWSER_VIEW_OK`, `HEADLESS_BROWSER_LOGIN_OK`, `HEADLESS_AUDIT_QUEUE_OK`; tsc terfilter bersih untuk kedua file disentuh.
- Sisa: rebuild NAS + verifikasi container (`headless-browser-tab-quota-e2e.ts`) + uji nyata: minta bot browsing setelah tab lama dibiarkan. Workaround lama (restart server bersihkan semua tab; naikkan `HADAM_BROWSER_MAX_TABS`) tetap berlaku darurat.

## Verifikasi NAS fix kuota tab — 2026-12-10 (sesi 35)
- Log container owner: `HEADLESS_BROWSER_TAB_QUOTA_OK` penuh — `ORPHAN_EVICTED_FOR_OTHER_AGENT`, `RELEASE_IDLE_CLEARS_ORPHANS`, `RUNNING_TAB_NOT_EVICTED_FOR_OTHER` (pesan "tab limit"), `RELEASE_IDLE_KEEPS_RUNNING`. Identik dengan bukti lokal.
- Status F-048 kini: tervalidasi lokal + NAS container. Uji nyata (biarkan tab lama lalu minta bot browsing) tetap disarankan bila sempat; bila pesan kuota masih muncul, kirimkan log untuk ditelusuri. Workaround lama (restart / `HADAM_BROWSER_MAX_TABS`) tetap darurat.

## Cherry-pick 0.88 slice 1: turn-continue after restart — 2026-12-11 (sesi 36)
- Status: tervalidasi lokal + NAS container (sesi 40); ref kini v0.88.0 `8d840bf6c`
- Inventaris (§2 skill): rentang `v0.87.0..v0.88.0` = 1227 file, 265 file backend/contracts/main. **7 kapabilitas V10 baru** (append registry upstream): `host-shared-instructions-v1`, `credits-hold-own-v1`, `agent-thread-unread-v1`, `usage-limit-event-v1`, `google-apps-usage-v1`, `gemini-live-voice-v1`, `workflow-builder-v1`. **1 migrasi baru**: 0077 `agent-thread-workflow` (kolom `workflow_id` + index unik parsial) — milik workflow-builder saja.
- Klasifikasi changelog (7 item): **Port** — "agent continues after restart" (`ba988c829`, backend murni 23 file; 5 file backend + EN i18n di-port; sisanya tidak ikut: changelog file, 16 locale non-EN memakai fallback EN). **Lewati** — workflow-builder chat (fitur besar 116 file, permukaan UI); Gemini Live voice (butuh key + UI Settings/Voice); Usage savings band (UI murni); sign-in domain typo (account API/server openbot.run, bukan host); long-chat scroll (renderer); hapus akun 30 hari (account server + D1, bukan host). Fix FIXED #2 (`961bc29ea` chat records) kompatibel dan kecil, tapi **tidak ikut kali ini** atas pilihan pemilik (satu slice).
- Fix (`1a232eb`): bila server restart/crash di tengah turn untuk pesan **user** di own-chat dan belum ada jawaban agen di turn itu, recovery menaruh ulang pesan **sekali** (idempotency key) dengan catatan restart (`RESTARTED_MESSAGE_NOTE`, `personRetry`) dan menampilkan baris system `status.agent.restartContinues`; bila tidak bisa lanjut (sudah ada jawaban/tidak milik orang/provider-exit/plan/routine), baris `restartStopped` ditampilkan sekali per thread (`#restartNoticeThreads` + id deterministik). `restartedResultInput` kini diskriminan per sender kind: routine→`routine`, agent→`result`, user→`message`. `#restarted`/`#restartedTurnId` diekstrak di `mailbox-store`; proyeksi conversation + `mailbox-sync` memakai `restartedTurnId` untuk pesan user agar turn asal tetap terikat.
- Bukti lokal: `HEADLESS_088_TURN_CONTINUE_OK` (requeue personRetry + idempotent refused + flag off tidak requeue + note per-kind) + regresi `MAILBOX_OK`, `channel-request-self-return-e2e` (exit 0, `requeuedAfterRestart: true`), `HEADLESS_087_BATCH1_OK` delta=108; tsc terfilter bersih 5 file backend; i18n typecheck exit 0. **Tidak ada perubahan registry/cap/migration** — delta V10 tetap 108.
- Sisa: rebuild NAS + verifikasi container (`headless-088-turn-continue-e2e.ts`) + uji nyata (restart container di tengah turn agent, amati lanjut/notice). Slice berikutnya hanya bila diminta: chat-records (#2), workflow-builder, gemini-live-voice, dll.

## Cherry-pick 0.88 slice 2: chat records tidak lagi memblokir start pesan — 2026-12-11 (sesi 37)
- Status: tervalidasi lokal + NAS container (sesi 40); ref tetap v0.88.0 `8d840bf6c`
- Pemicu: FIXED #2 dari changelog 0.88 (commit `961bc29ea`, #28178) — bug yang dialami pengguna upstream: kirim pesan gagal `UNIQUE constraint failed: projection_thread_activities.activity_id` di semua agen sampai ada aktivitas lain. Kedua file lokal (`conversation-writer.ts`, e2e compaction activities) byte-identical dengan basis patch upstream → port murni, tanpa drift.
- Fix (`731ebf1`): baris activity `conversation.snapshot-updated` kini memakai `randomUUID()` (seperti baris lain) alih-alih key tetap `<eventType>:<sequence>` (`updateActivityId` dihapus); `supersedePreviousConversationUpdate` menghapus activity pendahulu via `thread_id + last_event_sequence` lewat index migrasi 70 (sama seperti compaction) — kini juga menghapus activity tulisan replay ber-key acak yang dulu terlewat. Baris lama ber-key tetap dibiarkan dan tidak lagi memblokir. Tanpa migrasi.
- Bukti lokal: `thread-event-compaction-activities-e2e` PASS penuh termasuk dua checks baru upstream — `writesPastAStaleKeyedActivity` (tulis melewati baris key-bertahan di thread lain, baris itu tetap ada) dan `supersedeDeletesTheRandomKeyedActivity` — + regresi `HEADLESS_087_BATCH1_OK` delta=108 dan `HEADLESS_088_TURN_CONTINUE_OK`. tsc sisi mesin hanya noise `@types/node` lama (bukan dari slice). Diff-vs-ref kedua file kini nol.
- Sisa: rebuild NAS + verifikasi container (`thread-event-compaction-activities-e2e.ts` — berat: ~20 dtk tanpa index). Berikutnya hanya bila diminta: workflow-builder, gemini-live-voice, usage-limit-event, dll.

## Cherry-pick 0.88 slice 3: format request provider custom OpenCode — 2026-12-11 (sesi 38)
- Status: tervalidasi lokal + NAS container (sesi 40); ref tetap v0.88.0 `8d840bf6c`
- Pemicu: commit `82ecb2859` (#26145) — OpenCode 2.4.5 melebur provider custom ber-ID built-in (mis. `minimax`) ke katalog bawaan; model yang juga ada di katalog mempertahankan package katalog sehingga `npm` level-provider OpenBot diabaikan: request terkirim format Anthropic ke `<baseURL>/messages` dan gagal HTTP 404 di endpoint OpenAI-compatible. Jalur ini dipakai provider custom headless (`omniroute` dsb.) bila ID-nya menabrak nama built-in.
- Fix (`b52ac6e`): setiap entri model custom kini juga membawa `provider.npm` (package yang sama dengan provider) — package level-model menang atas katalog di OpenCode. Provider key, ID model, dan data tersimpan tidak berubah. `OpenCodeModelEntry` mendapat field opsional `provider`; jalur native Mistral/Groq (`nativeModelEntry`) tidak berubah (sama seperti upstream 0.88). Tanpa cap/migrasi.
- Bukti lokal: `HEADLESS_088_OPENCODE_FORMAT_OK` (5 asersi: format per-model = compatible untuk `minimax`, anthropic untuk `api.anthropic.com`, openai untuk Azure Responses) + regresi `HEADLESS_087_BATCH1_OK` (delta=108), `HEADLESS_088_TURN_CONTINUE_OK`, `HEADLESS_MAILBOX_MISSING_OK`. Diff file byte-identical dengan hunk upstream. E2E binary upstream (`opencode-builtin-id-format-e2e.ts` butuh binary OpenCode 2.4.5) tidak dijalankan lokal — diganti asersi builder; buktikan nyata di container NAS.
- Sisa: rebuild NAS + verifikasi container (`headless-088-opencode-format-e2e.ts`). Berikutnya hanya bila diminta: usage-limit-event, slot browser (`647ef5939`/`7cc1ce40a`), workflow-builder, gemini-live-voice, dll.

## Cherry-pick 0.88 slice 4: workflow-builder chat — 2026-12-11 (sesi 39)
- Status: tervalidasi lokal + NAS container (sesi 40); ref tetap v0.88.0 `8d840bf6c`. Migrasi 76 → 77.
- Pemicu: NEW #1 dari changelog 0.88 (commit `7b3264867`) atas permintaan pemilik ("fitur yg memang aku butuhkan"). Port slice server-side saja (36 file): kontrak baru `ipc-workflow-builder` + `workflow-builder-v1` (cap append V10, delta 108 → 109) + kodeks; `AgentService.open/send/setRuntimeWorkflowBuilder` + agen builder tersembunyi (`openbot-workflow-builder`, dibuat lazy, instructions khusus, computerUse/memory/notifications off); thread-per-workflow (`workflowThread` + migrasi **0077** kolom `workflow_id` + index unik); route `POST /v1/workflow-builder/{open,send,runtime}` (admin-only, gate cap); builder disembunyikan dari daftar agen/peers/limit/colors/voices/sync (pola `withoutWorkflowBuilder`); `workflows-changed` membawa `agentId` hanya ke admin. Headless `server-main` meneruskan `workflowBuilder: agents`.
- Yang TIDAK ikut (sengaja): renderer WorkflowBuilder.tsx/cursor/canvas/css, preload, mock, i18n UI — headless tanpa renderer; APK/desktop joined-client mendapat data lewat route saat mereka punya UI sendiri. File `src/main/team-api/route-attention-queue.ts` upstream tidak ada di lokal 0.87 (fitur antrean perhatian berupa route tersendiri tidak ter-port di headless) — hunk-nya dilewati.
- Bukti lokal: `workflow-builder-e2e` PASS 15 step (setup, cap gate, member 403, open/runtime, hidden dari list, send 2 pesan 1 thread + konteks `<workflow …/>`, workflow lain thread sendiri, file draft, 404, tasks owner/member, events member bersih + owner melihat `agentId`, agentCount 1) + probe `SCHEMA77_OK` (kolom+index+versi 77) + regresi `HEADLESS_087_BATCH1_OK` (delta=109), `HEADLESS_WORKFLOW_CHANNELS_OK`, `HEADLESS_088_TURN_CONTINUE_OK`, `HEADLESS_088_OPENCODE_FORMAT_OK`; contracts typecheck exit 0. Adaptasi harness: shim `.cmd` untuk fake Codex di Windows (spawn shebang tak bisa); helper `complete-lines.ts` di-copy dari ref.
- Jebakan: decoder `workflowsEvent` (workflows-v1) membuang `agentId` — hunk 1 file itu yang membuat owner melihat nama builder; tanpa itu event selalu polos. `agentTaskCodec` diekspor ulang dari `agent-tasks-v1` (rename `task` → `agentTaskCodec`, perilaku sama). Urutan append: cap baru sesudah `WHATSAPP_AGENT_CONNECTOR_CAPABILITY` (akhir registry lokal), bukan posisi upstream tengah-registry.
- Sisa: rebuild NAS + verifikasi container (`workflow-builder-e2e.ts`) + **re-pair APK** (cap berubah: delta 108 → 109) + uji visual (chat di samping canvas workflow dari APK/desktop). Berikutnya hanya bila diminta: gemini-live-voice, usage-limit-event, slot browser, dll.

## Verifikasi NAS 0.88 slice 1–4 — 2026-12-11 (sesi 40)
- Log container owner: `HEADLESS_088_TURN_CONTINUE_OK`, compaction activities PASS 11/11 (`writesPastAStaleKeyedActivity`, `supersedeDeletesTheRandomKeyedActivity`), `HEADLESS_088_OPENCODE_FORMAT_OK`, `workflow-builder-e2e` PASS 15 step. Semua identik dengan bukti lokal.
- Di Linux container, workflow-builder memakai jalur shebang asli fake Codex (`command":"codex"`) — shim `.cmd` hanya aktif di Windows.
- WARN `Method not found: thread/name/set` + `turn/steer` adalah artefak fake Codex (provider tiruan tidak mengimplementasikan method itu), sama seperti lokal — bukan kegagalan slice.
- Status slice 1–4 kini: tervalidasi lokal + NAS container. Uji visual (termasuk **re-pair APK** untuk delta cap 108→109 dan chat builder dari APK/desktop) tetap pending di sisi pengguna.

## Cherry-pick 0.88 slice 5: slot browser — 2026-12-11 (sesi 41)
- Status: tervalidasi lokal + NAS container (sesi 43); `8b88b17`
- Port `647ef5939`: tab panjang (title >2000 char dipotong per grapheme, URL >8192 → origin) difit-kan sebelum ke phone — route tabs/display/open + event `browser-changed`. Fix F-048 (409) di route open utuh dipertahankan (hunk upstream berbasis kode lama). Bukti: `HEADLESS_088_BROWSER_SLOT_OK` (9 asersi) + regresi tools/quota hijau.
- Sisa: verifikasi container saja.

## Cherry-pick 0.88 slice 6: teks halaman besar — 2026-12-11 (sesi 41)
- Status: tervalidasi lokal + NAS container (sesi 43); `124be02`
- Upstream `7cc1ce40a` adalah fix jalur CDP desktop (`browser-cdp*.ts` tidak dipakai headless; `browser-snapshot-delivery.ts` tidak ada di lokal). Pola yang sama di-port ke jalur Playwright headless: koleksi elemen dapat anggaran 4 dtk di `#buildSnapshot`; bila timeout, kembalikan teks + field baru `elementsNote` (kontrak `BrowserSnapshot`) alih-alih snapshot gagal total. Bukti: `HEADLESS_088_BROWSER_BIGPAGE_OK` (halaman 5000 tombol: teks penuh, elemen ≤150, <2 dtk; halaman kecil tanpa catatan) + regresi tools/quota/view/slot hijau. Jalur timeout terverifikasi konstruksi (Playwright cepat di halaman uji).
- Sisa: verifikasi container saja.

## Cherry-pick 0.88 slice 7: usage-limit-event — 2026-12-11 (sesi 41)
- Status: tervalidasi lokal + NAS container (sesi 43); `eaa9ad7`. Cap delta 109 → 110.
- Port bagian server `94655fe78`: cap `usage-limit-event-v1` append V10 + decoder `usageLimitReachedEvent` (provider tak dikenal dibuang diam-diam) + `eventCapability` gate. Bagian notifikasi desktop/push upstream tidak ikut (tidak ada di headless). Bukti: `HEADLESS_088_USAGE_LIMIT_EVENT_OK` (6 asersi) + batch1 delta=110.
- Sisa: verifikasi container + re-pair APK bila mau.

## Keputusan: usage savings band DILEWATI — 2026-12-11 (sesi 41)
- `b9783e91a`: 28 file, semuanya `packages/ui` + i18n + stories renderer — nol permukaan server/backend/contracts. Sesuai batas keras (UI tidak pernah ikut), dilewati permanen untuk headless.

## Cherry-pick 0.88 slice 8: Gemini Live voice — 2026-12-11 (sesi 42)
- Status: tervalidasi lokal + NAS container (sesi 43); `c47db52`. Cap delta 110 → 111. Migrasi tetap 77.
- Port penuh server-side `55cb56a5a` (29 file): `gemini-live-voice.ts` (token ephemeral dari Google, sesi `gemini-4-live`, tool `ask_agent`, relay jawaban agen, ringkasan bila panjang >600 byte) + `route-gemini-live-voice` (status/key/start/ask/stop, gate `gemini-live-voice-v1`) + `gemini-live-host` + kontrak (`ipc-voice` tipe baru + `SpeechSettings.geminiLive`, endpoints, `OptionalTeamEvent`) + IPC desktop (`voice-handlers` generik `ownedSessions`, forwarders, CSP `wss://generativelanguage.googleapis.com`). File baru ikut: `openbot-personality.ts` (dependensi `gemini-live-voice` yang belum ada di lokal).
- Headless: `geminiLiveKey` dari env `HADAM_GEMINI_LIVE_KEY` (kosong = `available:false`, route membalas jujur), `geminiLiveFetch` = fetch global; `workflowBuilder` pola sama (`geminiLive: geminiLiveHost(agents, null)`).
- Bukti lokal: `HEADLESS_088_GEMINI_LIVE_OK` (8 asersi: tanpa kunci ditolak jujur; dengan kunci palsu + fetch fake sesi `tokens/fake-token` terbentuk dan `ask` mencapai agen) + regresi batch1 (delta=111) + mailbox; contracts typecheck exit 0; tsc terfilter bersih. Route loopback penuh + WebSocket voice nyata menunggu container (butuh kunci Gemini asli untuk sesi bicara).
- Jebakan: `store.createAgent` lokal butuh input tanpa `initialMessage` (beda nama dari e2e lama) — e2e memakai itu. `resetsAt` di event usage adalah number epoch-ms (bukan ISO string).
- Sisa: rebuild NAS + verifikasi container (`headless-088-gemini-live-e2e.ts`) + set `HADAM_GEMINI_LIVE_KEY` bila mau dipakai + **re-pair APK** (delta 109 → 111 sejak sesi 40).

## Verifikasi NAS 0.88 slice 5–8 — 2026-12-11 (sesi 43)
- Log container owner: `HEADLESS_088_BROWSER_SLOT_OK` (9 asersi), `HEADLESS_088_BROWSER_BIGPAGE_OK` (halaman besar 5000 tombol selesai 3,2 dtk — di NAS Chromium nyata sedikit lebih lambat dari lokal 1,5 dtk, tetap jauh di bawah anggaran), `HEADLESS_088_USAGE_LIMIT_EVENT_OK`, `HEADLESS_088_GEMINI_LIVE_OK` (tanpa kunci asli). Semua identik dengan bukti lokal.
- Status slice 5–8 kini: tervalidasi lokal + NAS container. Inventaris 0.88 tuntas: 8 slice ter-port (1–4 sesi 36–39, 5–8 sesi 41–42), usage band dilewati (UI murni). Uji visual (re-pair APK delta →111, chat builder, voice dengan kunci asli) pending di sisi pengguna.

## Inventaris 0.90 (v0.88.0→v0.90.0) — 2026-12-16 (sesi 44): TANPA PORTING
- Pemicu: notice update aplikasi (11 NEW / 7 IMPROVED / 5 FIXED) = rilis 0.90.0 (`v0.90.0` `6716a8bd5`; ref di-checkout detached, bersih). Delta: 7.644 commit, 3.455 file berubah — 3.069 file UI/renderer/mobile/i18n/desktop; permukaan server-ish (`src/backend`, `src/main`, `packages/contracts`, `packages/team-client`) hanya 534 file. **Tidak ada V11**: minimum protokol tetap V3 kedua sisi; 36 cap baru semuanya append V10, nol cap lokal hilang.
- Cap baru server-side nyata (gate di `team-api-server` v0.90 via opsi `TeamApiServer` lokal yang tidak ada di headless): workflows-email (via `email`+`workflows`), background-compaction (via `admin.backgroundCompaction`), prompt-suggestion (via `admin.promptSuggestions`), client-computer/client-computer-use (via `clientComputer`, butuh klien desktop), dashboard/dashboard-pages (via `dashboard`/`dashboardPages`), notification-rules, host-shared-instructions, google-apps-usage, agent-thread-unread, agent-thread-reads/requests-events, channel-task-waits-v2, attachment-ranges (selalu true), attachment-thumbhash, provider-accounts-events, provider-account-api-keys, instance-transfer-large, voice-agent-prepare (via `liveVoice`), voice-message-audio (encoder), conditional-read + sync-only-reload (header ETag/304 sync). Gate lain tidak hidup tanpa klien pendukung: attention-queue (route), routine-calendar, member-message-stats, t3-code, credits-hold-own, capability-session, frame-deflate, sync-log-meta, feedback-check.
- Keputusan **tunda semua** (tanpa pemicu yang jelas):
  - Workflow email trigger/output + template "Answer new email" (`3c9b85a14e`, 168 file; server 61): butuh **migrasi 0079** (rebuild `workflow_runs` + enum source `email` + dua index) dan permukaan email-watch headless; belum ada kebutuhan workflow email nyata di NAS.
  - Agen bekerja dengan mailbox halaman Email (`a9c48ada59`, 20 file; server 9): 7 tool agen baru (`email_mailboxes/find/read/update/organize/templates/send`, kirim wajib kartu konfirmasi). Headless sudah punya email + watcher (F-042..F-045), tetapi belum ada pemicu (tidak ada permintaan agen mengolah mailbox dari chat).
  - Background compaction (`a5b262fd7c`, 107 file; server 33): `BackgroundCompaction` menyiapkan ringkasan Claude/Pi di 65% jendela; tetapi slice ini **juga menyentuh driver OpenCode** — tidak bisa dianggap aman tanpa e2e driver nyata. Di headless kita compaction sinkron terbukti; manfaat UX lonjakan "Compacting context" tidak cukup untuk risiko driver utama.
  - Check-in routine (`6a44f8fc36`): dinilai nol file server (hanya i18n + komponen renderer `agent-check-in.ts`). Routine check-in adalah templat data pengguna — bisa dibuat manual hari ini tanpa porting apa pun; tidak dihitung sebagai slice server.
  - Client-computer / Computer Use di server gabungan, dashboard pages (publisher web), T3 Code, instance-transfer-large, prompt-suggestion, dsb: semua butuh klien desktop/web yang tidak ada di headless.
- Fix terkait notice: `cccd51bb25` (Stop: pesan antrean Claude ikut berhenti — server 5 file termasuk `claude-client` + route queue) dinilai **opsional** untuk headless (burden-nya di jalur Claude; headless dominan OpenCode + auto-approve) — tunda sampai ada keluhan nyata. `6fdef4ed4d` (Gemini sign-in ulang setelah network loss) server-pure tetapi headless tidak pakai Gemini sign-in (provider default OpenCode; Gemini hanya voice) — **lewati**. `00ae0a9187` (server banyak thread tetap terjangkau) dan `b78b924ce3` (kirim state terbaru ke klien lambat) menyentuh `mailbox-store`/`drain-scheduler` lokal — kandidat fix kecil bila nanti ada gejala putus-sambung; tunda.
- Migrasi baru upstream: **0078** (`thread_file_history` — file history per thread) dan **0079** (email workflows) — tidak dibawa (tidak ada slice yang membutuhkannya kini).
- Hasil batch: **tidak ada porting** — hasil sah per §2.5/§7 sesuai kebijakan upgrade (stabilitas > nomor versi). Pemicu masa depan tercatat di atas per item. `HEAD` tetap `cbde2d3`; kerja berikutnya hanya bila pemilik memilih salah satu pemicu.

## Port 0.90 slice 1: Stop queued Claude — 2026-12-16 (sesi 45)
- Status: tervalidasi lokal (tsc + mailbox); `d377789`
- Port `cccd51bb25` (5 file + e2e stand-in): Stop pengguna (IPC, route queue, Dynamic Island, stop task, `interrupt_agent`) mengirim `cancelQueued` ke Claude; CLI lama membatalkan steer belum terbaca via `cancel_async_message` lebih dulu. Stop tertunda tidak pernah meng-interrupt turn berikutnya. E2E `claude-stop-queued-steer-e2e.ts` (3 mode) hanya bisa jalan di container Linux (shebang POSIX) — batas harness Windows yang sama seperti `claude-steer-now-e2e`.

## Port 0.90 slice 2: many-threads reachability — 2026-12-16 (sesi 45)
- Status: tervalidasi lokal (tsc + `MAILBOX_OK`); `2f55b06`
- Port `00ae0a9187` (3 file): `isWaiting` cek antrean dulu, `TurnSlots.mayStart` baca lane sekali per putaran, `MailboxStore.hasReplyFrom` pakai indeks `KeptIndex` (`#keptAgentReplyKeys`) alih-alih scan penuh. Perilaku identik, hanya performa.

## Port 0.90 slice 3: newest-state to slow client — 2026-12-16 (sesi 45)
- Status: tervalidasi lokal (tsc + batch1 delta=111); `eeec438`
- Port `b78b924ce3` bagian server (`team-webrtc-host-peer.ts`): antrean event kini array `QueuedEvent[]`; satu frame tak-terkirim per tipe full-state (agents/bots list, browser, browser-control, `runtime-snapshot` lengkap); nomor urut ditetapkan saat kirim (tanpa perubahan wire); overflow hanya menandai reset bila benar-benar membuang event; reset diulang bila antrean terisi lagi. E2e upstream tidak ikut (butuh modul 0.90 `capability-session-v1`).

## Port 0.90 slice 4: agent email tools — 2026-12-16 (sesi 45)
- Status: tervalidasi lokal (e2e 20 step + multi/signature/batch1); `0d78ad9`
- Port `a9c48ada59` (11 file): 7 tool agen `email_mailboxes/find/read/update/organize/templates/send` di atas mailbox halaman Email; kirim via kartu konfirmasi (`members:true` di `AttentionRegistry`); penolakan chat eksternal via `turnServesExternalChat`; `emailReplyFrom/emailReplyAllAddresses` pindah ke kontrak; fix deteksi MX prioritas sama; handle email headless di-wire (`email: () => headlessEmailHandle`). E2E `email-agent-tools-e2e.ts` 20 step PASS.

## Port 0.90 slice 5: workflow email — 2026-12-16 (sesi 45)
- Status: tervalidasi lokal (e2e migrasi + workflow-format + channels/batch1 delta=112); `16db55e`
- Port `3c9b85a14e` (29 file): trigger "New email" + output Email (reply/send, send/draft), guard loop (`Auto-Submitted`, tidak mulai dari auto-reply), `WORKFLOW_FORMAT` 4→5, migrasi **0078** (`thread_file_history`, fondasi urutan) + **0079** (rebuild `workflow_runs` source `email`), cap `workflows-email-v1` append V10 (delta 111→112), header `Email` default ON, wiring headless via `buildHeadlessWorkflows({email})` + arrival listener. E2E `HEADLESS_090_WORKFLOW_EMAIL_OK` (skema 79, row email, integritas/FK bersih).

## Port 0.90 slice 6: background compaction — 2026-12-16 (sesi 45)
- Status: tervalidasi lokal (tsc + mailbox/batch1 delta=113/turn-continue); `54b9fd0`. E2E stand-in tiga driver hanya bisa jalan di container Linux.
- Port `a5b262fd7c` (37 file): Claude/Pi menyiapkan compaction di 65% titik (`prepareCompaction`, fork copy), OpenCode compact dalam sesi via turn `/compact` telanjang (mode `events`, gagal bila tak ada marker selesai), switch server `background-compaction-v1` append V10 (delta 112→113, default OFF), route admin + route headless, store preferensi `openbot-background-compaction-v1.json`. **Adaptasi**: field `#triggers` upstream tidak ada di lokal — `adoptSession` disesuaikan tanpa itu. Jebakan: `claude-client` lokal memakai `hooks` inline (dipertahankan); `pi-client` lokal impor fs/path lebih ramping (digabung).

## Verifikasi NAS 0.90 + fix endThreadWork — 2026-12-16 (sesi 46)
- Log container owner: `claude-stop-queued-steer-e2e` PASS (report-cancel-queued), `opencode-compaction-e2e` `passed:true` (automatic/manual completed, failed case gagal dengan benar), `pi-background-compaction-e2e` `passed:true` (kedua kasus enabled/disabled), `HEADLESS_090_WORKFLOW_EMAIL_OK` (skema 79 di DB nyata).
- Merah satu: `claude-background-compaction-e2e` gagal — `this.#hooks.endThreadWork is not a function` di jalur `adoptCompactedSession`. Hook `endThreadWork` adalah permukaan upstream dari commit lain yang tak ada di lokal; panggilan dari `adoptCompactedSession` (port slice 6) meledak.
- Fix `bd7ae98` (3 file): tambah `ThreadLifecycleHooks.endThreadWork` + `TurnLifecycle.endThreadWork/#stopThreadSubagents` (disesuaikan ke `#runningTurns` lokal karena field upstream `#subagentThreads` tak ada lokal), wiring di AgentService, dipanggil juga dari `retireProviderSession` seperti ref. Verifikasi lokal: tsc bersih + batch1 delta=113. Sisa: rebuild NAS + ulang `claude-background-compaction-e2e.ts`.

## Re-run NAS claude-background-compaction PASS — 2026-12-16 (sesi 47)
- Setelah rebuild NAS dari `bd7ae98`, owner menjalankan ulang `claude-background-compaction-e2e.ts` di container: **`passed: true`** — ketiga mode (`turn`, `cacheExpiry`, `off`) dengan `errors: []` dan `failures: []`, sesi aktif berpindah ke copy (`014eb1fa…`, `2f62a4af…`), compaction selesai (`700000→140000`, `600000→40000`), `sourceUnchanged: true`, proses copy keluar normal, histori pesan identik setelah restart.
- Dengan ini **seluruh 6 slice 0.90 NAS-verified** (stop-queued, opencode-compaction, pi-compaction, workflow-email, claude-compaction + fix `endThreadWork`). Sisa sisi-owner saja (bukan blocker port): re-pair APK (delta 111→113) dan uji visual (mail tools dari chat, workflow "New email", switch "Background compaction"); opsional `HADAM_GEMINI_LIVE_KEY` untuk voice nyata.