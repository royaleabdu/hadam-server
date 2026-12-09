// Regression e2e for cherry-pick 0.87 Fase 3 slice 2: server-recap (Your Year).
// Proves: capability + codecs registered V10, readServerRecaps counts seeded
// messages/turns/tokens per person (hidden agents excluded), decode round-trip,
// and the Team API route serves POST /v1/recap with protocol-10 capability gate.
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { Effect } from "effect";
import { OpenBotDatabase } from "../src/backend/openbot-database";
import { AgentStore } from "../src/backend/agent-store";
import { MailboxStore } from "../src/backend/mailbox-store";
import { AgentService } from "../src/backend/agent-service";
import { TeamStore, TEAM_STORE_FILE } from "../src/main/team-store";
import { TeamApiServer } from "../src/main/team-api-server";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { e2eDataDir } from "./e2e-data-dir";
import {
  SERVER_RECAP_EDITION,
  decodeServerRecap,
  parseServerRecapRequest,
  serverRecapDayCount,
} from "@openbot/contracts/ipc-server-recap";
import { SERVER_RECAP_CAPABILITY, SERVER_RECAP_ROUTES } from "@openbot/contracts/team-protocol/server-recap-v1";
import { TEAM_CURRENT_CAPABILITIES } from "@openbot/contracts/team-protocol/current";

const results: string[] = [];
const check = (name: string, ok: boolean, detail = "") => {
  results.push(`${name} ${ok ? "ok=true" : "ok=false"}${detail ? ` ${detail}` : ""}`);
  if (!ok) throw new Error(`${name} FAILED ${detail}`);
};

function makeStub(): unknown {
  const fn = (): unknown => makeStub();
  return new Proxy(fn, {
    get: () => makeStub(),
    apply: () => makeStub(),
    construct: () => makeStub() as object,
  });
}

async function main(): Promise<void> {
  check("CAP", TEAM_CURRENT_CAPABILITIES.includes(SERVER_RECAP_CAPABILITY) && SERVER_RECAP_CAPABILITY === "server-recap-v1" && SERVER_RECAP_ROUTES.recap === "/v1/recap");
  check("EDITION", SERVER_RECAP_EDITION.year === 2026 && parseServerRecapRequest({ year: 2026 }).year === 2026);
  let badYear = false;
  try {
    parseServerRecapRequest({ year: 2025 });
  } catch {
    badYear = true;
  }
  check("BAD_YEAR_THROWS", badYear);

  const dir = await e2eDataDir("hadam-087-recap-");
  const database = new OpenBotDatabase(dir, undefined);
  const store = new AgentStore(dir, join(dir, "OpenBot"), database);
  await Effect.runPromise(store.initialize());
  const mailbox = new MailboxStore(dir, store.sharedRoot, store.database);
  await Effect.runPromise(mailbox.initialize());

  const agents = new AgentService({ store, mailbox, browser: makeStub() as never });
  await Effect.runPromise(agents.initialize());

  const conn = database.connection;
  const insThread = conn.prepare(
    `INSERT INTO projection_threads (thread_id, agent_id, title, active_turn_id, created_at, updated_at, last_event_sequence) VALUES (?, ?, ?, ?, ?, ?, ?)`,
  );
  const insMsg = conn.prepare(
    `INSERT INTO projection_thread_messages (thread_id, message_id, turn_id, author, status, item_type, created_at, ordinal, message_json, last_event_sequence) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const insAct = conn.prepare(
    `INSERT INTO agent_usage_activity (agent_id, activity_id, session_id, turn_id, provider, model, kind, occurred_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const insRec = conn.prepare(
    `INSERT INTO agent_usage_records (agent_id, record_id, session_id, turn_id, provider, model, occurred_at, tokens_json, estimated_cost_usd, rate_basis, recorded_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );

  const T1 = "thread-recap-1";
  insThread.run(T1, "agent-visible", "Recap chat", null, "2026-08-01T01:00:00Z", "2026-08-07T01:00:00Z", 1);
  const userMsg = (id: string, turnId: string, at: string) =>
    insMsg.run(
      T1, id, turnId, "user", "completed", null, at, 1,
      JSON.stringify({ id, senderMember: { id: "owner-e2e", kind: "member" } }),
      1,
    );
  userMsg("m1", "turn-1", "2026-08-01T02:00:00Z");
  userMsg("m2", "turn-2", "2026-08-01T03:00:00Z");
  insMsg.run(
    T1, "m3", "turn-2", "assistant", "completed", "agentMessage", "2026-08-01T03:01:00Z", 2,
    JSON.stringify({ id: "m3", senderMember: { id: "agent-x", kind: "agent" } }),
    1,
  );
  insAct.run("agent-visible", "a1", "s1", "turn-1", "opencode", "model-x", "turn", "2026-08-01T02:00:00Z");
  insAct.run("agent-visible", "a2", "s1", "turn-2", "opencode", "model-x", "turn", "2026-08-01T03:00:00Z");
  insAct.run("agent-hidden", "a3", "s1", "turn-1", "opencode", "model-hidden", "turn", "2026-08-01T02:00:00Z");
  insRec.run("agent-visible", "r1", "s1", "turn-1", "opencode", "model-x", "2026-08-01T02:00:00Z", JSON.stringify({ uncachedInput: 100, cachedInput: 0, cacheCreation: 0, output: 40 }), null, null, "2026-08-01T02:00:00Z");
  insRec.run("agent-visible", "r2", "s1", "turn-2", "opencode", "model-x", "2026-08-01T03:00:00Z", JSON.stringify({ uncachedInput: 50, cachedInput: 0, cacheCreation: 0, output: 10 }), null, null, "2026-08-01T03:00:00Z");

  const recaps = database.usage.readRecaps({
    timeZone: "UTC",
    now: "2026-08-07T12:00:00Z",
    agents: [{ id: "agent-visible", name: "Visible Agent" }],
    people: [{ memberIds: ["owner-e2e"], unsigned: false }],
    hiddenAgentIds: ["agent-hidden"],
  });
  const recap = recaps[0];
  check("READ_ONE", recaps.length === 1 && recap !== undefined);
  const r = recap!;
  check("RANGE", r.start === "2026-08-01" && r.end === "2026-08-07" && r.year === 2026, `${r.start}..${r.end}`);
  const dayCount = serverRecapDayCount(r.start, r.end);
  check("DAILY_LEN", r.daily.length === dayCount && r.userDaily.length === dayCount);
  check("USER_MESSAGES", r.userDaily.reduce((s, v) => s + v, 0) === 2, `userDaily=${r.userDaily.reduce((s, v) => s + v, 0)}`);
  check("AGENTS", r.agents.length === 1 && r.agents[0]?.id === "agent-visible" && r.agents[0]?.turns === 2 && r.activeAgents === 1, JSON.stringify(r.agents));
  check("MODELS", r.models.length === 1 && r.models[0]?.id === "model-x" && r.models[0]?.turns === 2 && r.models[0]?.tokens === 200 && r.models[0]?.outputTokens === 50, JSON.stringify(r.models));
  check("TOKENS", r.tokens === 200 && r.outputTokens === 50);
  check("DECODE_ROUNDTRIP", decodeServerRecap(r) !== null);
  check("HIDDEN_EXCLUDED", !r.models.some((m) => m.id === "model-hidden") && !r.agents.some((a) => a.id === "agent-hidden"));

  const teamStore = new TeamStore(join(dir, TEAM_STORE_FILE));
  await Effect.runPromise(teamStore.initialize());
  let sessionToken = "";
  if (!teamStore.configured) {
    const password = randomBytes(24).toString("base64url");
    await Effect.runPromise(teamStore.configure("Hadam Server", "owner", password));
    const session = await runCauseEffect(teamStore.login("owner", password)).catch(() => undefined);
    sessionToken = session?.sessionToken ?? "";
  }

  const api = new TeamApiServer({
    store: teamStore,
    agents: agents as never,
    mailbox: mailbox as never,
    browser: makeStub() as never,
    hiddenAgents: agents as never,
    appVersion: "0.0.0",
  });
  const port = await Effect.runPromise(api.start());

  const compat = await fetch(`http://127.0.0.1:${port}/v1/compatibility`, {
    headers: { "OpenBot-Protocol-Version": "10" },
  });
  const compatBody = await compat.text();
  check("CAP_ADVERTISED_V10", compatBody.includes("server-recap-v1"));

  const headers: Record<string, string> = {
    Authorization: `Bearer ${sessionToken}`,
    "OpenBot-Protocol-Version": "10",
    "OpenBot-App-Version": "0.0.0",
    "OpenBot-Capabilities": "server-recap-v1",
  };
  const bad = await fetch(`http://127.0.0.1:${port}${SERVER_RECAP_ROUTES.recap}`, {
    method: "POST",
    headers,
    body: JSON.stringify({ year: 2025 }),
  });
  check("ROUTE_BAD_YEAR_400", bad.status === 400, `status=${bad.status}`);

  const good = await fetch(`http://127.0.0.1:${port}${SERVER_RECAP_ROUTES.recap}`, {
    method: "POST",
    headers,
    body: JSON.stringify({ year: 2026 }),
  });
  const goodBody = await good.text();
  check("ROUTE_OK_200", good.status === 200, `status=${good.status} body=${goodBody.slice(0, 160)}`);
  const parsed = JSON.parse(goodBody) as Record<string, unknown>;
  check("ROUTE_SHAPE", parsed.year === 2026 && Array.isArray(parsed.daily) && Array.isArray(parsed.userDaily));

  await Effect.runPromise(api.stop());
  console.log(results.join("\n"));
  console.log("HEADLESS_087_SERVER_RECAP_OK");
  process.exit(0);
}

main().catch((error) => {
  console.error("HEADLESS_087_SERVER_RECAP_FAIL", error);
  process.exit(1);
});
