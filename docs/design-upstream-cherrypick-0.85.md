# Design Document: Cherry-pick Server Fixes 0.85 → Hadam (opsi 2)

> Status: **DRAFT**. Ref `.openbot-ref` sudah 0.85.0 (`e02b18c`).
> Tujuan: bawa fix **server-side** 0.85 ke Hadam **tanpa** merge Electron/UI, pertahankan headless.
> Aturan: satu fix tervalidasi + uji lokal per langkah, baru push.

## 1. Konteks
- Client 0.85 vs server Hadam (basis 0.81.3). `#2 Files` & `#3 Marketplace` "server too old"
  kemungkinan di-gate versi (appVersion "0.0.0"). Eksperimen: `HADAM_VERSION=0.85.0`.
- 0.85 menambah 18 kapabilitas V10 (dashboard/email-rules/notif-rules/turn-retry/attachment-ranges/dll),
  **bukan** files/marketplace. Cherry-pick = fix stabilitas, bukan fitur UI.

## 2. Fix kandidat (server-side, prioritas)
| # | Fix | File | Nilai | Risiko |
|---|---|---|---|---|
| C1 | OpenCode/ACP loop guard (stop after 8 identical steps) | `src/backend/acp-client.ts` | cegah turn liar | sedang (struktur lama beda) |
| C2 | Attachment persist saat server restart | `src/backend/mailbox-store.ts` (`persistGeneratedAttachmentsWith`) | file tetap menempel | sedang |
| C3 | Reconnect koneksi lambat (drop ~1/menit) | `packages/team-client` / host | kurangi disconnect | sedang |
| C4 | Cleanup event DB bertahap (short steps) | `database/thread-event-compaction.ts` | responsif | rendah (sudah ada sebagian) |
| C5 | Performa banyak agent (chats/updates) | `team-api-server.ts` | responsif | tinggi |
| C6 | Agent limit 1–500 | admin/agentDefaults | batas agent | rendah |

## 3. Metode
- Bukan `git cherry-pick` (history beda, shallow). **Diff file** kita vs ref 0.85, port hunk relevan manual.
- Pertahankan perubahan headless (browser stub, admin services, Node bridge, tanpa Electron).
- Uji lokal: `typecheck:node` + e2e terkait. Baru push.

## 4. Urutan (iteratif)
1. C1 loop guard (bukti: typecheck + e2e acp yang ada).
2. C4 cleanup (rendah risiko).
3. C2 attachment persist.
4. C3 reconnect.
5. C6 agent limit.
6. C5 (hati-hati, terakhir).

## 5. Non-goals
- Merge UI/renderer/Electron, mobile, account worker.
- Perubahan wire protocol yang frozen ( hormati support window).

## 6. Risiko
- Port ke kode lama bisa gagal compile → port manual + typecheck tiap fix.
- Jangan ubah migrasi released; hanya append bila perlu (C4 mungkin).
- `HADAM_VERSION=0.85.0` eksperimen: bila client minta route 0.85 yang tak ada → 500; reversible.

## 7. Keputusan terbuka
- Mulai dari C1 atau C4? (sarankan C4 paling aman, lalu C1).
- `HADAM_VERSION`: pertahankan 0.85.0 atau balik 0.0.0 bila memicu 500.