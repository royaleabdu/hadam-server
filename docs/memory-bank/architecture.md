# Architecture

> Peta file penting. Diperbarui tiap langkah yang mengubah struktur. Belum ada kode (dokumen dulu).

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