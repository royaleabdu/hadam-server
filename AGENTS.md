# Hadam — Panduan Agent

## Aturan proyek (SOP)

- Sebelum menulis kode, baca `docs/memory-bank/architecture.md` dan `docs/design-document.md`.
- Sebelum melanjutkan, baca `docs/implementation-plan.md` dan `docs/memory-bank/progress.md`.
- Kerjakan hanya satu langkah aktif. Jangan mulai langkah berikutnya sebelum langkah aktif tervalidasi.
- Setelah langkah tervalidasi, perbarui `progress.md` dan `architecture.md`.
- Dokumen di `docs/` adalah sumber kebenaran. Jika kode dan dokumen berbeda, laporkan dulu.
- Bukti sebelum klaim: tak ada "selesai/lulus" tanpa perintah + output nyata.
- Perintah mutasi (deploy, migrasi, hapus data) ditanyakan dulu; probe read-only boleh langsung.
- Repo referensi OpenBot ada di `.openbot-ref` (read-only, jangan diubah). Fork bersih dari sana.
- Non-komersial (PolyForm 1.0.0). Jangan relicense / tambah dependency inkompatibel.