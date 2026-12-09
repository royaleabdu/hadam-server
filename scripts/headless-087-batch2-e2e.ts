// Regression e2e for cherry-pick 0.87 batch 2 (small backend):
// CAPTCHA self-solve guidance, skill revision refusal text, ACP skill-load
// counting, spaced model ids (Codex/Claude encode), unchanged backup model kept.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dataDir = mkdtempSync(join(tmpdir(), "hadam-087-batch2-"));
process.env.HADAM_DATA_DIR = dataDir;
process.env.HADAM_AUTO_APPROVE = "true";
delete process.env.HADAM_CUSTOM_PROVIDER_API_KEY;

const results: string[] = [];
const check = (name: string, ok: boolean, detail = "") => {
  results.push(`${name} ${ok ? "ok=true" : "ok=false"}${detail ? ` ${detail}` : ""}`);
  if (!ok) throw new Error(`${name} FAILED ${detail}`);
};

try {
  // --- CAPTCHA guidance text (upstream b612a0005) ---
  const { detectChallenge, describeChallenge } = await import("../src/backend/browser-challenge.ts");
  void detectChallenge;
  const challenge = describeChallenge({ kind: "interactive", vendor: "recaptcha" } as never, null, 0);
  check("CAPTCHA_NEEDS_USER", challenge.status === "needs-user");
  check("CAPTCHA_NEXT_SELF_SOLVE", challenge.next.includes("try to solve this security check yourself"));
  check("CAPTCHA_NEXT_NO_ACCOUNT_DATA", challenge.next.includes("Never type account data"));
  const clickOnce = describeChallenge({ kind: "interactive", vendor: "recaptcha", checkbox: { kind: "point", x: 1, y: 2 } } as never, null, 0, false, { kind: "point", x: 1, y: 2 } as never);
  check("CAPTCHA_CLICK_ONCE", clickOnce.status === "click-once" && clickOnce.next.includes("next snapshot says what to do"));

  const { BROWSER_TOOL_DEFINITIONS } = await import("../src/backend/browser-tools.ts");
  const submitSecret = BROWSER_TOOL_DEFINITIONS.find((t: any) => t.name === "submit_secret");
  check("SUBMIT_SECRET_NO_CAPTCHA", submitSecret !== undefined && !submitSecret.description.includes(", CAPTCHA,"));
  const takeover = BROWSER_TOOL_DEFINITIONS.find((t: any) => t.name === "request_takeover");
  check("TAKEOVER_UNSOLVED_CAPTCHA", takeover !== undefined && takeover.description.includes("unsolved CAPTCHA"));

  // --- skill revision refusal (upstream e63ae42a5) ---
  const enSkill = await import("@openbot/i18n/messages/en/error/skill.ts").catch(() => null);
  void enSkill;
  const { sourceText } = await import("@openbot/i18n/source");
  const ahead = sourceText("error.skill.localRevisionAhead", { revision: "9", latest: "3" });
  check("SKILL_REV_AHEAD", ahead.includes("does not exist yet") && ahead.includes("9") && ahead.includes("3"), ahead);
  const changed = sourceText("error.skill.localRevisionChanged", { revision: "1", latest: "3" });
  check("SKILL_REV_CHANGED", changed.includes("changed after revision 1") && changed.includes("3"), changed);
  const { LOCAL_SKILL_TOOL_DEFINITIONS } = await import("../src/backend/agent/skill-tools.ts");
  const revise = LOCAL_SKILL_TOOL_DEFINITIONS.find((t: any) => t.name === "revise_skill");
  check("REVISE_DESC", revise !== undefined && revise.description.includes("the version you read"));

  // --- ACP skill loads (upstream 12779ebe5) ---
  const { skillLoads } = await import("../src/backend/agent/skill-loads.ts");
  const acpItem = {
    type: "toolCall",
    name: "shell",
    toolKind: "execute",
    arguments: { command: "cat ~/.openbot/skills/my-skill/SKILL.md" },
  };
  const loads = skillLoads(acpItem, []);
  check("ACP_SKILL_LOAD", loads.some((l: any) => l.skill === "my-skill"), JSON.stringify(loads));
  const bashItem = { type: "commandExecution", name: "Bash", command: "cat skills/other-skill/SKILL.md" };
  const loads2 = skillLoads(bashItem, []);
  check("BASH_SKILL_LOAD", loads2.some((l: any) => l.skill === "other-skill"), JSON.stringify(loads2));

  // --- spaced model ids (upstream daeb5071d) ---
  const { encodedAfterProvider, listedModelValue } = await import("../src/backend/encoded-model-id.ts");
  const spaced = "cbcx/GPT-6.2 Astra";
  const encoded = encodedAfterProvider(spaced);
  check("SPACED_ENCODED", encoded.startsWith("cbcx/b64:") && encoded !== spaced, encoded);
  check("SPACED_DECODE_ROUNDTRIP", listedModelValue(encoded) === spaced);
  check("PLAIN_UNCHANGED", listedModelValue("gpt-5") === "gpt-5");
  check("CUSTOM_PLAIN_KEPT", listedModelValue("ep/b64:test") === "ep/b64:test");

  // --- unchanged backup model kept (upstream c2a51e5f3) ---
  const { requestedBackupModels } = await import("../src/backend/agent/model-tools.ts");
  const modelsOf = () => [{ id: "listed-model", provider: "opencode", displayName: "Listed" }] as never[];
  const accounts = () => null as never;
  const own = { provider: "opencode", model: "own-model" } as never;
  const statuses = [] as never[];
  const saved = { automatic: false, order: [{ provider: "opencode", model: "gone-model" }] } as never;
  const request = { automatic: false, order: [{ provider: "opencode", model: "gone-model" }] } as never;
  const kept = requestedBackupModels(request, modelsOf as never, accounts as never, own, statuses as never, saved);
  check("BACKUP_UNCHANGED_KEPT", kept?.order[0]?.model === "gone-model", JSON.stringify(kept));
  let refusedNew = false;
  try {
    requestedBackupModels(
      { automatic: false, order: [{ provider: "opencode", model: "brand-new" }] } as never,
      modelsOf as never,
      accounts as never,
      own,
      statuses as never,
      saved,
    );
  } catch {
    refusedNew = true;
  }
  check("BACKUP_NEW_REFUSED", refusedNew);

  console.log(results.join("\n"));
  console.log("HEADLESS_087_BATCH2_OK");
} finally {
  rmSync(dataDir, { recursive: true, force: true });
}
