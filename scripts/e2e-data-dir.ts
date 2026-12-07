// Guard direktori data untuk e2e headless (audit M-12): e2e TIDAK BOLEH menyentuh
// data produksi. Aturan:
//  - Bila HADAM_DATA_DIR di-set, path itu dipakai hanya bila resolve-nya BUKAN direktori
//    produksi ("/data" atau turunannya) — selain itu throw sebelum DB dibuka.
//  - Bila tidak di-set, buat direktori temp baru via mkdtemp (tak pernah "/data").
//
// Dipakai script e2e headless yang sebelumnya default ke "/data". Path produksi
// dikenali secara platform-netral: resolve lalu bandingkan dengan "/data"
// (Linux/Docker) dan bentuk yang sama apa pun separator OS.
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";

const PRODUCTION_ROOT = resolve("/data");

function isProductionPath(path: string): boolean {
  const resolved = resolve(path);
  return resolved === PRODUCTION_ROOT || resolved.startsWith(PRODUCTION_ROOT + sep);
}

export async function e2eDataDir(prefix = "hadam-e2e-"): Promise<string> {
  const fromEnv = process.env.HADAM_DATA_DIR?.trim();
  if (fromEnv) {
    if (isProductionPath(fromEnv)) {
      throw new Error(
        `Refusing to run e2e against production data dir "${fromEnv}". ` +
          "Unset HADAM_DATA_DIR (a fresh temp dir will be used) or point it at a disposable test directory.",
      );
    }
    return resolve(fromEnv);
  }
  return mkdtemp(join(tmpdir(), prefix));
}
