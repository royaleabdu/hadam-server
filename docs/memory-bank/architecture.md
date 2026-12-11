# Architecture

> Peta file penting. Diperbarui tiap langkah yang mengubah struktur. **Aktual 2026-12-09:** server jalan dari `src/headless/server-main.ts` (bukan `entry.ts`); lihat baris "Aktual" di bawah. Tabel lama adalah rencana awal.

## Rencana struktur (fork)

| Path | Tanggung jawab | Ditambahkan di langkah | Catatan |
|---|---|---|---|
| `src/headless/entry.ts` | entry headless (ganti `src/main/index.ts` Electron) | 2 | TCP dev / Unix socket; reuse CentralAuthManager |
| `src/headless/control-server.ts` | control socket minimal (status+login) | 2 | HTTP key=value; Unix/TCP |
| `src/headless/host-stub.ts` | HeadlessHost minimal (status/configure/start) | 2 | ganti HostService di Langkah 2; reuse penuh di L5 |
| `src/headless/account-access.ts` | factory CentralAuthManager (fetch Node) | 2 | ganti `account-service-access.ts` |
| `src/headless/secret-storage.ts` | keyring AES-256-GCM `obk1` tanpa Electron | 2 | format kompatibel `/data` lama |
| `src/headless/electron-shim.d.ts` | shim `declare module "electron"` | 2 | hanya untuk typecheck; runtime tak impor electron |
| `src/main/server-mode.ts` | control socket (reuse penuh) | L5 | graf berat; ditunda |
| `src/main/server-mode.ts` | control socket Unix | reuse (1) | bebas Electron |
| `src/main/team-api-server.ts` + `team-api/*` | Team API host routes | reuse (5) | bebas Electron |
| `src/main/host-service.ts` | orkestrasi host | reuse (5) | constructor-injected |
| `src/main/team-webrtc-host-gateway.ts` + `-host-peer.ts` | gateway/peer host | reuse (3) | bebas Electron |
| `src/headless/node-team-webrtc-bridge.ts` | ganti `team-webrtc-bridge.ts` (Electron) | 3 | libdatachannel + ws; antarmuka identik |
| `src/main/central-auth-manager.ts` + `-effects.ts` | sign-in akun | reuse (4) | fetch Node |
| `src/main/account-service-access.ts` | factory auth | ganti (4) | buang `app`/`net` |
| `src/main/secret-storage-cipher.ts` | kunci enkripsi | ganti (4) | keyring file + AES (ganti safeStorage) |
| `src/main/agent-database-host-process.ts` | supervisor DB | ganti (5) | `utilityProcess.fork`→`child_process.fork` |
| `src/backend/*` | agent runtime, provider, queue, SQLite | reuse (5) | bebas Electron (import type saja utk browser) |
| `packages/contracts` | wire protokol beku | reuse (1) | jendela 60 hari |
| `packages/team-client` | WebRTC framing klien | reuse (1) | contoh seam Node |
| `docker/Dockerfile` | image linux/amd64 tanpa Electron | 7 | compose Synology |

## Prinsip
- `openbot.db` = sumber kebenaran; schema OpenBot tak diubah.
- Ganti hanya shell Electron (entry, WebRTC transport, DB supervisor, cipher, userDataPath).
- Jaga trust boundary & redaction OpenBot.

## Aktual (2026-12-09)

| Path | Peran aktual |
|---|---|
| `src/headless/server-main.ts` | entry produksi (headless, tanpa Electron); publishLoop (restart hanya recovery-failure/fiber-mati), shutdown dengan guard timeout 45dtk (M-09 sesi 32); teruskan `channels: agents.channels` + folder/sidebar + MCP (`mcpServers`/`mcpAccess`/`mcpServerOwners`/`mcpSignIns` dari `headless-mcp-services`) + sign-in relay (`signInRelay`/`providerHostSignIns`/`providerAccounts` dari `headless-sign-in-relay`) ke `TeamApiServer`; late bind `mcpAgentAccess`/`mcpServerOwners` ke `AgentService`; seed custom provider kini env-menang untuk rotasi (M-04) + parse model split `:` pertama (L-02) |
| `src/headless/signal-watch.ts` | penjagaan lifecycle publish offline-testable: filter peerId host + keputusan restart publish |
| `src/headless/headless-admin-services.ts` | skills/marketplace/templates/storage nyata (`StorageUsageService` bila `storageSources` diberikan; stub valid sbg fallback)/libraryFolders + agentLimit; `localSkillTools`; folders/channelFolders + `SidebarLayoutStore` nyata + `SidebarPinStore` (`openbot-sidebar-pins-v1.json`, Slice A) |
| `src/headless/headless-workflow-services.ts` | workflow handle (delivery/filePath nyata; `channelPost` → `agents.channels.postNote`; turnAnswer/post stub eksplisit) |
| `scripts/headless-folders-e2e.ts` | regresi folder headless: cap agent/channel-folders, folders read/add/list 200, sidebar read/create 200; pins dari builder produksi (Slice A) |
| `scripts/headless-publish-lifecycle-e2e.ts` | regresi lifecycle publish offline: error klien diabaikan, close/ready tak restart, restart hanya recovery-failure/fiber-mati |
| `src/headless/headless-browser-host.ts` | Playwright/Chromium headless; satu BrowserContext bersama (H-03 ditunda); snapshot via satu `page.evaluate` DOM terstruktur (masking password di halaman); shape tab publik valid-skema beku (`ownerBotId`, title/url terbatas dari cache `lastTitle`/`lastUrl`); preview JPEG ≤960×600; tool `fill_fields`/`drag`/`act`/`handle_dialog`/`set_environment`; `run_script` dengan `step()`/`log()`/builder `role()`/`text()`/`css()`+`.nth()` **di-gate env `HADAM_BROWSER_RUN_SCRIPT` default off** (H-02 sesi 32; `evaluate` konteks halaman tetap jalan); eviction aman per-owner + `toolCanUseTab` pola desktop (L-05 tertangani); self-check `ready()`; `importSignIn` nyata (F-026) dan `prepareSecret` nyata; **F-027:** operasi live view `startView` (polling screenshot)/`dispatchViewInput`/`copyViewSelection`/`answerViewDialog`; **Fase 4:** tab privat `openPrivate`/`privateTab`/`isPrivate`; **F-048:** kuota tab global dibersihkan — sweep idle berkala (TTL 15 mnt, `idleTabTtlMs`/`idleSweepMs` injectable), fallback eviction tab yatim (thread tidak running + idle TTL), prune page mati (`page.on("close")` + `isClosed()`), `releaseIdleTabs` eksplisit tanpa TTL termasuk tab null-thread, touch LRU pada operasi panel |
| `scripts/headless-browser-view-e2e.ts` | regresi F-027: BrowserViewGateway headless createSession/stream, handlesUpgrade, frame nyata, klik view mengubah halaman, copy selection, close/stop |
| `src/main/browser-view-gateway.ts` | dipakai headless (F-027) sebagai `browserView` TeamApiServer; gateway sama seperti desktop, host-nya Playwright |
| `scripts/headless-browser-login-e2e.ts` | regresi F-026: impor cookie/storage (cocok dipasang, tak cocok ditolak), prepareSecret+submit mengisi password tanpa argumen secret, vault lokal headless save/list/secret |
| `src/main/vault-service.ts` + `vault-store.ts` | dipakai headless (F-026) dengan cipher file AES-GCM yang sama; file `openbot-vault-v1.json` di dataDir; `logins`/`items` diteruskan ke `AgentService` |
| `scripts/headless-browser-tools-e2e.ts` | regresi F-025: shape tab valid codec, fill_fields, click→title berubah, act, drag, set_environment, run_script step/log/builder, preview shape, ownership, eviction tidak mengusir tab agent lain |
| `src/headless/node-team-webrtc-bridge.ts` | host WebRTC Node (libdatachannel+ws); ICE grace 8s; `connected` saat rpc+events open; Signal error = event `error` resmi; `getIceServers` dari Signal; renegosiasi ICE via `PeerConnection` native yang disuntik ke polyfill (polyfill `restartIce` Not implemented; kredensial baru dari `stable` crash di libdatachannel 0.24.6) + recovery pada `failed` + TURN refresh berkala + batas 10 restart/peer; **M-03 (sesi 32):** `send()` menunggu drain (`waitForWritableChannel`, queue 256KB, `bufferedamountlow`, stall-guard 60dtk) sebelum frame berikutnya |
| `src/headless/headless-mcp-services.ts` | MCP services headless: `McpServerOwnersStore` + `McpAccessStore`/`McpAccessControl` (refresh runtime saat access berubah) + `McpHostSignIns`; diteruskan ke `TeamApiServer` agar `mcp-servers-v1` aktif di APK |
| `src/headless/headless-events-services.ts` | Webhook events headless (0.87 Fase 3 slice 1): `HostEventsService` + `WebhookRelay` + `HostEventsRuntime` + domain kustom (`hostWebhookDomain`, file `openbot-webhook-domain-v1.json`); `handleWebhooks` terpasang; diteruskan sebagai `events` ke TeamApiServer |
| `src/main/webhook-domain.ts` | Domain webhook kustom upstream 0.87: normalize/validasi label+TLD, probe paralel 415/401 (timeout 10s), `PreferenceStore`, URL `https://<domain>/v1/webhooks/<routeId>` |
| `scripts/headless-087-webhook-domain-e2e.ts` | regresi webhook-domain + events wiring: cap/route/codec, normalize, URL, teks i18n, service check-before-save, relay URL, route, gate |
| `src/backend/database/server-recap.ts` | recap Your Year upstream 0.87: batch per-member dari proyeksi pesan/channel/usage/routine runs (hidden agents excluded, zoned time, limits kontrak) |
| `src/main/team-api/route-server-recap.ts` | route `POST /v1/recap`: gate `server-recap-v1`, parse tahun edisi, lalu `agents.getServerRecap(tz, personOf(member), hidden, people)` |
| `scripts/headless-087-server-recap-e2e.ts` | regresi server-recap: seed DB temp (pesan+usage), readRecaps per-person, hidden excluded, decode round-trip, route loopback 200/400, cap V10 |
| `src/backend/agent/external-memory.ts` | dispatch tool memori ke app eksternal (Hindsight/Mem0 via MCP row): hanya `remember`/`search_memories`, redacted, abort-aware, signed-out gagal jujur |
| `src/main/agent-host-settings.ts` | host settings per-agent headless (0.87 Fase 3 slice 3): + `read/updateMemorySource`, cleanup row memori, `MemorySourceAccountError` |
| `scripts/headless-087-memory-source-e2e.ts` | regresi agent-memory-source: cap V10, admin.agentHost dari builder, read/update off/openbot, tolak app tanpa sign-in, external dispatch fake servers |
| `src/main/email/email-service.ts` | email service upstream (dipakai headless 0.87 Fase 3 slice 4): + `defaultAccountId()` fallback akun pertama, overview `defaultAccountId`, addAccount limit/duplicate via store, remove reset default |
| `src/main/team-api/email-single-mailbox.ts` | filtering single-mailbox untuk client tanpa `email-multi-account-v1`: overview/templates/sync hanya akun default |
| `scripts/headless-087-email-multi-account-e2e.ts` | regresi email-multi-account: cap V10, store refusal, overview default, apply default, single-mailbox filtering, route loopback |
| `src/main/email/email-template-store.ts` | template/signature store upstream (+ kartu slice 5): `cards` persisten, save/drop kartu, logo kartu sebagai picture |
| `src/main/email/email-watcher.ts` | watcher IMAP upstream (+ domain rules slice 5): rule persis dulu, lalu domain terpanjang (`emailDomainCovers`) |
| `packages/brand/src/email-designs.ts` | render email upstream (+ kartu slice 5): `renderSignatureCard*`/`signatureCardText`, kartu di desain template + email polos |
| `scripts/headless-087-email-signature-domain-e2e.ts` | regresi signature-cards + domain-rules: caps V10, codec kartu/domain, drop-on-text-save/remove, overview domainRules + filter, compose HTML kartu, route cap gate |
| `src/backend/messaging/whatsapp-agent/whatsapp-agent-driver.ts` | driver WhatsApp API-key agent upstream 0.87 (slice 6): long-poll updates, media/status, workspaceId dari token, offset/owner disimpan via callback |
| `src/backend/messaging/whatsapp-agent/whatsapp-agent-api.ts` | klien HTTP WhatsApp Agent Platform upstream (`/agent/v1/updates|messages|statuses|media`, batas `WHATSAPP_AGENT_LIMITS`) |
| `src/backend/migrations/0076-messaging-group-every-message.ts` | migrasi 76 upstream: kolom `every_message` di `projection_messaging_allowed_senders` (append-only; history 74/75/76 ditambah) |
| `scripts/headless-087-whatsapp-agent-e2e.ts` | regresi WhatsApp agent: caps V10, parse token, connect tolak/simpan, delivery ke agen, post ke platform palsu, route gate, disconnect |
| `src/headless/headless-sign-in-relay.ts` | sign-in relay headless (Fase 4 slice 1): `buildHeadlessMcpOAuth` (store/proxy/redirect+McpOAuth, sebelum AgentService) + `buildHeadlessSignInRelay` (ProviderHostSignIns/ProviderAccountsHost/SignInRelayHost dari instance mcpSignIns yang sama); slice 2: terima `googleSignIn` opsional |
| `src/backend/google-mcp-sign-in.ts` | Google Workspace MCP (Fase 4 slice 2): `GOOGLE_MCP_SCOPES` 6 server (Drive hanya readonly+file), `GoogleTokenBroker`, `withGoogleTokenBroker` (intercept token POST client_id OpenBot) |
| `src/backend/gmail-drafts.ts` | Gmail draft send (Fase 4 slice 2): find/send draft via Gmail API, kartu konfirmasi `gmailSendCardSpec`, tolak draft berubah |
| `src/main/google-token-broker.ts` | factory `googleSignIn` (Fase 4 slice 2): client_id default proyek Workspace / override env, broker POST ke Signal `/v1/google/oauth/token` dengan Bearer tiket |
| `src/backend/agent/attention-registry.ts` | + permukaan `confirmed` generik (Fase 4 slice 2): `#runConfirmedAction` menjalankan callback hanya untuk responder privileged yang menekan action yang cocok |
| `resources/plugin-catalog/` | katalog lokal headless: 6 plugin Google (gmail/google-calendar/google-docs/google-drive/google-sheets/google-slides) versi 1.0.0; sisanya dari API remote |
| `src/headless/headless-browser-host.ts` | + tab privat: `openPrivate` (BrowserContext terisolasi per tab), `privateTab`, `isPrivate` jujur untuk host sign-in lokal/relay |
| `scripts/headless-f4-sign-in-relay-e2e.ts` | regresi sign-in relay: caps V10 (delta-expanded), MCP/provider/account relay + atHost, printed-link 404, route gate 400 (absent-delta), accounts/host-sign-in shapes, unauth 401 |
| `scripts/headless-ice-restart-e2e.ts` | regresi ICE headless: re-offer dari API + sinyal `ice-restart`, data mengalir sesudahnya, ICE servers refresh saat `ready` |
| `scripts/headless-audit-queue-e2e.ts` | regresi antrean audit sesi 32: H-02 gate `run_script` (default ditolak, `evaluate` jalan, on→hasil), M-03 drain discipline, L-02/M-04/M-09 sumber, L-06 ignore (skip di container — image tanpa `.gitignore`) |
| `scripts/headless-browser-tab-quota-e2e.ts` | regresi F-048: kuota penuh tab yatim agen lain tergusur (bukan ditolak), tab thread-running tidak tergusur, `releaseIdleTabs` sapu yatim + simpan ≥1, window.close ditolak Chromium → bukti alternatif close_tab |
| `src/backend/agent/boot-recovery.ts` + `mailbox-store.ts` (`requeueAfterRestart` `personRetry`, `#restarted`/`#restartedTurnId`) + `delivery-content.ts` (`restartedResultInput` per-kind) + `mailbox-sync.ts` | turn-continue after restart upstream 0.88 (slice `ba988c829`): pesan user own-chat di-requeue sekali dengan catatan restart + baris `restartContinues`, atau notice `restartStopped` sekali per thread |
| `src/backend/database/conversation-writer.ts` | writer proyeksi upstream (dipakai headless); **0.88 slice 2 (`961bc29ea`):** activity `conversation.snapshot-updated` ber-`randomUUID()` (bukan key tetap per-sequence) — baris lama ber-key tetap tidak memblokir write; supersede menghapus via `thread_id + last_event_sequence` (index migrasi 70) |
| `scripts/thread-event-compaction-activities-e2e.ts` | regresi compaction + chat-records 0.88: seed baris stale ber-key tetap di thread lain (write tetap lolos, baris dipertahankan), seed legacy key untuk compaction, supersede menghapus activity ber-key acak |
| `src/backend/opencode-config.ts` | builder config OpenCode upstream (dipakai headless untuk provider custom); **0.88 slice 3 (`82ecb2859`):** tiap entri model custom membawa `provider.npm` — provider custom ber-ID built-in (mis. `minimax`) tidak lagi kehilangan format request-nya ke katalog OpenCode (HTTP 404) |
| `scripts/headless-088-opencode-format-e2e.ts` | regresi format OpenCode 0.88: `provider.npm` per-model mengikuti provider (compatible/anthropic/azure-responses) lewat `openCodeConfigEnv` |
| `src/backend/agent-service.ts` (metode `open/send/setWorkflowBuilderRuntime`) + `src/backend/agent-tasks/agent-tasks.ts` (`workflowThread`) + `src/backend/migrations/0077-agent-thread-workflow.ts` | workflow-builder chat upstream 0.88 (slice `7b3264867`): agen builder tersembunyi `openbot-workflow-builder` (lazy, instructions khusus) + thread-per-workflow via kolom `workflow_id`; builder tidak terhitung limit dan disembunyikan dari peers/lists (`withoutWorkflowBuilder`) |
| `src/main/team-api/route-workflow-builder.ts` + kontrak `workflow-builder-v1` | route `POST /v1/workflow-builder/{open,send,runtime}` (admin-only, gate `workflow-builder-v1` append V10); `workflows-changed` membawa `agentId` hanya ke admin |
| `scripts/workflow-builder-e2e.ts` (+ `complete-lines.ts`) | regresi workflow-builder 0.88 (15 step): cap gate, 403 member, hidden dari list, send/thread, events tanpa leak ke member, agentCount; shim `.cmd` fake Codex di Windows |
| `src/headless/headless-browser-host.ts` (`SNAPSHOT_ELEMENTS_INCOMPLETE_NOTE`, anggaran 4 dtk) + `packages/contracts/src/ipc-browser.ts` (`elementsNote?`) | fallback snapshot halaman besar 0.88: elemen tak selesai dalam anggaran → teks + catatan, bukan gagal |
| `src/main/team-api/route-browser.ts` (`teamBrowserTabs`) | slot tab browser 0.88: title ≤2000 char (potong per grapheme), URL >8192 → origin, sebelum ke phone |
| `src/backend/agent/gemini-live-voice.ts` + `src/main/team-api/route-gemini-live-voice.ts` + `src/main/gemini-live-host.ts` | Gemini Live voice 0.88: token ephemeral Google, sesi `gemini-4-live`, relay `ask_agent`; route status/key/start/ask/stop gate `gemini-live-voice-v1`; kunci headless dari env `HADAM_GEMINI_LIVE_KEY` |
| `scripts/headless-088-browser-slot-e2e.ts` / `-bigpage-e2e.ts` / `-usage-limit-event-e2e.ts` / `-gemini-live-e2e.ts` | regresi slice 5–8 (unit/loopback, tanpa kunci asli) |
| `scripts/headless-088-turn-continue-e2e.ts` | regresi turn-continue: enqueue user → running → requeue (flag) + idempotent refused + flag off tidak requeue + note per-kind |
| `scripts/headless-vercel-provider-e2e.ts` | regresi provider Vercel: deskriptor `vercel` + driver Pi + extension gateway (Bearer, tanpa kunci asli) |
| `scripts/headless-mcp-e2e.ts` | regresi MCP headless: cap `mcp-servers-v1`, list GET 200, save 200 (server baru `id: ""`), list menampilkan server baru; wiring dari builder produksi |
| `src/backend/storage-usage.ts` | scanner/service storage upstream (dipakai headless bila `storageSources` diberikan) |
| `src/backend/workflow-folders-store.ts` | store folder workflow (dipakai storage nyata untuk kepemilikan file workflow) |
| `scripts/e2e-data-dir.ts` | guard direktori e2e: temp dir baru default, tolak `/data` produksi (M-12) — di container produksi jalankan e2e dengan `env -u HADAM_DATA_DIR` |
| `scripts/headless-workflow-channels-e2e.ts` | regresi channel workflow headless: cap `channel-chats-v1`/`workflows-channels-v1`, `GET /v1/channels` 200, node output `chat-channel` memposting catatan |
| `scripts/headless-file-request-id-e2e.ts` | regresi C11c: framing `file-open.requestId` hanya dengan flag kapabilitas, invalid identifier ditolak |
| `scripts/headless-context-compaction-sizes-e2e.ts` | regresi C9: cap `context-compaction-sizes-v1`, default 200K, update/reread, resolver |
| `scripts/headless-queue-welcome-e2e.ts` | regresi C11a: proyeksi welcome snapshot/event/response + gate V10 |
| `scripts/headless-routine-check-scripts-e2e.ts` | regresi C10: cap `routine-check-scripts-v1` (routineRunPlaces headless), list/remove HTTP, runner langsung |
| `scripts/headless-model-relist-e2e.ts` | regresi C7: flag relistWhileRunning opencode/pi + ModelCatalog fake ACP (quiet relist, empty keeps list) |
| `scripts/headless-mailbox-missing-e2e.ts` | regresi C8: seed valid → DELETE baris pesan proyeksi → reload; read paths lewati yang yatim tanpa throw |
| `src/backend/agent/routine-check-script.ts` | runner check script routine: resolve di folder `scripts/` workspace, confinement workspaceAccess, env tetap, timeout 60s, outcome skip/wake |
| `src/backend/migrations/0074-channel-work-indexes.ts` | index kerja channel (dari upstream 0.86; prasyarat urutan 0075) |
| `src/backend/migrations/0075-agent-routine-check-script.ts` | kolom `check_script` di `projection_agent_routines` (C10) |
| `src/headless/node-team-webrtc-bridge.ts` | host WebRTC Node (libdatachannel+ws); ICE grace 8s; `connected` saat rpc+events open |
| `src/headless/electron-runtime-stub.ts` | Proxy Electron universal (lihat audit H-04 — risiko dipertahankan sadar, dicatat di triase) |
| `src/headless/control-server.ts` | control socket Unix `0600` (+TCP dev loopback); route status/login/logout saja |
| `docker/Dockerfile` / `docker/compose.yaml` | `node:24-bookworm-slim`, uid 1001, `tini`, `HADAM_VERSION=0.85.0` via compose |

Catatan: DB headless dibuka **in-process** (`new OpenBotDatabase(dir, null)`) — bukan child_process/utilityProcess seperti rencana awal (audit M-09).