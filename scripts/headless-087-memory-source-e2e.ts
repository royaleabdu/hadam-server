// Regression e2e for cherry-pick 0.87 Fase 3 slice 3: agent-memory-source.
// Proves: capability + codecs registered V10, AgentHostSettings headless built
// through buildHeadlessAdminServices (admin.agentHost), read default openbot,
// update to an app without a signed-in MCP row is refused (400), update to
// openbot clears memorySource, update off sets memory=false, external tool
// dispatch calls the app row (fake servers), route loopback serves the
// memory-source endpoints with the protocol-10 capability gate.
// Jalankan: bun scripts/headless-087-memory-source-e2e.ts
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { Effect } from "effect";
import { OpenBotDatabase } from "../src/backend/openbot-database";
import { AgentStore } from "../src/backend/agent-store";
import { MailboxStore } from "../src/backend/mailbox-store";
import { AgentService } from "../src/backend/agent-service";
import { TeamStore, TEAM_STORE_FILE } from "../src/main/team-store";
import { TeamApiServer } from "../src/main/team-api-server";
import { createHeadlessCentralAuthManager } from "../src/headless/account-access";
import { buildHeadlessAdminServices } from "../src/headless/headless-admin-services";
import { buildHeadlessMcpServices } from "../src/headless/headless-mcp-services";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { handleExternalMemoryTool } from "../src/backend/agent/external-memory";
import { agentMemoryAppConfig, agentMemoryAppServerId, agentMemoryChoice, agentOpenBotMemoryActive } from "@openbot/contracts/ipc-agent-memory-source";
import { AGENT_MEMORY_SOURCE_CAPABILITY, AGENT_MEMORY_SOURCE_ROUTES } from "@openbot/contracts/team-protocol/agent-memory-source-v1";
import { TEAM_CURRENT_CAPABILITIES } from "@openbot/contracts/team-protocol/current";
import { e2eDataDir } from "./e2e-data-dir";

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
  check("CAP", TEAM_CURRENT_CAPABILITIES.includes(AGENT_MEMORY_SOURCE_CAPABILITY) && AGENT_MEMORY_SOURCE_CAPABILITY === "agent-memory-source-v1" && AGENT_MEMORY_SOURCE_ROUTES.settings === "/v1/admin/agents/memory-source");

  const dir = await e2eDataDir("hadam-087-memsrc-");
  const database = new OpenBotDatabase(dir, undefined);
  const store = new AgentStore(dir, join(dir, "OpenBot"), database);
  await Effect.runPromise(store.initialize());
  const mailbox = new MailboxStore(dir, store.sharedRoot, store.database);
  await Effect.runPromise(mailbox.initialize());

  const agents = new AgentService({ store, mailbox, browser: makeStub() as never });
  await Effect.runPromise(agents.initialize());

  const created = await runCauseEffect(
    agents.createAgentProfile({ name: "Memory Tester", description: "e2e", avatarSeed: "memsrc", avatarHue: null }),
  ).catch((error: unknown) => {
    console.error("CREATE_AGENT_FAIL", error instanceof Error ? `${error.name}: ${error.message}` : String(error));
    throw error;
  });
  const agentId = created.id;
  check("AGENT_CREATED", typeof agentId === "string" && agentId.length > 0, agentId);
  check("DEFAULT_OPENBOT", agentMemoryChoice(agents.listAgents().find((a) => a.id === agentId)!) === "openbot");

  const centralAuth = createHeadlessCentralAuthManager({ confirmSessionAtStart: false });
  await Effect.runPromise(centralAuth.initialize());
  const mcpServices = await buildHeadlessMcpServices({ services: agents, browser: makeStub() as never, dataDir: dir });
  const adminServices = await buildHeadlessAdminServices({
    centralAuth,
    agents,
    dataDir: dir,
    storageSources: { database, mailbox, channels: agents.channels },
    mcpAccess: mcpServices.mcpAccess,
  });
  check("ADMIN_AGENT_HOST_BUILT", adminServices.admin.agentHost !== undefined);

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
    skills: adminServices.skills as never,
    agentTasks: agents as never,
    storage: adminServices.storage as never,
    libraryFolders: adminServices.libraryFolders as never,
    sidebarLayout: adminServices.sidebarLayout as never,
    sidebarPins: adminServices.sidebarPins as never,
    mcpServers: mcpServices.mcpServers as never,
    mcpServerOwners: mcpServices.mcpServerOwners as never,
    mcpAccess: mcpServices.mcpAccess as never,
    mcpSignIns: mcpServices.mcpSignIns as never,
    admin: adminServices.admin as never,
    appVersion: "0.0.0",
  });
  const port = await Effect.runPromise(api.start());

  const compat = await fetch(`http://127.0.0.1:${port}/v1/compatibility`, {
    headers: { "OpenBot-Protocol-Version": "10" },
  });
  const compatBody = await compat.text();
  check("CAP_ADVERTISED_V10", compatBody.includes("agent-memory-source-v1"));

  const headers: Record<string, string> = {
    Authorization: `Bearer ${sessionToken}`,
    "OpenBot-Protocol-Version": "10",
    "OpenBot-App-Version": "0.0.0",
    "OpenBot-Capabilities": "agent-memory-source-v1",
    "Content-Type": "application/json",
  };
  const post = async (path: string, body: unknown) => {
    const response = await fetch(`http://127.0.0.1:${port}${path}`, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    });
    return { status: response.status, text: await response.text() };
  };

  const read = await post(AGENT_MEMORY_SOURCE_ROUTES.settings, { agentId });
  check("ROUTE_READ_200", read.status === 200, `status=${read.status} body=${read.text.slice(0, 160)}`);
  const readJson = JSON.parse(read.text) as Record<string, unknown>;
  check("READ_OPENBOT", readJson.memory === "openbot" && readJson.account === null, read.text.slice(0, 120));

  const mem0RowId = agentMemoryAppServerId("mem0", agentId);
  const refused = await post(AGENT_MEMORY_SOURCE_ROUTES.update, { agentId, memory: "mem0", mcpServerId: mem0RowId });
  check("UPDATE_REFUSED_400", refused.status === 400, `status=${refused.status} body=${refused.text.slice(0, 120)}`);

  const off = await post(AGENT_MEMORY_SOURCE_ROUTES.update, { agentId, memory: "off" });
  check("UPDATE_OFF_200", off.status === 200, `status=${off.status}`);
  check("OFF_MEMORY_FALSE", agents.listAgents().find((a) => a.id === agentId)?.memory === false);

  const back = await post(AGENT_MEMORY_SOURCE_ROUTES.update, { agentId, memory: "openbot" });
  check("UPDATE_OPENBOT_200", back.status === 200, `status=${back.status}`);
  const afterBack = agents.listAgents().find((a) => a.id === agentId)!;
  check("OPENBOT_ACTIVE", agentOpenBotMemoryActive(afterBack) === true && afterBack.memorySource === undefined);

  // External dispatch: fake servers with one signed-in mem0 row.
  const config = agentMemoryAppConfig("mem0", agentId);
  let calledTool = "";
  let calledArgs: unknown = null;
  const fakeServers = {
    list: () => [config],
    signIns: () => [{ mcpServerId: config.id, signedIn: true }],
    callTool: (_cfg: unknown, tool: string, args: unknown) => {
      calledTool = tool;
      calledArgs = args;
      return Effect.succeed({ result: { content: [{ type: "text", text: "saved-in-mem0" }] } });
    },
    redact: (text: string) => text,
  } as never;
  const remember = await Effect.runPromise(
    handleExternalMemoryTool({
      params: { tool: "remember", arguments: { text: "likes tea" } } as never,
      agentId,
      source: { app: "mem0", mcpServerId: config.id },
      servers: fakeServers,
      redact: (text: string) => text,
    }),
  );
  const rememberText = JSON.stringify(remember);
  check("EXTERNAL_REMEMBER_CALLS_APP", calledTool === "add_memory" && (calledArgs as { text?: string })?.text === "likes tea", `tool=${calledTool}`);
  check("EXTERNAL_REMEMBER_OK", rememberText.includes("saved") || rememberText.includes("saved-in-mem0"), rememberText.slice(0, 160));

  const signedOut = await Effect.runPromise(
    handleExternalMemoryTool({
      params: { tool: "search_memories", arguments: { query: "tea" } } as never,
      agentId,
      source: { app: "mem0", mcpServerId: config.id },
      servers: { list: () => [config], signIns: () => [{ mcpServerId: config.id, signedIn: false }], callTool: fakeServers.callTool, redact: (t: string) => t } as never,
      redact: (text: string) => text,
    }),
  );
  check("EXTERNAL_SIGNED_OUT_FAILS", JSON.stringify(signedOut).includes("not signed in"), JSON.stringify(signedOut).slice(0, 160));

  await Effect.runPromise(api.stop());
  console.log(results.join("\n"));
  console.log("HEADLESS_087_MEMORY_SOURCE_OK");
  process.exit(0);
}

main().catch((error) => {
  console.error("HEADLESS_087_MEMORY_SOURCE_FAIL", error instanceof Error ? `${error.name}: ${error.message}` : String(error));
  process.exit(1);
});
