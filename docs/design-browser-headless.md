# Design Document: Browser Headless (Chromium) — Hadam Server

> Status: **DRAFT** (opsi B — browser nyata untuk model apa pun, termasuk `omniroute/Ernie`).
> Konteks: `docs/design-document.md` (non-goal: embedded browser), `docs/design-workflow-headless.md`.
> Aturan: satu langkah tervalidasi per waktu; docs sumber kebenaran; bukti sebelum klaim.

## 1. Latar & masalah
User memakai model custom `omniroute/Ernie` (OpenAI-compatible) yang **tak punya tool web bawaan**.
Saat ini tool browser OpenBot (`openbot_browser.*`) di-nonaktifkan di headless (fix #3) karena
dibacking stub → MCP -32603. Akibatnya **tak ada model pun yang bisa browsing**.

Opsi B: jalankan **Chromium headless nyata** di container, implementasikan `AgentBrowserHost`
yang sesungguhnya, sehingga tool browser OpenBot berfungsi untuk **model apa pun**.

## 2. Tujuan (in-scope)
- Chromium headless jalan di container (Node, tanpa Electron).
- `AgentBrowserHost` nyata: `open`, `list_tabs`, `status`, `navigate`, `click`, `type`, `press`,
  `hover`, `scroll`, `select_option`, `set_checked`, `wait_for`, `evaluate`, `snapshot`,
  `run_script`, `close_tab`, `handle_dialog`, `upload_files`.
- Tool browser OpenBot **diaktifkan kembali** di headless (hapus gate `HADAM_HEADLESS`).
- Agent (Ernie/FreeH/opencode) bisa browsing lewat tool browser.

## 3. Non-goals (boleh menyusul)
- **Live view / takeover** (lihat/mengontrol browser dari APK) — streaming layar; fases jauh.
- **Media generation**, **channel/GitHub trigger** — seperti design workflow.
- Persistensi profil login antar sesi (bisa fase lanjut; awal: ephemeral per container).

## 4. Temuan kelayakan (dari kode)
- `BrowserHost` (`src/backend/browser-host.ts`, ~5000 baris) **terikat Electron**: `BrowserWindow`,
  `WebContentsView`, `webContents`, `screen`. **Tak bisa dipakai langsung** di Node headless.
- `BrowserCdpEngine` (`src/backend/browser-cdp.ts`) juga butuh `WebContents` (Electron).
- `AgentBrowserHost` (`src/backend/agent/turn-lifecycle.ts:275`) = antarmuka ~20 method
  (`onChanged`, `onControlChanged`, `onDocumentChanged`, `clearControls`, `endControl`, `close`,
  `clearAgentSession`, `handleDynamicTool`, `userControlTabFor`, `awaitUserControlRelease`,
  `shareTab`, `unshareThread`, `agentTab`, `releaseIdleTabs?`, + `AttentionBrowserHost` +
  `BrowserUploadTarget`).
- Tool browser dipanggil agent via `handleDynamicTool(params)` → `runBrowserTool(#toolHandlers, ...)`.
- Dockerfile = `node:24-bookworm-slim`; **belum ada** Chromium/Playwright.

**Kesimpulan:** opsi B = **port besar** subsistem browser ke CDP murni (Node). Bukan tweak.

## 5. Pendekatan (pilih satu saat eksekusi)
### Pendekatan 1 — CDP murni via Playwright (rekomendasi)
- Tambah `playwright-core` + Chromium headless shell ke image.
- Implementasi `HeadlessBrowserHost implements AgentBrowserHost` baru
  (`src/headless/headless-browser-host.ts`) yang:
  - Kelola beberapa tab (Playwright `BrowserContext`/`Page`).
  - `handleDynamicTool` → map tiap tool ke aksi Playwright (goto/click/fill/snapshot via
    accessibility tree / `page.accessibility` atau DOM snapshot).
  - Emit `onChanged`/`onControlChanged`/`onDocumentChanged` dari event Playwright.
  - `snapshot` → serialisasi aksesibilitas (perlu format kompatibel tool `snapshot`).
- **Pro**: paling dekat semantik; Playwright menangani protokol.
- **Kontra**: format snapshot harus cocok agar model paham; tuning.

### Pendekatan 2 — Chromium + CDP manual (puppeteer-core)
- Mirip, tapi pakai `puppeteer-core` (lebih rendah level).
- **Pro**: kontrol penuh. **Kontra**: lebih banyak kode manual.

> Rekomendasi: **Pendekatan 1 (Playwright)**. L1 = spike bukti `snapshot`+`open`+`click` jalan.

## 6. Rancangan (fase)
| Fase | Hasil | Bukti |
|---|---|---|
| **F0 Spike** | Playwright+Chromium headless di container; `page.goto`+`snapshot`+`click` via skrip. | ✅ **Terbukti** (`BROWSER_SPIKE_OK`, 2026-12-05). `PLAYWRIGHT_BROWSERS_PATH=/opt/ms-playwright`. |
| **F1 Host inti** | `HeadlessBrowserHost`: `open/list_tabs/status/close` + event `onChanged`. | ✅ **Terbukti** (2026-12-05). `getDisplayState` + surface `TeamApiBrowser` ditambahkan (panel tak 500). |
| **F2 Aksi** | `navigate/click/type/press/hover/scroll/select/set_checked/wait_for`. | ✅ **Terbukti** (2026-12-05): snapshot DOM (teks via `body.innerText`) + aksi; FreeH baca Kompas (judul+tautan). `run_script`/`evaluate` jalan. |
| **F3 Snapshot** | `snapshot`/`evaluate`/`run_script` format kompatibel. | ✅ **Terbukti** (2026-12-05): elements via ekspresi tunggal `.filter().map()` (data-hadam-ref) → klik by-ref andal; teks via `body.innerText`. |
| **F4 Dialog/upload** | `handle_dialog`/`upload_files`. | 🔮 Rancangan lanjutan (menyempurnakan). |
| **F5 Live view** | Panel live view penuh (streaming interaktif). | 🔮 Rancangan lanjutan (preview null; wire sudah di F1). |
| **F6 Lifecycle** | `close()` tab/context saat shutdown; image size & RAM terukur. | log + `docker stats`. |

## 7. Perubahan file (perkiraan)
| File | Perubahan |
|---|---|
| `docker/Dockerfile` | `playwright-core` + `npx playwright install chromium` + lib deps (libnss3, libatk, dll). |
| `src/headless/headless-browser-host.ts` (baru) | `HeadlessBrowserHost implements AgentBrowserHost`. |
| `src/headless/server-main.ts` | Pakai host baru; hapus/kendalikan gate `HADAM_HEADLESS`. |
| `src/backend/agent/tool-catalog.ts` | Saat `HADAM_HEADLESS_BROWSER` on, **jangan** filter browser. |
| `docker/compose.yaml` | `HADAM_HEADLESS_BROWSER: "true"`, `shm_size` naik (Chromium butuh /dev/shm). |

## 8. Model data / state
- **Tanpa tabel baru.** State tab = memori proses (ephemeral). Profil login (cookies) opsional
  fase lanjut (file di `/data`, cipher non-Electron).

## 9. Edge & error
| Kondisi | Perilaku |
|---|---|
| Chromium gagal start | log + tool browser 503 bersih (fallback ke nonaktif), server tetap online. |
| Tab crash | `pageCrash` → error bersih ke tool, bukan 500. |
| `/dev/shm` kecil | pakai `--disable-dev-shm-usage` (set di compose `shm_size`). |
| RAM tinggi (Synology) | batasi 1–2 tab; `releaseIdleTabs`. |
| Situs berat/JS | `wait_for` timeout → status, bukan hang. |

## 10. Acceptance criteria (draft)
- [ ] Container start → Chromium headless aktif (log).
- [ ] Tool `openbot_browser.open` dari model **Ernie** → snapshot halaman.
- [ ] `click`/`type`/`navigate` bekerja pada halaman uji.
- [ ] `snapshot` format dipahami model (bisa lanjut aksi).
- [ ] Chromium gagal → server tetap online, tool 503 bersih.
- [ ] Shutdown bersih; restart tak bocor proses Chromium.

## 11. Risiko
- **Ukuran image**: +Chromium ~300–500 MB. **RAM/CPU**: berat di Synology.
- **Kompleksitas**: port ~5000 baris semantik browser ke Playwright; banyak edge.
- **Format snapshot**: bila tak cocok, model salah aksi → iterasi.
- **Waktu**: multi-sesi (F0–F6). Realistis butuh beberapa iterasi.
- **Privat/publik**: jangan commit cookies/profil; default ephemeral.

## 12. Keputusan terbuka
- Playwright vs Puppeteer (default Playwright).
- Batas tab/RAM untuk Synology.
- Persistensi profil login: ephemeral dulu vs file terenkripsi.
- Apakah live-view/takeover disertakan (default: tidak, fase jauh).