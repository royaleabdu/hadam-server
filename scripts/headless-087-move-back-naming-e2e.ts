// Regression e2e for cherry-pick 0.87 Fase 2 slice 3:
// move-back to a re-listed model + thread naming by model.
import { readFileSync } from "node:fs";

const results: string[] = [];
const check = (name: string, ok: boolean, detail = "") => {
  results.push(`${name} ${ok ? "ok=true" : "ok=false"}${detail ? ` ${detail}` : ""}`);
  if (!ok) throw new Error(`${name} FAILED ${detail}`);
};

const endpoints = readFileSync("src/backend/agent/custom-endpoints.ts", "utf8");
check("MOVE_BACK_CAUSE", endpoints.includes('MODEL_REMOVED_RETURN_CAUSE = "model-removed"'));
check("MOVE_BACK_HOOK", endpoints.includes("moveOffRemovedModel("));
check("UNLISTED_CLEARED_ON_MOVE", endpoints.includes("this.#unlistedAtLastStart.delete(agentId)") && endpoints.includes("moveAgentsOffUnlistedModels(provider, twice, true)"));

const service = readFileSync("src/backend/agent-service.ts", "utf8");
check("RETURN_ON_RELIST", service.includes("#returnToListedModels(provider)") && service.includes("onModelsRelisted"));
check("RETURN_WHEN_LISTED_ARG", service.includes("returnWhenListed: AgentUsageLimitReturn | null = null") && service.includes("moveOffRemovedModel: (input, returnTo)"));
check("KEPT_RETURN_GUARD", service.includes("const keptReturn =") && service.includes("!this.#modelChoiceReady(previous.usageLimitReturn)"));
check("MODEL_LISTED_AGAIN_NOTE", service.includes('"model-listed-again"') && service.includes("status.agent.modelReturnedWhenListed"));
check("RETURN_CAUSE_BYPASSES_CONFIRM", service.includes("returnTo.cause === MODEL_REMOVED_RETURN_CAUSE || this.#usageLimits.returnConfirmed"));

const { sourceText } = await import("@openbot/i18n/source");
check("LISTED_AGAIN_TEXT", sourceText("status.agent.modelReturnedWhenListed", { model: "GPT-6.2" }) === "GPT-6.2 is available again. Switched back to it.");

const { AGENT_THREAD_NAMING_CAPABILITY, TEAM_CURRENT_CAPABILITIES } = await import(
  "@openbot/contracts/team-protocol/current"
);
check("NAMING_CAP", AGENT_THREAD_NAMING_CAPABILITY === "agent-thread-naming-v1" && TEAM_CURRENT_CAPABILITIES.includes(AGENT_THREAD_NAMING_CAPABILITY));

const { cleanThreadTitle, threadTitlePrompt, THREAD_TITLE_MARKER } = await import("../src/backend/agent/thread-title.ts");
check("TITLE_MARKER", THREAD_TITLE_MARKER === "OpenBot thread title" && threadTitlePrompt("fix the login bug").includes("OpenBot thread title"));
check("TITLE_CLEAN", cleanThreadTitle('"Fix login bug."') === "Fix login bug");
check("TITLE_CUT", (cleanThreadTitle("x".repeat(80)) ?? "").length <= 60);

const { agentTaskWire } = await import("../src/main/team-api/route-agent-tasks.ts");
const task: any = { id: "t1", hold: null, naming: true };
const withCap = agentTaskWire(task, new Set(["agent-thread-naming-v1"]));
check("WIRE_NAMING_WITH_CAP", withCap.naming === true);
const withoutCap = agentTaskWire(task, new Set());
check("WIRE_NAMING_WITHOUT_CAP", !("naming" in withoutCap));

console.log(results.join("\n"));
console.log("HEADLESS_087_MOVE_BACK_NAMING_OK");
