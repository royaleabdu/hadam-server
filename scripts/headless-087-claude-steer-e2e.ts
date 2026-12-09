// Regression e2e for cherry-pick 0.87 Fase 2 slice 1: Claude steer.
// Source-level proof (upstream stand-in e2e needs a POSIX shebang executable,
// which Windows spawn cannot run): proves the old behavior is gone and the
// new behavior is wired. Plus a runtime check that ClaudeAgentClient loads.
import { readFileSync } from "node:fs";

const src = readFileSync("src/backend/claude-client.ts", "utf8");
const results: string[] = [];
const check = (name: string, ok: boolean) => {
  results.push(`${name} ${ok ? "ok=true" : "ok=false"}`);
  if (!ok) throw new Error(`${name} FAILED`);
};

check("NO_STOPS_RUNNING_TOOLS", !src.includes("stopsRunningTools"));
check("NO_PRIORITY_NOW_ON_TOOLCALLS", !src.includes('stopsRunningTools ? { priority: "now"'));
check("BACKGROUND_BEFORE_STEER", src.includes("#backgroundForegroundSubagents") && src.includes("yield* this.#backgroundForegroundSubagents(runtime, movingTurn)"));
check("STEER_SEMAPHORE", src.includes("steers: Semaphore.makeUnsafe(1)") && src.includes("runtime.steers.withPermit"));
check("HELD_ON_REPLY", src.includes("turn.heldSteers.push(steer)") && src.includes('turn.modelStep === "reply"'));
check("NOW_ONLY_WHILE_WORKING", src.includes('interrupts && turn.modelStep === "working"'));
check("CUT_REPLY_TRACKED", src.includes('continuesCutReply = stopReason === "max_tokens"'));
check("HELD_RELEASED_AT_COMPLETE", src.includes("if (processEnds) turn.heldSteers.length = 0") && src.includes("this.#releaseHeldSteers(runtime, false)"));
check("QUERY_BACKGROUND_TASKS", src.includes("backgroundTasks?(toolUseId?: string): Promise<boolean>"));

const { ClaudeAgentClient } = await import("../src/backend/claude-client.ts");
check("CLIENT_LOADS", typeof ClaudeAgentClient === "function");

console.log(results.join("\n"));
console.log("HEADLESS_087_CLAUDE_STEER_OK");
