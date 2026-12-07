---
name: update-hadam-cherrypick
description: "Dipakai untuk memperbarui Hadam Server headless dari OpenBot upstream terbaru secara cherry-pick aman. Gunakan saat user meminta update ke rilis terbaru, port fix server 0.85+, perbarui .openbot-ref, atau memperbaiki client 0.85 yang masih 'server too old', Files/Marketplace gagal, atau kapabilitas hilang. Selalu pertahankan headless tanpa Electron, Docker Synology, satu fix teruji per commit, dan baca memori @hadam sebelum mulai. Triggers: update hadam cherrypick, cherry-pick upstream, update OpenBot terbaru, .openbot-ref, server too old, headless Synology."
---

# Update Hadam Cherry-pick

## Tujuan

Memperbarui **Hadam Server** dari codebase OpenBot upstream terbaru **tanpa merge penuh** dan **tanpa Electron/UI**. Skill ini adalah prosedur cherry-pick file demi file untuk server headless di Docker Synology.

Baca dan ikuti memori `hadam` (`.opencode/skills/hadam/SKILL.md`) sebagai sumber konteks project: registri docs, kapabilitas terverifikasi, keputusan, dan kegagalan F-001..F-012. Muat skill/menunjuk skill `hadam` sebelum bekerja bila tersedia.

## Batas keras

- **Jangan merge branch upstream.** Riwayat dan arsitektur berbeda; merge penuh akan bentrok dengan Electron yang sudah dibuang dan perubahan headless.
- **Jangan `git cherry-pick` lintas history.** Metode resminya: perbarui `.openbot-ref`, lalu **diff file kita vs ref dan port hunk server-side yang relevan secara manual**.
- **Jangan bawa** renderer/UI, Electron main/preload khusus desktop, mobile app, account worker, atau construct yang membuat server membutuhkan display/OS desktop.
- **Pertahankan lapisan headless**, terutama: `src/headless/server-main.ts`, `node-team-webrtc-bridge.ts`, `headless-browser-host.ts`, `headless-admin-services.ts`, `headless-workflow-services.ts`, `account-access.ts`, `secret-storage.ts`, `host-stub.ts`, `control-server.ts`, dan wiring `TeamApiServer` di `server-main.ts`.
- **Hormati wire protocol dan migrasi yang sudah rilis.** Jangan ubah makna protocol/capability placement lama. Migrasi bersifat irreversibel: jangan edit migrasi released; hanya append bila benar-benar perlu, dengan fixture/uji migrasi yang sesuai.
- **Jangan pernah menulis secret/token/isi `.env` ke git, skill, log, atau commit message.** Repo publik. API key custom provider hanya dari `.env` di NAS. Auth OpenCode persisten di `/data` container.
- **Satu fix aktif per langkah.** Jangan push fix berikutnya sebelum fix aktif terbukti lokal. Perintah mutasi di NAS (rebuild/deploy/pairing ulang) dilakukan/dikonfirmasi user; probe read-only boleh langsung.

## 0. Baca konteks dulu

1. Muat/baca skill `hadam`; periksa **Registri docs**, **Kapabilitas**, **Keputusan penting**, dan **Kegagalan & solusi**.
2. Baca sesuai relevansi: `docs/memory-bank/architecture.md`, `docs/design-document.md`, `docs/implementation-plan.md`, `docs/memory-bank/progress.md`, dan design cherry-pick terbaru (`docs/design-upstream-cherrypick-*.md`).
3. Periksa `git status --short` dan `git log --oneline -5`. Traktirkan perubahan user yang belum dikenal sebagai pekerjaan user; jangan timpa.
4. Pastikan target jelas: versi/tag upstream tujuan, gejala client, dan apakah perubahan menyentuh server saja.

## 1. Perbarui referensi (read-only)

1. `.openbot-ref` adalah referensi upstream read-only; jangan edit isinya.
2. Ambil metadata terbaru dan tentukan commit/tag rilis target, misalnya:
   - `git -C .openbot-ref fetch --tags`
   - periksa branch/tag terbaru dan status kerja ref.
3. Checkout commit/tag target secara detached/read-only bila working tree ref bersih. Jangan `reset --hard`, hapus data, atau force-push tanpa konfirmasi eksplisit.
4. Catat hash dan versi ref (contoh baseline 0.85: `0.85.0`, `e02b18c`). Verifikasi dengan log/status ref.

## 2. Inventaris delta dan akar gejala

Urutkan diagnosis sebelum porting:

1. **Bandingkan kapabilitas.** Ekstrak capability dari `packages/contracts/src/team-protocol/current.ts` kita vs ref; catat yang hanya ada di ref dan kelompok protocol-nya. Jangan berasumsi semua capability baru relevan.
2. **Telusuri gate client dari pesan gejala.** Cari teks/i18n key di ref (mobile/desktop), lalu ikuti kode pemanggilnya sampai ke: capability check, `online(server)`, role/admin check, route, decoder, atau encoder. Pesan “server offline atau terlalu lama” bisa berarti offline **atau** capability hilang.
3. **Diff file kandidat** secara terarah, misalnya pola:
   - `git diff --no-index --stat <file-kita> <file-ref>`
   - `git diff --no-index --unified=2 <file-kita> <file-ref>`
   Di Windows PowerShell, bila wrapper `bun.ps1` terblokir execution policy, pakai `cmd /c "..."` untuk menjalankan bun/git secara setara.
4. Klasifikasikan setiap hunk:
   - **Port sekarang**: murni server/backend/contracts yang dibutuhkan headless.
   - **Port terpisah/opsional**: fitur upstream yang terbungkus dalam file yang sama; jangan ikutkan bila menarik layanan besar lain.
   - **Lewati**: Electron/UI/mobile/account-worker/client-only, atau sudah tertangani setara oleh pengobatan lokal headless.
   - **Berhenti dan tanya**: mengubah frozen protocol, migrasi berisiko, atau membutuhkan layanan OS/Electron.
5. Susun kandidat dengan nilai user-visible, keterkaitan, dan risiko. Contoh pelajaran 0.85: C1 loop guard ACP, slice C2 draft keep/expiry `mailbox-store`, C6 `admin.agentLimit`; C3 reconnect dilewati karena fix utamanya client `packages/team-client`, sedangkan headless sudah punya F-008/F-009 dan `publishLoop`.

## 3. Port satu fix

1. Temukan anchor lokal dengan pola nama metode/tipe/call-site; **jangan percaya nomor baris ref**. Port bersama sebagai satu kesatuan: konstanta, tipe, field state, inisialisasi, call-site, metode baru, helper standalone, dan i18n yang dirujuk.
2. Jika tipe memakai `keyof SourceMessages`, tambahkan key bahasa Inggris di katalog `en` dulu. Locale lain memakai `PartialTranslation` dan fallback ke Inggris; jangan mengarang terjemahan.
3. Bila route/capability baru muncul, rantai wiringnya lengkap:
   - kontrak capability/route di `packages/contracts`,
   - gate `#servedCapabilities` di `TeamApiServer` membaca option yang benar,
   - builder headless (`headless-admin-services.ts` atau builder khusus) memasok option,
   - `server-main.ts` meneruskannya ke `TeamApiServer`,
   - e2e loopback membuktikan capability true **dan** perilaku route.
4. Stub headless harus mengembalikan **bentuk wire yang persis valid**, bukan bentuk karangan. Uji dengan decoder/encoder kontrak yang sama yang dipakai client/server; perhatikan field wajib dan `nullable(count)` pada `admin-wire`. Pelajaran F-012: `StorageUsage` yang salah bentuk membuat Files “could not load files”, dan `diskUse` tanpa `userBytes` memicu 500 “Invalid admin count”.
5. Pertahankan override headless lokal (auto-approve, browser host, admin services, bridge WebRTC, shutdown). Bila hunk ref bentrok dengan override itu, port logika servernya saja dan sesuaikan ke seam headless.
6. Cari sisa simbol lama setelah penggantian (metode/field/helper yang dihapus) dan pastikan tidak ada referensi menggantung.

## 4. Verifikasi lokal sebelum push

Jangan klaim selesai tanpa output nyata. Minimal sesuaikan dengan permukaan yang diubah:

1. **Typecheck terarah**: jalankan `bun run typecheck:node` (atau typecheck paket yang diubah) dan saring error pada file yang diubah. Catat error lama yang tidak terkait secara eksplisit; “bersih untuk file yang diubah” bukan berarti seluruh repo bersih.
2. **E2E yang relevan**: jalankan script loopback terkait. Untuk skills/files/marketplace/workflow/agent-limit, gunakan `scripts/headless-skills-marketplace-e2e.ts` dan perluas bila perlu agar membuktikan:
   - decoder client yang sebenarnya menerima payload server,
   - encoder admin server tidak throw,
   - capability yang dituju hadir,
   - nilai/range/tepi perilaku baru benar.
3. **Diff bersih dan terarah**: periksa `git diff --stat` dan diff file yang berubah; pastikan tidak ada refactor tak sengaja, file Electron/UI ikut masuk, atau secret.
4. Bedakan bukti: loopback/e2e membuktikan boot, route, codec, dan capability; ia **tidak** membuktikan turn agent nyata di NAS. Laporkan batas itu secara eksplisit.

## 5. Commit, memori, dan push

1. Commit **satu fix per commit**. Pesan commit menyebut scope, perilaku, dan bukti lokal (mis. marker e2e/typecheck). Jangan campur banyak cherry-pick dalam satu commit.
2. Perbarui memori `hadam` bila pekerjaan menambah keputusan/kegagalan/sesi: F-ID baru bila ada kegagalan yang layak dicatat, keputusan cherry-pick/skip, dan sisa blocker.
3. Perbarui design doc cherry-pick bila scope/urutan berubah.
4. Push hanya setelah verifikasi lokal lulus untuk fix tersebut.

## 6. Deploy Synology (dijalankan user)

Berikan perintah yang sudah dikenal project:

```sh
cd /volume1/docker/hadam-server
git pull
sudo docker compose -f docker/compose.yaml --env-file .env up -d --build
sudo docker restart hadam
```

Minta user menguji gejala persis di aplikasi mobile. Bila perubahan menyentuh capability set atau `HADAM_VERSION`, ingatkan untuk **menghapus server di mobile lalu pairing ulang** agar cache capability lama tidak menetap; menutup-buka app saja belum tentu cukup.

Bila masih gagal, minta log terbatas yang relevan:

```sh
sudo docker logs hadam --tail 80
```

Lalu bedakan: (a) route 500 di server, (b) capability tidak diiklankan, (c) server tampak offline/putus, atau (d) bentuk payload ditolak decoder client.

## 7. Terselesai dan rollback

Sebuah update dianggap selesai bila:

- commit per fix sudah ter-push dengan hash yang disebut,
- bukti typecheck/e2e lokal untuk tiap fix dicatat,
- NAS rebuild dan gejala user teruji, atau statusnya dinyatakan menunggu uji user,
- memori `hadam` dan design doc selaras dengan keadaan terakhir.

Rollback memakai revert commit fix terkait atau kembali ke image/commit sebelumnya. Jangan menyelesaikan masalah dengan mengedit migrasi yang sudah terpasang. Jika gejala disebabkan version bump eksperimental (`HADAM_VERSION`) yang memicu route 0.85 yang belum ada, kembalikan nilai itu sambil tetap men-port fitur server yang sebenarnya dibutuhkan.

## Ringkasan keputusan cepat

| Situasi | Tindakan |
|---|---|
| Client bilang “server too old” | Telusuri gate capability + `online(server)`; jangan hanya menaikkan `HADAM_VERSION`. |
| Route ada tapi client gagal load | Uji payload dengan decoder kontrak client; bentuk stub harus valid. |
| Server 500 saat encode admin | Periksa codec `admin-wire` dan field wajib/`nullable(count)`. |
| Diff satu file berisi banyak fitur | Port slice yang dibutuhkan; catat hunk fitur lain sebagai pekerjaan terpisah. |
| Fix hanya di client/Electron/mobile | Lewati untuk headless; tulis alasannya di memori. |
| Capability berubah di server | Rebuild NAS + re-pair mobile; cache lama bisa menipu. |
