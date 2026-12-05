# Laporan Bug — Hadam (hadam-server)

- **Tanggal:** 2026-12-05
- **Target (root):** `D:\Program\Hadam`
- **Skill toolkit dipakai:** `r6__bb-methodology` (core), `r6__triage-validation` (core), `r6__evidence-hygiene` (core), `r2__security-reviewer` (referensi pola), `r4__reviewing-security` (referensi pola). `hunt-*` dipakai sebagai checklist mental (sqli/xss/rce/ssrf/auth-bypass) tanpa eksekusi ofensif.
- **Manifest:** `C:\Users\ASUS\.config\opencode\bot-bug\MANIFEST.md`
- **Mode:** read-only (satu-satunya file yang ditulis adalah laporan ini)

## Ringkasan

Hadam adalah monorepo Electron/TypeScript yang besar (~6.336 file ter-track: `src/main` 730, `src/backend` 580, `packages/contracts` 639, `packages/ui` 963, `packages/i18n` 1.959). Audit ini **memindai secara mendalam jalur keamanan-kritis** (trust boundary Electron, IPC, penyimpanan secret, server HTTP team-api, parser webhook, server loopback, sanitizer HTML email, KaTeX, auto-update) dan **menyampel** sisanya. Pada **lanjutan** (bagian terpisah di bawah) ditambah area yang tadinya tak terjangkau: otorisasi per-rute `team-api/route-*`, renderer markdown (`MarkdownMessageText`), editor composer (`composer-dom`), runner migrasi SQLite, entrypoint headless Docker, dan penandatanganan NEAR WebAuthn. Secara umum kondisi **sangat baik**: konfigurasi Electron konsisten di-harden (`sandbox/contextIsolation/nodeIntegration=false/webSecurity`), token auth di-hash SHA-256 + `timingSafeEqual`, parser argumen memakai `spawn`/`execFile` array (tanpa `shell:true`), sanitizer email memakai CSP defense-in-depth, renderer markdown membentuk token→JSX (bukan innerHTML) dengan `safeBrowserUrl` hanya http/https, dan runner migrasi transaksional + cek FK/integritas. **Tidak ditemukan bug Critical/High yang dapat dieksploitasi** pada area yang dipindai. Temuan yang ada bersifat **Low/Info**. Cakupan belum menyeluruh — lihat "Area tak terjangkau".

| Severity | Jumlah |
|----------|--------|
| critical | 0 |
| high     | 0 |
| medium   | 0 |
| low      | 4 |
| info     | 8 |

## Metode

- Inventaris: `git ls-files` (6.336 file), agregasi per top-dir untuk memetakan area.
- Memuat `bb-methodology` (mode engagement = **internal audit / code review**, bukan bug-bounty ofensif) → fokus pada bug nyata + hygiene sebagai konteks, bukan finding berdampak-palsu.
- Memilih file berdasar permukaan serang (trust boundary + jaringan + kripto + parsing), lalu membaca sumber + mencari pola (`webPreferences`, `child_process`, `innerHTML`, `authenticate`, `timingSafeEqual`, `TODO/FIXME/@ts-ignore`).
- Setiap kandidat diverifikasi dengan membaca konteks pemanggil sebelum dicatat. Banyak kandidat awal (innerHTML, exec) **diturunkan ke Info** setelah verifikasi menunjukkan mitigasi yang sah (lihat catatan keyakinan).
- Batas: pembacaan penuh ~30 file; sisanya dipetakan via grep/pola, bukan dibaca baris-per-baris.

## Temuan

### [BUG-001] Konfigurasi lingkungan spesifik ter-commit ke `docker/compose.yaml`
- **Severity:** low
- **Keyakinan:** tinggi
- **Lokasi:** `docker/compose.yaml:9-19`
- **Bukti:**
  ```yaml
  environment:
    OPENBOT_AUTH_API_URL: https://api.openbot.run
    OPENBOT_REMOTE_SIGNAL_URL: wss://signal.openbot.run/v1/signal
    HADAM_CUSTOM_PROVIDER_BASE_URL: http://192.168.0.251:20129/v1
    HADAM_CUSTOM_PROVIDER_KEY: ${HADAM_CUSTOM_PROVIDER_KEY:-}
    HADAM_CUSTOM_PROVIDER_MODELS: FreeH,Ernie
  ```
- **Dampak:** Alamat LAN privat (`192.168.0.251:20129`), id/nama provider kustom, dan model default milik satu instalasi pribadi ter-commit ke VCS. Bukan kebocoran secret (key lewat env, default kosong), tetapi menimbulkan kebocoran topologi jaringan internal dan masalah portabilitas/reproducibility bagi kontributor lain. `http://` (bukan https) ke provider internal juga kurang ideal bila dipakai di luar LAN.
- **Arah perbaikan:** Pindahkan nilai lingkungan-spesifik ke `.env` (sudah di-gitignore) atau `compose.override.yaml`; sisakan contoh generik/placeholder di `compose.yaml` yang ter-commit.

### [BUG-002] `commandWords()` dapat memecah path browser berspasi secara keliru
- **Severity:** low
- **Keyakinan:** sedang
- **Lokasi:** `src/main/external-link-opener.ts:103-110, 208-217`
- **Bukti:**
  ```ts
  function commandWords(command: string): string[] {
    if (existsSync(command)) return [command];
    return Array.from(command.matchAll(/"([^"]*)"|[^\s"]+/g), (match) => match[1] ?? match[0]);
  }
  ...
  const [program = path, ...options] = commandWords(path);
  return startProgram(program, [...options, page], platform === "linux");
  ```
- **Dampak:** Memakai `spawn`/`startProgram` dengan `shell:false` (aman dari injeksi). Namun bila path browser yang dikonfigurasi pengguna mengandung spasi **dan** tidak persis ada verbatim (mis. varian path `C:\Program Files\...\chrome.exe` yang teksnya sedikit berbeda), `commandWords` memecahnya menjadi program+argumen yang salah → link gagal dibuka di browser pilihan (edge case fungsional, bukan keamanan).
- **Arah perbaikan:** Perlakukan nilai konfigurasi sebagai satu path program (jangan di-split) kecuali format "program + args" didokumentasikan eksplisit; atau validasi/gate dengan skema yang jelas.

### [BUG-003] Patching global `DatabaseSync.prototype` pada perf-probes
- **Severity:** low
- **Keyakinan:** sedang
- **Lokasi:** `src/main/perf-probes-install.ts:114-150`
- **Bukti:**
  ```ts
  function patchDatabase(): void {
    DatabaseSync.prototype.prepare = function prepare(this: DatabaseSync, sql: string) { ... };
    const originalExec = DatabaseSync.prototype.exec;
    DatabaseSync.prototype.exec = function exec(this: DatabaseSync, sql: string) { ... };
    for (const method of ["run", "get", "all", "iterate"] as const) { ... }
  }
  ```
- **Dampak:** Memodifikasi prototype global `node:sqlite` untuk mengumpulkan metrik. Bila modul ini aktif di produksi, setiap query SQLite melewati wrapper (overhead + permukaan kegagalan baru bila `original.apply` melempar di jalur terukur). Tampaknya diagnostik/dev-only, tetapi tidak ada gate yang terlihat di file ini yang membuktikannya non-produksi.
- **Arah perbaikan:** Pastikan pemasangan probe di-gate ke mode dev/diagnostik eksplisit (env/flag) dan didokumentasikan; pertimbangkan instrumentasi non-global bila memungkinkan.

### [BUG-004] `innerHTML` pada rendering KaTeX (informasi — terverifikasi aman)
- **Severity:** info
- **Keyakinan:** tinggi
- **Lokasi:** `packages/ui/src/features/conversation/MathFormula.tsx:28, 61, 64`
- **Bukti:**
  ```ts
  html = engine.renderToString(tex, { displayMode: display, throwOnError: true, trust: false, strict: "ignore" });
  ...
  fallback={<span ... dir="ltr" innerHTML={value()} />}
  ```
- **Dampak:** Tidak ada. `trust: false` menonaktifkan `\href`/`\htmlClass`/makro berbahaya pada KaTeX; keluaran aman disuntikkan. Dicatat sebagai Info untuk menegaskan sink `innerHTML` telah ditinjau.
- **Arah perbaikan:** Tidak perlu. Pertahankan `trust: false` bila KaTeX di-upgrade.

### [BUG-005] Sanitizer HTML email + CSP defense-in-depth (informasi — terverifikasi aman)
- **Severity:** info
- **Keyakinan:** tinggi
- **Lokasi:** `packages/ui/src/features/email/email-html.ts:8-117, 128-151`
- **Bukti:**
  ```ts
  const DROPPED_ELEMENTS = ["script","noscript","template","iframe",...,"svg","math",...].join(",");
  ...
  if (name.startsWith("on") || DROPPED_ATTRIBUTES.has(name)) element.removeAttribute(attribute.name);
  ...
  "default-src 'none'", `img-src data:${showRemote ? " https:" : ""}`, "style-src 'unsafe-inline'", ...
  ```
- **Dampak:** Tidak ada yang terkonfirmasi. Sanitizer membuang elemen/atribut berbahaya, membatasi `href/src` ke `https?|mailto`, dan dokumen hasil dibungkus CSP `default-src 'none'` sehingga script/mXSS yang lolos tetap terblokir. Dicatat sebagai Info (sink `innerHTML` + defense-in-depth positif).
- **Arah perbaikan:** Tidak perlu; pertahankan CSP saat memodifikasi.

### [BUG-006] `innerHTML` pada element-picker (informasi — terverifikasi aman)
- **Severity:** info
- **Keyakinan:** sedang
- **Lokasi:** `src/backend/browser-element-picker.ts:148-152`
- **Bukti:**
  ```ts
  const icon = (name) => {
    const span = document.createElement("span");
    span.className = "icon";
    span.innerHTML = ICONS[name];
    return span;
  };
  ```
- **Dampak:** Tidak ada. `ICONS[name]` berasal dari peta ikon statis internal, bukan input pengguna/jaringan. Dicatat sebagai Info.
- **Arah perbaikan:** Tidak perlu; pastikan `name` selalu dari set tetap.

### [BUG-007] Server loopback & callback memvalidasi Host/Origin (informasi — positif)
- **Severity:** info
- **Keyakinan:** tinggi
- **Lokasi:** `src/main/routine-feed-server.ts:188-219`, `src/main/automation-server.ts:194-199`, `src/main/loopback-callback-server.ts:96-145`, `src/main/listen-loopback.ts:16-28`
- **Bukti:**
  ```ts
  if ((host !== `127.0.0.1:${this.#port}` && host !== `localhost:${this.#port}`) || request.headers.origin) {
    return sendText(response, 403, "Forbidden");
  }
  ...
  return this.#token.length > 0 && value.length === this.#token.length && timingSafeEqual(value, this.#token);
  ```
- **Dampak:** Tidak ada. Binding ke `127.0.0.1`, penolakan `Origin`, pemeriksaan Host eksak (anti DNS-rebinding), token 32-byte acak + `timingSafeEqual`. Dicatat sebagai konfirmasi positif.
- **Arah perbaikan:** Tidak perlu.

## Lanjutan — area yang tadinya tak terjangkau

Pada pass kedua ini, area prioritas yang sebelumnya belum dibaca kini dipindai. Hasilnya memperkuat kesimpulan: tidak ada bug baru yang serius. Detail temuan baru + konfirmasi positif:

### [BUG-008] Default alamat LAN privat di-hardcode sebagai fallback sumber (headless)
- **Severity:** low
- **Keyakinan:** tinggi
- **Lokasi:** `src/headless/server-main.ts:77` (dan sejalan dengan `docker/compose.yaml:17`)
- **Bukti:**
  ```ts
  const baseUrl = process.env.HADAM_CUSTOM_PROVIDER_BASE_URL?.trim() || "http://192.168.0.251:20129/v1";
  ```
- **Dampak:** Bila env tidak diset, server headless (termasuk image Docker) mencoba provider di alamat LAN privat `192.168.0.251:20129` dan `fetchCustomModels()` memanggilnya (5s timeout) saat start. Bukan kebocoran secret, tetapi default yang tidak portabel dan membocorkan topologi jaringan internal; di lingkungan lain akan gagal senyap (di-catch → placeholder "Default").
- **Arah perbaikan:** Ganti default dengan nilai netral/placeholder (mis. kosong → lewati seed) dan wajibkan konfigurasi eksplisit via env.

### [BUG-009] Otorisasi tulis team-api ter-gate; GET terbuka untuk member (informasi)
- **Severity:** info
- **Keyakinan:** sedang
- **Lokasi:** `src/main/team-api/route-agents.ts:257-340` (mis. `requireAgentLevel` di 261-262, `agentWriteLevel` 423-426, DELETE admin 292-294)
- **Bukti:**
  ```ts
  if (method !== "GET" && !(method === "DELETE" && !action))
    requireAgentLevel(context, agentId, agentWriteLevel(action));
  ...
  if (method === "DELETE" && !action) {
    if (!canAdministerServer(member.role)) throw new HttpError(403, ...);
  ```
- **Dampak:** Operasi tulis memeriksa level akses agen (`view`/`chat`/`manage`); DELETE butuh peran admin. **GET tidak** melewati `requireAgentLevel` sehingga member yang `agentLevel === "none"` terhadap suatu agen tetap dapat membaca `usage`/`skills`/conversation (kecuali agen tersembunyi via `hiddenAgentIds`). Tampaknya keputusan desain (kolaborasi tim), tetapi worth dikonfirmasi: bila `none` seharusnya berarti "tidak dapat melihat apa pun", ini adalah celah baca (IDOR ringan).
- **Arah perbaikan:** Konfirmasi model akses; bila `none` harus menutup baca, tambahkan `requireAgentLevel(..., "view")` pada cabang GET yang membaca data per-agen.

### [BUG-010] Renderer markdown aman dari XSS (informasi — terverifikasi)
- **Severity:** info
- **Keyakinan:** tinggi
- **Lokasi:** `packages/ui/src/features/conversation/MarkdownMessageText.tsx:478-483, 805-806, 729-804`; `RichMessageText.tsx:522-525`
- **Bukti:**
  ```tsx
  case "html": return (<span class="message-markdown-raw-html" dir="ltr">{token.raw}</span>);
  ...
  const url = safeBrowserUrl(token.href); // hanya http/https
  ```
- **Dampak:** Tidak ada. marked hanya dipakai untuk tokenisasi; tiap token dirender sebagai JSX (text node ter-escape SolidJS). Token `html` dirender sebagai teks, bukan `innerHTML`. URL link/gambar lewat `safeBrowserUrl` yang hanya mengizinkan `http:`/`https:` (memblokir `javascript:`/`data:`/`file:`). XSS-safe.
- **Arah perbaikan:** Tidak perlu; pertahankan pola token→JSX saat menambah jenis token.

### [BUG-011] Composer `insertHTML` hanya menyisipkan konten ter-escape (informasi)
- **Severity:** info
- **Keyakinan:** tinggi
- **Lokasi:** `packages/ui/src/features/conversation/composer-dom.ts:110-115, 158-171`
- **Bukti:**
  ```ts
  const escaped = document.createElement("div");
  escaped.textContent = text;
  ...
  return runEditCommand("insertHTML", escaped.innerHTML + trailingLine);
  ```
- **Dampak:** Tidak ada. `escaped.innerHTML` berasal dari `textContent` (ter-escape); `content.innerHTML` dibangun dari text node + elemen tepercaya. Tidak ada jalur input→HTML mentah.
- **Arah perbaikan:** Tidak perlu.

### [BUG-012] Runner migrasi SQLite transaksional + cek FK/integritas (informasi — positif)
- **Severity:** info
- **Keyakinan:** tinggi
- **Lokasi:** `src/backend/openbot-database-schema.ts:128-191`; `migrations/migration.ts`
- **Bukti:**
  ```ts
  return withTransaction(db, () => {
    migration.up(db, appliedAt);
    db.prepare("INSERT INTO schema_migrations(version, applied_at) VALUES (?, ?)").run(migration.version, appliedAt);
    return assertForeignKeys(db, violationsBefore);
  });
  ...
  } finally { if (migration.disableForeignKeys) db.exec("PRAGMA foreign_keys = ON"); }
  ```
- **Dampak:** Tidak ada. Tiap migrasi + marker dalam satu transaksi; FK violation baru → rollback; `foreign_keys` dipulihkan di `finally`; `quick_check` pasca-migrasi; validasi versi kontigu/hilang/lebih-baru. Sesuai aturan `src/backend/AGENTS.md`.
- **Arah perbaikan:** Tidak perlu.

### [BUG-013] Penandatanganan NEAR WebAuthn kuat (informasi — positif)
- **Severity:** info
- **Keyakinan:** tinggi
- **Lokasi:** `src/main/near-wallet-signing.ts:122-144, 262-271, 382-386`
- **Bukti:**
  ```ts
  if (clientData.type !== "webauthn.get" || clientData.challenge !== challenge || clientData.origin !== owner.origin) throw ...
  if (!verify("sha256", signed, key, Buffer.from(credential.response.signature, "base64url"))) throw ...
  return a.length === b.length && timingSafeEqual(a, b); // nonce
  ```
- **Dampak:** Tidak ada. Verifikasi tanda tangan P-256 atas `authenticatorData || sha256(clientDataJSON)`, cek tipe/challenge/origin/RP-ID hash, flag user-present/verified, dan perbandingan nonce timing-safe. Server loopback hanya menerima GET dengan nonce cocok.
- **Arah perbaikan:** Tidak perlu.

## Area dipindai

Dibaca penuh / dianalisis baris-per-baris (pass 1 + lanjutan):
- `package.json`, `docker/Dockerfile`, `docker/compose.yaml`, `.dockerignore`, `.gitignore`
- Trust boundary: `src/main/content-security-policy.ts`, `trusted-renderer.ts`, `renderer-permissions.ts`, `trusted-ipc.ts`, `main-window.ts` (webPreferences via grep), `session-configuration` (referensi)
- Kripto/secret: `src/main/secret-storage-cipher.ts`, `team-store.ts` (auth/token hashing), `webhook-security.ts`
- Jaringan/server: `team-api-server.ts` (auth flow, bearer), `team-api/request-context.ts`, `request-helpers.ts` (bearer), `listen-loopback.ts`, `loopback-callback-server.ts`, `routine-feed-server.ts`, `automation-server.ts`, `file-response.ts`
- Proses: `process-launcher.ts`, `external-link-opener.ts`, `local-servers/local-servers.ts` (spawn), `perf-probes-install.ts`
- UI/render: `packages/ui/.../MathFormula.tsx`, `packages/ui/.../email/email-html.ts`, `src/backend/browser-element-picker.ts`
- Supply-chain: `provider-runtime-releases.ts` (digest SHA-256), `windows-update-signature.ts` (Authenticode + publisher match)
- Pola menyeluruh (grep): `webPreferences`, `child_process`/`shell:true`, `innerHTML`, `TODO/FIXME/@ts-ignore`, `authenticate/timingSafeEqual`
- Lanjutan (pass 2): `src/main/team-api/route-agents.ts`, `packages/ui/.../MarkdownMessageText.tsx`, `packages/ui/.../RichMessageText.tsx` (safeBrowserUrl), `packages/ui/.../composer-dom.ts`, `src/backend/openbot-database-schema.ts`, `src/backend/migrations/migration.ts` + `registry.ts` (daftar 0008–0073), `src/headless/server-main.ts`, `src/main/near-wallet-signing.ts`

## Area tak terjangkau

Jujur: audit ini **tidak** membaca seluruh 6.336 file. Setelah pass lanjutan, gap menyusut tetapi masih ada:
- **Sisa `src/main/team-api/route-*.ts` (~195 file lain)** — hanya `route-agents.ts` yang ditelusuri; rute browser/files/direct/screen/routines/email/whatsapp belum diperiksa satu per satu (potensi IDOR/broken access control pada rute yang memproses objek milik member lain).
- **Sisa `src/backend` (controller database, provider client, `agent-service`, `database/*` selain runner migrasi)** — belum dibaca baris-per-baris; `migrations/*` hanya diperiksa runner + daftar, bukan isi tiap migrasi (mis. 0064/0065 data-rewrite pada tabel besar).
- **`packages/ui` (963 file) & `packages/i18n` (1.959 file)** — baru renderer pesan + composer yang diperiksa; komponen/preview lain belum.
- **`packages/contracts` (639), `packages/whatsapp` (204), `packages/charts`, `scripts/*`** — tidak dipindai.
- **Docker runtime & dependency** — image tidak dibangun/dijalankan; `bun audit`/SAST/CodeQL tidak dijalankan (read-only, tanpa eksekusi berat).
- **Skill extended** (`hunt-idor`, `hunt-cicd`, `hunt-deserialization`, dll.) hanya checklist mental; tidak ada uji dinamis/offensif (sesuai mode audit read-only).
- **Area ofensif/recon/enterprise** sengaja dilewati (di luar subset defensif MANIFEST).

## Tindak lanjut

1. **Prioritas rendah** — tidak ada blocker keamanan pada area yang dipindai (termasuk lanjutan). Kerjakan higiene: BUG-001 (config lingkungan dari `compose.yaml`) dan BUG-008 (default IP LAN di `server-main.ts`).
2. **Audit lanjutan yang disarankan (karena cakupan, bukan karena temuan):**
   - Sisa rute `team-api/route-*.ts` (browser/files/direct/screen/email/whatsapp) → IDOR/broken access control; konfirmasi apakah GET per-agen harus ter-gate (BUG-009).
   - Isi migrasi data-rewrite tabel besar (`migrations/0064`, `0065`) + controller `database/*`.
   - Komponen `packages/ui` lain (preview, attachments) & `packages/whatsapp`.
   - Jalankan SAST/dependency audit (`bun audit`, CodeQL) di lingkungan yang mengizinkan eksekusi.
3. **Konfirmasi gate** untuk BUG-003 (perf-probes) dan BUG-002 (format path browser) sesuai dokumentasi.
4. **Refresh toolkit:** bila skill kurang memadai, jalankan `/merge-skill` lalu ulangi `/bot-bug`.