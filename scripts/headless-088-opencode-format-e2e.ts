import assert from "node:assert/strict";
import { openCodeConfigEnv, type CustomProviderConfig } from "../src/backend/opencode-config";

const report: Record<string, unknown> = {};
const check = (name: string, ok: boolean, detail?: string) => {
  report[name] = ok;
  console.log(`${name} ok=${ok}${detail ? ` ${detail}` : ""}`);
  if (!ok) throw new Error(name);
};

const provider = (id: string, name: string, baseUrl: string): CustomProviderConfig => ({
  id,
  name,
  baseUrl,
  apiKey: "test-key",
  headers: [],
  models: [{ id: "MiniMax-M3", name: "MiniMax M3" }],
});

try {
  // A custom provider whose ID collides with a built-in (e.g. minimax): OpenCode
  // merges it into the catalog entry, and a model that exists in the catalog
  // keeps the catalog package — so the provider-level npm gets ignored and the
  // request goes out in the wrong format (Anthropic /messages → 404).
  // The fix stamps provider.npm on every custom model entry.
  const env = openCodeConfigEnv({}, () => [provider("minimax", "MiniMax (custom)", "https://api.example.com/v1")], null);
  const parsed = JSON.parse(env.OPENCODE_CONFIG_CONTENT ?? "{}") as {
    provider?: Record<string, { npm?: string; models?: Record<string, { provider?: { npm?: string } }> }>;
  };
  const minimax = parsed.provider?.["minimax"];
  assert.ok(minimax, "minimax provider entry exists");
  check("MODEL_KEY_IS_BARE_ID", "MiniMax-M3" in (minimax.models ?? {}));
  check(
    "MODEL_HAS_PROVIDER_NPM",
    minimax.models?.["MiniMax-M3"]?.provider?.npm === "@ai-sdk/openai-compatible",
    `npm=${minimax.models?.["MiniMax-M3"]?.provider?.npm}`,
  );
  check("PROVIDER_NPM_UNCHANGED", minimax.npm === "@ai-sdk/openai-compatible");

  // Anthropic-format providers stamp their own package, not the compatible one.
  const anthropicEnv = openCodeConfigEnv(
    {},
    () => [provider("claude-custom", "Claude Custom", "https://api.anthropic.com")],
    null,
  );
  const anthropic = (
    JSON.parse(anthropicEnv.OPENCODE_CONFIG_CONTENT ?? "{}") as {
      provider?: Record<string, { npm?: string; models?: Record<string, { provider?: { npm?: string } }> }>;
    }
  ).provider?.["claude-custom"];
  check(
    "ANTHROPIC_MODEL_NPM",
    anthropic?.models?.["MiniMax-M3"]?.provider?.npm === "@ai-sdk/anthropic",
    `npm=${anthropic?.npm}`,
  );

  // Azure Responses providers stamp the OpenAI package.
  const azureEnv = openCodeConfigEnv(
    {},
    () => [provider("azure-custom", "Azure", "https://example.openai.azure.com/openai/v1")],
    null,
  );
  const azure = (
    JSON.parse(azureEnv.OPENCODE_CONFIG_CONTENT ?? "{}") as {
      provider?: Record<string, { npm?: string; models?: Record<string, { provider?: { npm?: string } }> }>;
    }
  ).provider?.["azure-custom"];
  check(
    "AZURE_MODEL_NPM",
    azure?.models?.["MiniMax-M3"]?.provider?.npm === "@ai-sdk/openai",
    `npm=${azure?.npm}`,
  );

  console.log("HEADLESS_088_OPENCODE_FORMAT_OK");
  process.exit(0);
} catch (error) {
  console.error("HEADLESS_088_OPENCODE_FORMAT_FAIL", error instanceof Error ? error.message : String(error));
  process.exit(1);
}
