// Regresi provider Vercel: provider key-only "vercel" harus terdaftar end-to-end
// (kontrak descriptor + driver Pi + extension gateway + pemetaan env katalog)
// agar muncul di daftar "Other providers" APK dan bisa dihubungkan dengan API key.
// Tidak membutuhkan kunci asli: extension dibuat dengan kunci dummy dan isinya
// diperiksa; tidak ada panggilan jaringan ke gateway.
// Jalankan: bun scripts/headless-vercel-provider-e2e.ts
import { readFile } from "node:fs/promises";
import { Effect } from "effect";
import {
  AGENT_PROVIDERS,
  KEY_ONLY_PROVIDERS,
  LOCAL_ONLY_PROVIDERS,
  agentProviderDescriptor,
  isKeyOnlyProvider,
} from "@openbot/contracts/agent-providers";
import { CONTEXT_COMPACTION_SIZE_PROVIDERS } from "@openbot/contracts/ipc";
import { createPiKeyExtension } from "../src/backend/pi-key-providers";
import { BUILT_IN_PROVIDER_DRIVERS } from "../src/backend/provider-drivers";

async function main(): Promise<void> {
  const checks: string[] = [];
  const assert = (label: string, ok: boolean) => {
    checks.push(`${label}=${ok}`);
    if (!ok) throw new Error(`Check failed: ${label}.`);
  };

  assert("IN_AGENT_PROVIDERS", (AGENT_PROVIDERS as readonly string[]).includes("vercel"));
  assert("IS_KEY_ONLY", isKeyOnlyProvider("vercel"));
  assert("IN_KEY_ONLY_LIST", (KEY_ONLY_PROVIDERS as readonly string[]).includes("vercel"));
  assert("IN_LOCAL_ONLY", (LOCAL_ONLY_PROVIDERS as readonly string[]).includes("vercel"));
  assert("IN_COMPACTION_PROVIDERS", (CONTEXT_COMPACTION_SIZE_PROVIDERS as readonly string[]).includes("vercel"));

  const descriptor = agentProviderDescriptor("vercel");
  assert("DISPLAY_NAME", descriptor.displayName === "Vercel");
  assert("AUTH_KIND", descriptor.authKind === "vercel");
  assert("CLI_VIA_PI", descriptor.cliName === "Pi CLI");

  const driver = BUILT_IN_PROVIDER_DRIVERS.find((entry) => entry.id === "vercel");
  assert("DRIVER_EXISTS", driver !== undefined);
  assert("DRIVER_VIA_PI", driver?.cliProvider === "pi");
  const authState = driver?.authState(undefined);
  assert("DRIVER_AUTH_KIND", authState?.kind === "vercel");

  const extension = await Effect.runPromise(createPiKeyExtension("vercel", "dummy-vercel-key-for-e2e"));
  try {
    const source = await readFile(extension.path, "utf8");
    assert("EXT_GATEWAY_URL", source.includes("https://ai-gateway.vercel.sh/v1"));
    assert("EXT_PROVIDER_NAME", source.includes('registerProvider("vercel"'));
    assert("EXT_BEARER", source.includes('Authorization: "Bearer "'));
    assert("EXT_OPENAI_API", source.includes('"openai-completions"'));
    assert("EXT_ENV_VAR", extension.environment.OPENBOT_PI_VERCEL_API_KEY === "dummy-vercel-key-for-e2e");
    assert("EXT_SECRET_TRACKED", extension.secrets.includes("dummy-vercel-key-for-e2e"));
  } finally {
    await Effect.runPromise(extension.close());
  }

  console.log(checks.join(" "));
  console.log("HEADLESS_VERCEL_PROVIDER_OK");
}

main().catch((error) => {
  console.error("HEADLESS_VERCEL_PROVIDER_FAIL", error);
  process.exit(1);
});
