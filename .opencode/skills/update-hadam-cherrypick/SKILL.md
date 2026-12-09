---
name: update-hadam-cherrypick
description: "Dipakai untuk memperbarui Hadam Server headless dari OpenBot upstream terbaru secara cherry-pick aman — mengejar ketertinggalan per versi, mengambil slice terbaik saja, menghilangkan Electron, dan memprioritaskan stabilitas Hadam Server. Gunakan saat user meminta update ke rilis terbaru, evaluasi rilis baru untuk fitur/ bugfix yang layak port, perbarui .openbot-ref, atau memperbaiki client yang masih 'server too old', Files/Marketplace gagal, atau kapabilitas hilang. Selalu pertahankan headless tanpa Electron, Docker Synology, satu slice teruji per commit, dan baca memori @hadam sebelum mulai. Triggers: update hadam cherrypick, cherry-pick upstream, update OpenBot terbaru, rilis baru, .openbot-ref, server too old, headless Synology."
---

# Update Hadam Cherry-pick

## Tujuan

Mengejar ketertinggalan Hadam Server dari codebase OpenBot upstream **per versi** — mengambil slice terbaik saja (fitur menarik yang benar-benar dipakai + fix bug yang dialami) — **tanpa merge penuh** dan **tanpa Electron/UI**. Skill ini adalah prosedur cherry-pick file demi file untuk server headless di Docker Synology.

Baca dan ikuti memori `hadam` (`.opencode/skills/hadam/SKILL.md`) sebagai sumber konteks project: registri docs, kapabilitas terverifikasi, keputusan, dan kegagalan. Muat skill/menunjuk skill `hadam` sebelum bekerja bila tersedia.

## Kebijakan upgrade (keputusan pemilik, 2026-12-09)

- **Ikuti versi upstream secara berkala, tapi jangan kejar setiap rilis.** Rilis baru = bahan evaluasi, bukan perintah upgrade. Server stabil jauh lebih berharga daripada nomor versi terbaru.
- **Ambil yang terbaik saja.** Yang di-port hanya: (a) fitur upstream yang menarik dan benar-benar akan dipakai di headless, (b) fix bug yang dialami/diantisipasi di server headless, (c) slice yang dipaksa APK baru (mis. `client_update_required`/`host_update_required`). Sisanya dicatat sebagai ditunda/dilewati dengan alasan — jangan malu menunda.
- **Kondisi Hadam Server adalah prioritas tertinggi.** Setiap slice harus lolos typecheck + e2e lokal sebelum push, satu slice satu commit. Bila ragu, berhenti dan tanya — jangan korbankan server yang sudah hijau di NAS demi mengejar versi.
- **Headless tanpa Electron adalah batas keras, bukan pilihan.** Renderer/UI/preload/mobile/account-worker dan construct yang butuh display/OS desktop tidak pernah ikut, apa pun versinya.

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
4. Pastikan target jelas: versi/tag upstream tujuan, gejala client, dan apakah perubahan menyentuh server saja. Tentukan juga **pemicu** kerja ini — fitur menarik yang akan dipakai, bug yang dialami, paksaan APK baru, atau tambalan keamanan. Tanpa pemicu yang jelas, berhenti di inventaris (§2) dan dokumentasikan keputusan tunda; jangan mulai porting.

## 1. Perbarui referensi (read-only)

1. `.openbot-ref` adalah referensi upstream read-only; jangan edit isinya.
2. Ambil metadata terbaru dan tentukan commit/tag rilis target, misalnya:
   - `git -C .openbot-ref fetch --tags`
   - periksa branch/tag terbaru dan status kerja ref.
3. Checkout commit/tag target secara detached/read-only bila working tree ref bersih. Jangan `reset --hard`, hapus data, atau force-push tanpa konfirmasi eksplisit.
4. Catat hash dan versi ref (contoh baseline 0.87: `0.87.0`, `9282027f8`). Verifikasi dengan log/status ref.
5. **Memperbarui ref ≠ menyetujui upgrade.** Checkout versi baru hanya membuka bahan evaluasi (§2). Keputusan port/tunda dibuat per slice berdasarkan kebijakan upgrade di atas — bukan berdasarkan "sudah versi terbaru, sekalian saja".

## 2. Inventaris delta dan akar gejala

Urutkan diagnosis sebelum porting:

1. **Bandingkan kapabilitas.** Ekstrak capability dari `packages/contracts/src/team-protocol/current.ts` kita vs ref; catat yang hanya ada di ref dan kelompok protocol-nya. Jangan berasumsi semua capability baru relevan.
2. **Telusuri gate client dari pesan gejala.** Cari teks/i18n key di ref (mobile/desktop), lalu ikuti kode pemanggilnya sampai ke: capability check, `online(server)`, role/admin check, route, decoder, atau encoder. Pesan “server offline atau terlalu lama” bisa berarti offline **atau** capability hilang.
3. **Diff file kandidat** secara terarah, misalnya pola:
   - `git diff --no-index --stat <file-kita> <file-ref>`
   - `git diff --no-index --unified=2 <file-kita> <file-ref>`
   Di Windows PowerShell, bila wrapper `bun.ps1` terblokir execution policy, pakai `cmd /c "..."` untuk menjalankan bun/git secara setara.
4. Klasifikasikan setiap hunk:
   - **Port sekarang**: murni server/backend/contracts yang dibutuhkan headless **dan** bernilai nyata (fitur yang akan dipakai, fix bug yang relevan, atau slice yang dipaksa APK).
   - **Port terpisah/opsional**: fitur upstream yang terbungkus dalam file yang sama; jangan ikutkan bila menarik layanan besar lain.
   - **Ditunda**: nyata dan server-side, tetapi belum ada pemicu (belum dipakai/belum dibutuhkan) — catat alasan dan apa yang akan memicunya nanti. Menunda adalah keputusan sah, bukan kegagalan mengejar versi.
   - **Lewati**: Electron/UI/mobile/account-worker/client-only, atau sudah tertangani setara oleh pengobatan lokal headless.
   - **Berhenti dan tanya**: mengubah frozen protocol, migrasi berisiko, atau membutuhkan layanan OS/Electron.
5. Susun kandidat dengan nilai user-visible, keterkaitan, dan risiko. Urutkan: fix bug yang dialami → fitur menarik yang akan dipakai → hardening. Contoh pelajaran 0.85: C1 loop guard ACP, slice C2 draft keep/expiry `mailbox-store`, C6 `admin.agentLimit`; C3 reconnect dilewati karena fix utamanya client `packages/team-client`, sedangkan headless sudah punya F-008/F-009 dan `publishLoop`. Bila inventaris menunjukkan tidak ada calon slice bernilai, laporkan "tidak ada porting batch ini" dengan bukti inventarisnya — itu hasil sah, bukan pekerjaan gagal.

## 3. Port satu slice

1. Temukan anchor lokal dengan pola nama metode/tipe/call-site; **jangan percaya nomor baris ref**. Port bersama sebagai satu kesatuan: konstanta, tipe, field state, inisialisasi, call-site, metode baru, helper standalone, dan i18n yang dirujuk. Satu slice = satu kesatuan fungsional yang bisa diverifikasi sendiri (fitur utuh atau fix utuh) — bukan satu file, bukan satu commit raksasa berisi banyak fitur.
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

Jangan klaim selesai tanpa output nyata. Kondisi Hadam Server yang stabil adalah gerbangnya — slice yang tidak lolos verifikasi tidak di-push, titik. Minimal sesuaikan dengan permukaan yang diubah:

1. **Typecheck terarah**: jalankan typecheck paket yang diubah (`bun run --cwd packages/contracts typecheck`, `packages/i18n`) plus tsc terfilter file yang disentuh. Di Windows pakai bun.exe langsung (`bun.ps1` terblokir). Catat error lama yang tidak terkait secara eksplisit; "bersih untuk file yang diubah" bukan berarti seluruh repo bersih.
2. **E2E yang relevan**: jalankan script loopback khusus slice (`scripts/headless-<slice>-e2e.ts`) ditambah regresi slice terkait. E2E harus membuktikan:
   - decoder client yang sebenarnya menerima payload server,
   - encoder admin server tidak throw,
   - capability yang dituju hadir **dan** route berperilaku benar (bentuk 200, gate 400 tanpa cap),
   - nilai/range/tepi perilaku baru benar.
   Hati-hati format delta V10: compat memakai `capabilities` (pasca-baseline) + `absent` (baseline tak dilayani) — asersi substring mentah untuk cap baseline selalu salah; gunakan `expandTeamCapabilitiesV10`.
3. **Diff bersih dan terarah**: periksa `git diff --stat` dan diff file yang berubah; pastikan tidak ada refactor tak sengaja, file Electron/UI ikut masuk, atau secret. Untuk file yang disalin dari ref pakai `Copy-Item` dari working tree `.openbot-ref` — `git show > file` di PowerShell menulis UTF-16LE.
4. **Regresi wajib hijau**: batch yang menyentuh surface bersama (mis. registry kapabilitas) harus menjalankan regresi induknya (mis. `headless-087-batch1-e2e.ts`) dan delta cap-nya diperbarui bila registry berubah.
5. Bedakan bukti: loopback/e2e membuktikan boot, route, codec, dan capability; ia **tidak** membuktikan turn agent nyata di NAS. Laporkan batas itu secara eksplisit.

## 5. Commit, memori, dan push

1. Commit **satu slice per commit** (runtime + e2e-nya dalam commit yang sama), lalu commit docs/memori terpisah sesudahnya. Pesan commit menyebut scope, perilaku, dan bukti lokal (marker e2e/typecheck + hasil regresi). Jangan campur banyak cherry-pick dalam satu commit, dan jangan campur docs ke commit runtime.
2. Perbarui memori `hadam` bila pekerjaan menambah keputusan/kegagalan/sesi: F-ID baru bila ada kegagalan yang layak dicatat, keputusan cherry-pick/skip/tunda dengan alasannya, `last_scanned_commit`, dan sisa blocker. Keputusan **tunda** juga dicatat (apa pemicunya nanti) — bukan hanya yang di-port.
3. Perbarui design doc cherry-pick dan `progress.md`/`architecture.md` bila scope/urutan berubah.
4. Push hanya setelah verifikasi lokal lulus untuk slice tersebut. Push adalah gerbang verifikasi NAS — tanpa push, NAS tidak bisa menarik kode baru.
5. Verifikasi remote sesudah push: `git ls-remote origin main` harus sama dengan HEAD lokal yang dimaksud. Laporkan hash-nya ke user agar bisa dicocokkan di NAS.

## 6. Deploy Synology (dijalankan user)

Kode baru hanya bisa diverifikasi di NAS **setelah push** — NAS menarik dari GitHub, bukan dari mesin kerja lokal. Berikan perintah yang sudah dikenal project:

```sh
cd /volume1/docker/hadam-server
git pull
sudo docker compose -f docker/compose.yaml --env-file .env up -d --build
sudo docker restart hadam
sudo docker exec -w /app hadam env -u HADAM_DATA_DIR bun /app/scripts/<e2e-slice>.ts
```

Dua flag exec itu wajib: `-w /app` (script membaca `src/...` relatif) dan `env -u HADAM_DATA_DIR` (guard M-12 menolak direktori produksi `/data`).

Minta user menguji gejala persis di aplikasi mobile. Bila perubahan menyentuh capability set atau `HADAM_VERSION`, ingatkan untuk **menghapus server di mobile lalu pairing ulang** agar cache capability lama tidak menetap; menutup-buka app saja belum tentu cukup. Migrasi baru (bila slice membawa) berjalan otomatis saat container start pertama kali dengan kode baru — data lama utuh, jangan edit migrasi yang sudah terpasang.

Bila masih gagal, minta log terbatas yang relevan:

```sh
sudo docker logs hadam --tail 80
sudo docker logs hadam --since 10m 2>&1 | grep -E "Host is online on Signal|Server failed to start|Signal publish restarting" | tail -20
```

Host yang sehat: tepat satu `Host is online on Signal.`, tanpa `Server failed to start` dan tanpa `Signal publish restarting` berulang.

Lalu bedakan: (a) route 500 di server, (b) capability tidak diiklankan, (c) server tampak offline/putus, atau (d) bentuk payload ditolak decoder client. Perbedaan platform (mis. gate Linux vs Windows) bukan regresi — verifikasi sebelum menyimpulkan.

## 7. Terselesai, tunda, dan rollback

Sebuah slice dianggap selesai bila:

- commit per slice sudah ter-push dengan hash yang disebut dan terverifikasi `HEAD == origin/main`,
- bukti typecheck/e2e lokal untuk slice dicatat (marker + regresi),
- NAS rebuild dan gejala user teruji, atau statusnya dinyatakan menunggu uji user,
- memori `hadam` dan design doc selaras dengan keadaan terakhir.

Sebuah evaluasi versi dianggap selesai (meski tanpa porting) bila inventaris (§2) dan keputusan per slice — port/tunda/lewati beserta alasannya — tercatat di memori. "Tidak ada yang di-port batch ini" adalah hasil sah.

Rollback memakai revert commit slice terkait atau kembali ke image/commit sebelumnya. Jangan menyelesaikan masalah dengan mengedit migrasi yang sudah terpasang. Jika gejala disebabkan version bump eksperimental (`HADAM_VERSION`) yang memicu route yang belum ada, kembalikan nilai itu sambil tetap men-port fitur server yang sebenarnya dibutuhkan. Server yang sudah hijau di NAS tidak boleh dikorbankan demi mengejar versi — bila slice membuat NAS merah, rollback dulu, perbaiki lokal, baru coba lagi.

## Ringkasan keputusan cepat

| Situasi | Tindakan |
|---|---|
| Rilis upstream baru terbit | Inventaris dulu (§2). Port hanya bila ada pemicu: fitur yang akan dipakai, bug yang dialami, paksaan APK, atau keamanan. Tanpa pemicu → catat tunda, selesai. |
| Client bilang “server too old” | Telusuri gate capability + `online(server)`; jangan hanya menaikkan `HADAM_VERSION`. |
| Route ada tapi client gagal load | Uji payload dengan decoder kontrak client; bentuk stub harus valid. |
| Server 500 saat encode admin | Periksa codec `admin-wire` dan field wajib/`nullable(count)`. |
| Diff satu file berisi banyak fitur | Port slice yang dibutuhkan; catat hunk fitur lain sebagai pekerjaan terpisah/ditunda. |
| Fix hanya di client/Electron/mobile | Lewati untuk headless; tulis alasannya di memori. |
| Fitur server-side nyata tapi belum dibutuhkan | **Ditunda** dengan alasan + pemicu masa depan di memori. Bukan kegagalan. |
| Capability berubah di server | Rebuild NAS + re-pair mobile; cache lama bisa menipu. |
| Slice membuat NAS merah | Rollback commit slice itu; perbaiki lokal; jangan korbankan server hijau demi versi. |
