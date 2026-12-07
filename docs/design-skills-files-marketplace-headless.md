# Design Document: Skills + Files + Marketplace Headless — Hadam Server

> Status: **DRAFT** (opsi B — design dulu, belum eksekusi).
> Konteks: `docs/design-workflow-headless.md`, `docs/design-browser-headless.md`.
> Aturan: satu langkah tervalidasi per waktu; docs = sumber kebenaran; bukti sebelum klaim.

## 1. Latar & masalah
APK/desktop melaporkan:
- **Skills & Files**: "This server does not support ... Update OpenBot ..." (`serverTooOld`).
- **Install app dari Marketplace**: gagal.

**Akar masalah:** `TeamApiServer` headless dibangun tanpa opsi `skills`, `admin.skills`,
`admin.marketplaceAgents`, `admin.agentTemplates`, `storage`, `libraryFolders`, `agentTasks`.
Gerbang kapabilitas (`team-api-server.ts`) mengembalikan `false` → klien menyimpulkan server "too old".

| Fitur | Gerbang (team-api-server.ts) | Butuh opsi |
|---|---|---|
| Skills admin/library/events | `:3504-3507` | `admin.skills`, `skills` |
| Marketplace install/update/publish | `:3509-3514` | `admin.marketplaceAgents`, `admin.agentTemplates` |
| User/workflow files | `:3445-3449` | `storage`, `libraryFolders` |
| Agent thread files | `:3478` | `agentTasks` |

## 2. Tujuan (in-scope)
- Skills: list/install/uninstall/enable + library lokal (browse/read/delete).
- Marketplace agents: install; agent templates: install/preview.
- Files: storage user files + library folders (baca/tulis file bersama).
- Semua via AgentService/centralAuth yang sudah jalan di headless.

## 3. Non-goals (boleh menyusul)
- Publish/unpublish template (butuh akun owner + server publik).
- GitHub skills source (opsional; `github` reader).
- Media/storefront UI (renderer) — di luar scope server.

## 4. Temuan kelayakan (dari kode)
- `SkillMarketplaceService` (`src/main/skill-marketplace-service.ts:95`) butuh:
  `auth` (CentralAuthManager: `requestAuthorized`/`downloadAuthorized`/`resolveApiUrl`),
  `listAgents()`, `refreshAgentRuntime?`, `localLibrary?` (LocalSkillLibrary), `github?`.
  → headless punya `centralAuth` + `agents`. `localLibrary` = file di `/data` (LocalSkillLibrary).
- `AgentMarketplaceService` & `AgentTemplateService` (src/main) — install/preview; reuse AgentService.
- `storage`/`libraryFolders`/`agentTasks` — service file di `/data` (reuse pola desktop).
- **Tanpa tabel baru** (reuse skema OpenBot + file di `/data`).

## 5. Rancangan (fase)
| Fase | Hasil | Bukti |
|---|---|---|
| **S0 Recon** | Petakan konstruktor `AgentMarketplaceService`/`AgentTemplateService`/`LocalSkillLibrary`/`storage` + dependency. | ✅ 2026-12-07. |
| **S1 Skills** | `SkillMarketplaceService` + `admin.skills`/`skills` di-wire; kapabilitas skills aktif. | ✅ **Terbukti** (`headless-skills-marketplace-e2e.ts`: skills-admin/github-skills/skill-library true). |
| **S2 Marketplace** | `AgentMarketplaceService` + `AgentTemplateService` (install/preview) di-wire. | ✅ **Terbukti** (agent-install-v1 true). |
| **S3 Files** | `storage` (usage kosong) + `libraryFolders` (LibraryFoldersStore nyata) + `agentTasks` di-wire. | ✅ **Terbukti** (storage-user-files/library-folders/agent-thread-files true). `storage-workflow-files` butuh `workflows` (design terpisah). |
| **S4 Lifecycle** | `close()`/dispose; file di `/data`; restart tak korup. | ⏳ (library store file di /data; dispose via proses). |
| **S5 Docs** | update progress/architecture/memori. | ✅ commit. |

## 6. Perubahan file (perkiraan)
| File | Perubahan |
|---|---|
| `src/headless/server-main.ts` | Bangun service skills/marketplace/templates/storage; teruskan ke `TeamApiServer` (`skills`, `admin`, `storage`, `libraryFolders`, `agentTasks`). |
| `src/headless/skills-deps.ts` (baru) | Rakit dependency headless (auth/agents/localLibrary). |
| `docker/compose.yaml` | (opsional) env default; volume `/data` sudah persisten. |

## 7. Edge & error
| Kondisi | Perilaku |
|---|---|
| `localLibrary` gagal init | fail-soft: skills marketplace tetap jalan, library lokal nonaktif. |
| Install tanpa akun | error bersih (auth), bukan 500. |
| File path invalid | 400 bersih. |
| Shutdown | dispose service; file di `/data` aman. |

## 8. Acceptance criteria (draft)
- [ ] Kapabilitas skills aktif (klien tak "serverTooOld").
- [ ] List/install skill dari marketplace → tersimpan di `/data`.
- [ ] Install app dari marketplace → agent baru muncul.
- [ ] Baca/tulis file bersama (library) → 200.
- [ ] Restart → data tetap; tak ada 500.

## 9. Risiko
- **Ukuran**: 3 subsistem (skills/marketplace/files) — multi-fase.
- **Auth**: butuh centralAuth sign-in (sudah ada) untuk marketplace.
- **Privat/publik**: jangan commit file skill/secret; default di `/data`.

## 10. Keputusan terbuka
- GitHub skills & publish template: aktifkan nanti atau tidak (default tidak).
- `localLibrary` path default (`/data/skills`).
- Prioritas antar S1/S2/S3 (sarankan S1 Skills dulu, lalu S2 Marketplace).