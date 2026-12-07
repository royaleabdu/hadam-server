# Design Document: Workflow Headless (Hadam Server)

> Status: **DRAFT** (opsi B — design dulu, belum eksekusi).
> Konteks: `docs/design-document.md` (scope server headless), `docs/memory-bank/architecture.md`.
> Aturan: satu langkah tervalidasi per waktu; docs = sumber kebenaran; bukti sebelum klaim.

## 1. Latar & masalah
APK/desktop melaporkan saat membuka Workflow:
> "This server does not support workflows. Update OpenBot on the computer that runs it."
> (`error.workflow.serverTooOld`)

**Akar masalah:** `TeamApiServer` headless (`src/headless/server-main.ts`) dibangun **tanpa** opsi
`workflows`. Gerbang kapabilitas `team-api-server.ts:3594` mengembalikan `false` bila
`this.#options.workflows === undefined`, sehingga klien menyimpulkan server "terlalu tua".

Workflow dinilai penting: setelah bot dibuat, user mengorkestrasi tugas (node, langkah, jadwal,
trigger) lewat Workflow. Tanpa ini, salah satu fungsi inti hilang.

## 2. Tujuan (in-scope)
- Memasang `WorkflowsHandle` nyata di headless sehingga kapabilitas workflow aktif dan
  route `team-api/route-workflows.ts` + `route-workflow-folders.ts` berfungsi.
- Workflow **dijalankan sungguhan**: create/edit/graph/version/run/step/schedule.
- Turn & jawaban workflow memakai AgentService + provider default (OpenCode) yang sudah jalan.
- Non-destruktif: reuse `WorkflowStore`/`WorkflowRunStore` (tabel SQLite OpenBot yang sudah ada).

## 3. Non-goals (eksplisit, boleh menyusul)
- **Media generation** (image/video: Sunra/Higgsfield/OpenBot media) — butuh akun/kredensial; di headless
  kembalikan "unavailable" secara bersih (dependency `generateMedia`/`mediaCatalog` = opsional).
- **Trigger channel** (Discord/Telegram/Slack mention) — butuh koneksi messaging; pakai stub yang
  menolak dengan rapi (dependency `discordSend`/`telegramSend`/`slackSend` = opsional). **Koreksi 2026-12-07:** output ke channel chat OpenBot (`chat-channel`) **nyata** — `channelPost` dipasang ke `agents.channels.postNote` dan opsi `channels` diteruskan ke `TeamApiServer` (F-015); yang tetap stub hanya trigger/post messaging eksternal.
- **GitHub triggers** (`github`/`githubApi`/`watchGitHub`) — stub minimal (dependency opsional).
- **Live browser/media preview** — di luar scope (lihat design browser headless terpisah).

## 4. Temuan kelayakan (dari kode)
- `AgentService` **sudah** punya semua method yang dibutuhkan `WorkflowsDependencies`:
  `generateWorkflowText`, `chooseWorkflowModel`, `generateWorkflowMedia`,
  `workflowMediaProviders/Credits/Catalog/Price`, `enqueueRoutineHandoff`, `armRoutines`,
  `notifyWorkflowsChanged`, `notifyWorkflowRunEnded` (lihat `src/backend/agent-service.ts`).
- `WorkflowStore` & `WorkflowRunStore` hanya butuh `store.database` (tersedia di headless).
- `createWorkflows(deps)` (`src/backend/workflows/workflows.ts:2429`) mengembalikan `WorkflowsHandle`.
- `TeamApiWorkflows` = `Pick<WorkflowsHandle, ...>` + `rotateWorkflowSecret` + opsional `github`/`files`
  (`src/main/team-api/dependencies.ts:403`).
- **Dependency wajib** yang harus dipasok: `store`, `runs`, `delivery`, `turnAnswer`, `sendHandoff`,
  `stopDelivery`, `generateText`, `notify`, `connectionOn`, `post`, `changed`, `rearm`, `timezone`,
  `github` (WorkflowGitHubStore), `githubApp`.
- **Dependency opsional** yang boleh di-stub aman: `filePath`, `chooseTextModel`, `generateMedia`,
  `sizePicture`, `keepPicture`, `media*`, `channelPost`, `discord/telegram/slackSend`, `watchGitHub`,
  `githubApi`, `runEnded`.

## 5. Rancangan
### 5.1 Titik perubahan
| File | Perubahan |
|---|---|
| `src/headless/server-main.ts` | Bangun `WorkflowStore` + `WorkflowRunStore` + `createWorkflows(...)`; teruskan `workflows` **dan `channels: agents.channels`** ke `TeamApiServer` (2026-12-07, F-015). |
| `src/headless/workflow-deps.ts` (baru) | Rakit `WorkflowsDependencies` headless: map dependency ke AgentService/mailbox; stub aman untuk media/channel/github. |
| `docker/compose.yaml` | (opsional) `HADAM_WORKFLOWS` default on; tak wajib. |

### 5.2 Alur
1. `buildStack()` → setelah `agents` siap, bangun `workflowStore`/`workflowRuns` (database sama).
2. `createWorkflows(deps)` → `WorkflowsHandle`.
3. `new TeamApiServer({ ..., workflows })` → kapabilitas workflow aktif.
4. Klien (APK/desktop) → route workflow → `WorkflowsHandle` → AgentService → OpenCode → event balik.
5. `teardown`: `Effect.runPromise(workflows.close())` saat shutdown (ordenenal eksplisit).

### 5.3 Pemetaan dependency (headless)
| Dependency | Sumber headless |
|---|---|
| `store`, `runs` | `new WorkflowStore({ database })`, `new WorkflowRunStore({ database })` |
| `delivery`, `turnAnswer`, `sendHandoff`, `stopDelivery` | AgentService/mailbox (reuse pola `application-services.ts`) |
| `generateText`, `chooseTextModel` | `agents.generateWorkflowText/chooseWorkflowModel` |
| `generateMedia`, `media*`, `sizePicture`, `keepPicture` | stub "unavailable" (non-fatal) |
| `notify`, `changed`, `rearm`, `runEnded` | `agents.notifyWorkflowsChanged/notifyWorkflowRunEnded/armRoutines` |
| `connectionOn`, `post`, `*Send` | stub aman (`connectionOn → false`, `post → failure`) |
| `channelPost` | **nyata** sejak 2026-12-07: `(input) => agents.channels.postNote(input)` — node output `chat-channel` memposting catatan sungguhan (F-015) |
| `github`, `githubApp`, `watchGitHub`, `githubApi` | `WorkflowGitHubStore` + stub |
| `timezone` | default (mis. `UTC`) via env `HADAM_TIMEZONE` |

## 6. Model data / state
- **Tanpa tabel baru.** `WorkflowStore`/`WorkflowRunStore` memakai skema OpenBot yang sudah dimigrasi.
- State workflow = baris di `openbot.db` (reuse). Tak ada migrasi baru.

## 7. Edge & error
| Kondisi | Perilaku |
|---|---|
| Media generation dipanggil | balasan bersih "media unavailable", bukan crash. |
| Trigger channel eksternal (Discord/Telegram/Slack) dipanggil | ditolak rapi (tak ada koneksi). Output ke channel chat OpenBot (`chat-channel`) **berjalan nyata** sejak 2026-12-07 (F-015). |
| `createWorkflows` gagal init | log + server tetap start tanpa workflow (fail-soft) **atau** exit—putuskan di implementasi. |
| Shutdown | `workflows.close()` dipanggil sekali, urutan eksplisit. |

## 8. Acceptance criteria (draft)
- [ ] `team-api-server` melaporkan kapabilitas workflow aktif (klien tak lagi "serverTooOld").
- [ ] `GET` daftar workflow dari APK/desktop → 200 (boleh kosong).
- [ ] Buat workflow + graph sederhana → tersimpan di `openbot.db`.
- [ ] `startRun` satu langkah agent → turn OpenCode selesai, hasil muncul.
- [ ] Media/channel trigger → gagal sopan, tak meng-crash server.
- [ ] Shutdown bersih (`workflows.close()`), restart tak korup data.

## 9. Rencana langkah (implementation plan ringkas)
1. **L1 — Dependency minimal**: `headless-workflow-services.ts` (store/runs/agent wiring). ✅ 2026-12-07.
2. **L2 — Wire ke TeamApiServer**: `workflows` diteruskan; kapabilitas `workflows-v1` aktif. ✅ **Terbukti** (e2e loopback).
3. **L3 — Run nyata**: create→graph→startRun satu langkah. ⏳ (handle `list()` offline terbukti; run nyata butuh provider turn).
4. **L4 — Stub aman**: media/channel/github menolak rapi; tak ada 500. ✅ (stub `connectionOn→false`, `post→failure`).
5. **L5 — Lifecycle**: `close()` saat shutdown. ✅ (server-main shutdown).
6. **L6 — Dokumentasi**: update memori `hadam`. ✅ commit.

## 10. Risiko
- **Ukuran**: `workflows.ts` besar & banyak dependency; salah wiring bisa crash startup → mitigasi fail-soft + e2e.
- **Perilaku media/channel** berbeda dari desktop → jaga agar gagal "expected" (bukan 500).
- **Privat/publik**: repo publik; jangan commit secret/kredensial media.

## 11. Keputusan terbuka
- Fail-soft vs fail-fast bila `createWorkflows` gagal init (default: fail-soft + log).
- Timezone default headless (`UTC` vs env `HADAM_TIMEZONE`).
- Apakah `github`/`files` export perlu diaktifkan nanti (kini stub).

## 12. Koreksi 2026-12-07 — channel workflow hidup (F-015)
- Gejala: membuka Workflow di APK/desktop memunculkan log *"Channel chats are not supported by this connection."* (`error.team.channelsUnsupported`, HTTP 400).
- Akar: dua wiring hilang di headless — opsi `channels` tak diteruskan ke `TeamApiServer`, dan dependency `channelPost` tak dipasang ke engine workflow. Desktop memasang keduanya; headless kini menyamai.
- Bukti: `scripts/headless-workflow-channels-e2e.ts` → `HEADLESS_WORKFLOW_CHANNELS_OK` (lokal + NAS). Di container produksi jalankan dengan `env -u HADAM_DATA_DIR` (guard M-12).