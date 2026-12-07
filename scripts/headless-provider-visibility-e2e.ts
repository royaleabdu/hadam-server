// M-10 e2e: legacyProviderView/hiddenAgentView tidak boleh throw untuk undefined.
// Sebelum fix: JSON.parse(JSON.stringify(undefined)) -> SyntaxError (akar 500 encode F-005).
// Jalankan: bun scripts/headless-provider-visibility-e2e.ts
import { hiddenAgentView, legacyProviderView } from "../src/main/team-api/provider-visibility";

function main(): void {
  const hidden = new Set<string>();
  let legacyUndefined: unknown;
  let hiddenUndefined: unknown;
  try { legacyUndefined = legacyProviderView(undefined, hidden); } catch (error) { legacyUndefined = `THREW: ${error instanceof Error ? error.message : String(error)}`; }
  try { hiddenUndefined = hiddenAgentView(undefined, hidden, 8); } catch (error) { hiddenUndefined = `THREW: ${error instanceof Error ? error.message : String(error)}`; }
  console.log(`LEGACY_UNDEFINED ${JSON.stringify(legacyUndefined)}`);
  console.log(`HIDDEN_UNDEFINED ${JSON.stringify(hiddenUndefined)}`);

  // Nilai normal tetap diproyeksikan seperti sebelumnya (tak ada regresi bentuk).
  const sample = { agents: [{ id: "a1", provider: "opencode" }], count: 1 };
  const projected = hiddenAgentView(sample, new Set<string>(), 8) as { agents?: { id?: string }[]; count?: number };
  console.log(`PROJECTED_COUNT ${projected.count}`);
  console.log(`PROJECTED_AGENTS ${projected.agents?.length}`);

  const ok = legacyUndefined === null && hiddenUndefined === null && projected.count === 1 && projected.agents?.length === 1;
  console.log(ok ? "HEADLESS_PROVIDER_VISIBILITY_OK" : "HEADLESS_PROVIDER_VISIBILITY_UNEXPECTED");
  process.exit(ok ? 0 : 1);
}

main();
