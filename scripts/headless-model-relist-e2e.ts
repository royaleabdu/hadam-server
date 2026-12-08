// Regresi headless C7 (relistWhileRunning, 0.86): driver opencode dan pi harus
// membaca ulang daftar modelnya saat provider sedang jalan, agar model yang
// ditambahkan ke opencode.json/models.json muncul di picker tanpa restart.
// Bentuknya sejajar Codex/Copilot/Antigravity yang sudah punya flag yang sama.
// Jalankan: bun scripts/headless-model-relist-e2e.ts
import { Effect } from "effect";
import { ModelCatalog } from "../src/backend/agent/model-catalog";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { requireProviderDriver } from "../src/backend/provider-drivers";

const piFlag = requireProviderDriver("pi").catalog?.relistWhileRunning === true;
const opencodeFlag = requireProviderDriver("opencode").catalog?.relistWhileRunning === true;
const inceptionFlag = requireProviderDriver("inception").catalog?.relistWhileRunning === true;
console.log(`FLAGS pi=${piFlag} opencode=${opencodeFlag} inceptionUnchanged=${!inceptionFlag}`);

let models: string[] = ["first-model"];
const errors: unknown[] = [];
const fakeClient = {
  provider: "opencode",
  request: (method: string) =>
    method === "model/list"
      ? Effect.succeed({ data: models.map((id) => ({ model: id, displayName: id })) })
      : Effect.fail(new Error(`Unexpected ACP method: ${method}`)),
};
const catalog = new ModelCatalog({
  client: (candidate) => (candidate === "opencode" ? (fakeClient as never) : undefined),
  isSignedOut: () => false,
  requestTimeoutMs: 60_000,
  recordProviderError: (_provider, error) => errors.push(error),
  startSettingsChanged: () => Effect.void,
});

const listed = () =>
  catalog
    .list()
    .filter((model) => model.provider === "opencode")
    .map((model) => model.id);

await runCauseEffect(catalog.refresh());
const atStart = listed();
const startOk = atStart.some((id) => id === "local/first-model" || id.endsWith("first-model"));
console.log(`AT_START ${JSON.stringify(atStart)} ok=${startOk}`);

models = ["first-model", "added-model"];
await runCauseEffect(catalog.relist("opencode", { quiet: true }));
const afterReread = listed();
const rereadOk = afterReread.some((id) => id.endsWith("added-model"));
console.log(`AFTER_REREAD ${JSON.stringify(afterReread)} ok=${rereadOk}`);

// Reread yang gagal/kosong mempertahankan daftar terakhir (upstream: quiet).
models = [];
await runCauseEffect(catalog.relist("opencode", { quiet: true }));
const afterEmpty = listed();
const emptyKeepsList = afterEmpty.some((id) => id.endsWith("added-model"));
console.log(`EMPTY_REREAD_KEEPS_LIST ${emptyKeepsList} errors=${errors.length}`);

const ok = piFlag && opencodeFlag && !inceptionFlag && startOk && rereadOk && emptyKeepsList;
console.log(ok ? "HEADLESS_MODEL_RELIST_OK" : "HEADLESS_MODEL_RELIST_UNEXPECTED");
process.exit(ok ? 0 : 1);
