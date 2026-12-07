import { join } from "node:path";
import { Effect } from "effect";
import { ProviderRuntimeManager, providerRuntimeRoot } from "../src/main/provider-runtime-manager";
import { e2eDataDir } from "./e2e-data-dir";

async function main(): Promise<void> {
  const dataDir = await e2eDataDir("hadam-provider-runtimes-");
  const root = providerRuntimeRoot({ appData: dataDir, userDataOverride: "" });
  const runtimes = new ProviderRuntimeManager({
    root,
    downloadRoot: join(dataDir, "provider-runtimes", ".downloads"),
  });
  const snapshot = await Effect.runPromise(runtimes.initialize());
  const providers = Array.isArray(snapshot.providers) ? snapshot.providers.length : 0;
  console.log(`RUNTIME_ROOT ${root}`);
  console.log(`RUNTIME_PROVIDERS ${providers}`);
  await Effect.runPromise(runtimes.stop());
  console.log("PROVIDER_RUNTIMES_OK");
  process.exit(0);
}

main().catch((error) => {
  console.error("PROVIDER_RUNTIMES_FAIL", error);
  process.exit(1);
});