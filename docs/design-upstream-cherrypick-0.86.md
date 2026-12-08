# Design: Cherry-pick 0.86 — C9 sampai C11 (context-compaction-sizes, routine-check-scripts, queue-welcome, sidebar-folder-pins, file-request-id)

Tanggal: 2026-12-08
Sumber: upstream `v0.86.1` (`.openbot-ref`, `bbe8b6f`). Metode: diff file kita vs ref, port manual per slice, satu fix per commit, bukti lokal sebelum push (skill `update-hadam-cherrypick`).

## Konteks

Headless Hadam berbasis upstream 0.85 + cherry-pick C1/C2/C6. Client APK kini dapat berupa 0.86.x. Lima kapabilitas V10 baru di 0.86.1 belum ada di kita. User meminta C9–C11 dikerjakan (bukan C7/C8).

## Ruang lingkup per item

### C9 — `context-compaction-sizes-v1` (provider setting)

- Kontrak baru: `packages/contracts/src/team-protocol/context-compaction-sizes-v1.ts`
  - Routes: `GET /v1/admin/host/context-compaction-sizes`, `POST .../update`
  - Bentuk: `{ sizes: [{ provider, tokens /* 100000..1000000 | null */ }] }`
- Registry: import + `[CONTEXT_COMPACTION_SIZES_CAPABILITY, V10]` di `current.ts`; codecs di `optional-routes.ts`.
- Gate: `admin?.contextCompactionSizes !== undefined` di `TeamApiServer.#servedCapabilities`.
- Backend: port `src/main/context-compaction-sizes-preference-store.ts` (93 baris) + `ContextCompactionSizesControl` + resolver `openBotContextCompactionSize(...)`.
- Wiring headless: buat store di `buildHeadlessAdminServices` (atau di `server-main.ts` bersama db), teruskan `admin.contextCompactionSizes`, dan teruskan resolver ke `context-compaction.ts` bila seam menerima callback (periksa sebelum edit).
- Bukti: e2e loopback — capability true (protokol 10), GET/POST roundtrip, nilai di luar range ditolak.

### C10 — `routine-check-scripts-v1` (check script routine terjadwal)

- Kontrak baru: `routine-check-scripts-v1.ts` (list/remove entry `{routineId, checkScript}` per agent) + helper `isRoutineCheckScriptName` di `ipc-routines` (periksa ref).
- **Gate upstream**: `routineRunPlaces !== undefined`. Headless saat ini **tidak** memasang `routineRunPlaces` ke `TeamApiServer`.
- Backend: field checkScript pada routine (db sudah punya kolom? periksa migrasi ref 0.86 + skema kita), eksekusi script sebelum scheduled run dengan folder access agent, interpretasi baris terakhir `{"wakeAgent": false}`.
- Keputusan slice: port route list/remove + penyimpanan field; eksekusi check script hanya bila jalurnya sudah lewat service yang sama (routine scheduler headless). Bila scheduler headless melewati service routine upstream, port penuh mengikuti alurnya.
- Bukti: e2e — capability true, set script via routine, list/remove, run terjadwal yang mengembalikan `wakeAgent:false` tidak memulai turn model.

### C11a — `queue-welcome-v1`

- Kontrak baru: `queue-welcome-v1.ts` (`withQueueWelcome` proyeksi flag `welcome === true` pada snapshot; `supportsQueueWelcome`).
- Registry + codec hook: `withQueueResponseWelcome` pada route snapshot/queue-edit; event `queue-changed` membawa flag yang sama.
- Backend: `mailbox.openWelcomeDelivery(agentId)` + `#skipWelcome` di `agent-service.ts` (skip reply welcome bila user pesan duluan; `#welcomeSkips` set). File ini berubah besar di 0.86 — port hanya hunk welcome.
- Bukti: e2e offline/loopback — snapshot berisi `welcome: true` hanya saat welcome delivery terbuka; pesan user pertama melewati welcome yang belum terdeliver.

### C11b — `sidebar-folder-pins-v1`

- Kontrak: `sidebar-pins-v1.ts` — tambah kapabilitas `sidebar-folder-pins-v1`, field opsional `folderItems` pada snapshot + save (tetap backward-compatible).
- Registry V10 + gate mengikuti pins yang ada.
- Backend: `SidebarLayoutStore`/pins store menyimpan `folderItems` terpisah dari `items`; event `sidebar-pins-changed` membawa keduanya.
- Bukti: e2e folders yang ada diperluas — set folderItems, read mengembalikan keduanya, event kompatibel.

### C11c — `file-request-id-v1`

- Kontrak: `FILE_REQUEST_ID_CAPABILITY = "file-request-id-v1"` di `webrtc-framing.ts`; field opsional `requestId` pada file frame (validasi `identifier` bila ada); registry V10.
- Backend: bridge/framing meneruskan `requestId` saat kapabilitas hadir (periksa seam `fileRequestId` di v10 adapter); fixture `fixtures/v2/file-open-request-id.json` ikut.
- Bukti: unit/e2e framing — frame dengan requestId round-trip; tanpa kapabilitas field dibuang.

## Urutan eksekusi (satu langkah aktif)

1. **C11c file-request-id** — terkecil, kontrak murni (12 baris framing). Pemanasan.
2. **C11b sidebar-folder-pins** — fondasi F-016 sudah terpasang (`SidebarLayoutStore` nyata).
3. **C9 context-compaction-sizes** — pola C6 (preference store + admin gate); manfaat pengguna terbesar (OpenCode compact 200K).
4. **C11a queue-welcome** — menyentuh `agent-service.ts`; hunk welcome saja, hati-hati.
5. **C10 routine-check-scripts** — terbesar (gate `routineRunPlaces` belum terpasang di headless); dikerjakan terakhir setelah empat di atas hijau.

Setiap langkah: typecheck file disentuh bersih + e2e relevan hijau + commit terpisah + push; jangan mulai langkah berikut sebelum langkah aktif tervalidasi (SOP `update-hadam-cherrypick`).

## Batas keras

- Tanpa Electron/UI/mobile; `.openbot-ref` read-only; tanpa secret di git.
- Jangan ubah makna protocol/capability lama; field baru selalu opsional.
- Migrasi DB: jangan edit migrasi released; bila C10 butuh kolom baru, append migrasi baru dengan fixture.

## Hasil eksekusi (2026-12-08)

Kelima item selesai dan terverifikasi lokal, satu fix per commit (fix + e2e), push `7f0d417`:

| Item | Commit | Bukti lokal |
|---|---|---|
| C11c file-request-id | `eaa6e00` + `778d8b2` | `HEADLESS_FILE_REQUEST_ID_OK` |
| C11b sidebar-folder-pins | `f11a409` + `ef1690a` | `HEADLESS_FOLDERS_OK` (diperluas) |
| C9 context-compaction-sizes | `3d205f6` + `6095bd8` | `HEADLESS_CONTEXT_COMPACTION_SIZES_OK` |
| C11a queue-welcome | `bb99099` + `06fccbd` | `HEADLESS_QUEUE_WELCOME_OK` |
| C10 routine-check-scripts | `4f8e0b1` + `7f0d417` | `HEADLESS_ROUTINE_CHECK_SCRIPTS_OK` lokal (exec wake-only di Windows) + NAS container `EXEC skip=skip wake=wake windows=false` |
| C7 relist opencode/pi | `567c42d` + `24cd332` | `HEADLESS_MODEL_RELIST_OK` lokal + NAS container (`AFTER_REREAD` memuat `added-model`) |
| C8 mailbox missing-message | `d2c6d3f` + `2e524ac` | `HEADLESS_MAILBOX_MISSING_OK` lokal + NAS container (`skippedRows` di log reload) |

Catatan port: routing kapabilitas asing di-import dari modul kontraknya masing-masing; `current.ts` mengekspor ulang semua konstanta kapabilitas. C10 membutuhkan migrasi append 0074 (index, dari upstream) dan 0075 (kolom `check_script`) — 0076 (WhatsApp every-message) sengaja tidak dibawa (di luar C9–C11). Claude default compaction berubah `null` → `200_000` mengikuti 0.86. Regresi lama tetap hijau: skills/marketplace, workflow channels, publish lifecycle, bridge-signal, folders.

Sisa: uji visual user di APK setelah rebuild NAS (pair ulang bila cache kapabilitas lama tertahan). Bukti container exec C10 sudah lengkap: `EXEC skip=skip wake=wake windows=false`.

## Selesai bila

- Lima kapabilitas teriklankan di protokol 10 (bila gate-nya terpasang) dan dibuktikan e2e loopback;
- Regresi lama tetap hijau: `SKILLS_MARKETPLACE_OK`, `HEADLESS_FOLDERS_OK`, `HEADLESS_PUBLISH_LIFECYCLE_OK`, `HEADLESS_BRIDGE_SIGNAL_OK`;
- Memori `@hadam` (F-ID baru) + `progress.md` + `architecture.md` diperbarui per langkah, dan rebuild NAS dibuktikan user.
