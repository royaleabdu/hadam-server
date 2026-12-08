// Regresi headless Apps/MCP: TeamApiServer headless harus memasang mcpServers +
// mcpServerOwners + mcpAccess + mcpSignIns dari buildHeadlessMcpServices (jalur
// produksi yang sama dengan server-main), agar kapabilitas mcp-servers-v1 aktif
// dan APK bisa list/save/test MCP server. Tanpa wiring ini gerbang
// `options.mcpServers !== undefined` mati dan ratusan plugin katalog tidak bisa
// dipasang dari APK meskipun katalognya terlihat.
// Jalankan: bun scripts/headless-mcp-e2e.ts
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
import { MCP_ROUTES } from "@openbot/contracts/team-protocol/mcp-v1";
import { MCP_SERVERS_CAPABILITY } from "@openbot/contracts/team-protocol/current";
import { e2eDataDir } from "./e2e-data-dir";

function makeStub(): unknown {
  const fn = (): unknown => makeStub();
  return new Proxy(fn, {
    get: () => makeStub(),
    apply: () => makeStub(),
    construct: () => makeStub() as object,
  });
}

async function main(): Promise<void> {
  const dir = await e2eDataDir("hadam-mcp-");
  const database = new OpenBotDatabase(dir, undefined);
  const store = new AgentStore(dir, join(dir, "OpenBot"), database);
  await Effect.runPromise(store.initialize());
  const mailbox = new MailboxStore(dir, store.sharedRoot, store.database);
  await Effect.runPromise(mailbox.initialize());

  const agents = new AgentService({
    store,
    mailbox,
    browser: makeStub() as never,
  });
  await Effect.runPromise(agents.initialize());

  const teamStore = new TeamStore(join(dir, TEAM_STORE_FILE));
  await Effect.runPromise(teamStore.initialize());
  let sessionToken = "";
  if (!teamStore.configured) {
    const password = randomBytes(24).toString("base64url");
    await Effect.runPromise(teamStore.configure("Hadam Server", "owner", password));
    const session = await runCauseEffect(teamStore.login("owner", password)).catch(() => undefined);
    sessionToken = session?.sessionToken ?? "";
    console.log(`LOGIN ${sessionToken ? "ok" : "skip"}`);
  }

  const centralAuth = createHeadlessCentralAuthManager({ confirmSessionAtStart: false });
  await Effect.runPromise(centralAuth.initialize());
  const adminServices = await buildHeadlessAdminServices({
    centralAuth,
    agents,
    dataDir: dir,
    storageSources: { database, mailbox, channels: agents.channels },
  });
  // MCP dari BUILDER produksi (bukan konstruksi manual): hijau di sini berarti
  // terpasang pada jalur server-main — regresi bila wiring-nya hilang.
  const mcpServices = await buildHeadlessMcpServices({
    services: agents,
    browser: makeStub() as never,
    dataDir: dir,
  });

  const api = new TeamApiServer({
    store: teamStore,
    agents: agents as never,
    mailbox: mailbox as never,
    channels: agents.channels as never,
    browser: makeStub() as never,
    hiddenAgents: agents as never,
    skills: adminServices.skills as never,
    agentTasks: agents as never,
    routineRunPlaces: agents.routineRecords as never,
    storage: adminServices.storage as never,
    libraryFolders: adminServices.libraryFolders as never,
    sidebarLayout: adminServices.sidebarLayout as never,
    sidebarPins: adminServices.sidebarPins as never,
    mcpServers: mcpServices.mcpServers as never,
    mcpServerOwners: mcpServices.mcpServerOwners as never,
    mcpAccess: mcpServices.mcpAccess as never,
    mcpSignIns: mcpServices.mcpSignIns as never,
    workflows: undefined as never,
    admin: adminServices.admin as never,
    appVersion: "0.0.0-test",
  });
  const port = await Effect.runPromise(api.start());
  console.log(`API_PORT ${port}`);

  const headers: Record<string, string> = {
    Authorization: `Bearer ${sessionToken}`,
    "OpenBot-Protocol-Version": "10",
    "OpenBot-App-Version": "0.0.0",
    "OpenBot-Capabilities": MCP_SERVERS_CAPABILITY,
  };
  const post = async (path: string, body: unknown = {}) => {
    const response = await fetch(`http://127.0.0.1:${port}${path}`, {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return { status: response.status, text: await response.text() };
  };
  const get = async (path: string) => {
    const response = await fetch(`http://127.0.0.1:${port}${path}`, { headers });
    return { status: response.status, text: await response.text() };
  };

  // Kapabilitas mcp-servers-v1 harus teriklankan di polling protokol 9
  // (bootstrap list) — tanpa mcpServers gate-nya false.
  const compat9 = await fetch(`http://127.0.0.1:${port}/v1/compatibility`, {
    headers: { "OpenBot-Protocol-Version": "9" },
  });
  const compat9Body = await compat9.text();
  const capOk = compat9Body.includes(MCP_SERVERS_CAPABILITY);
  console.log(`CAP_MCP_V9 ok=${capOk}`);

  // List MCP 200 (bukan 400 mcpUnsupported). Route list adalah GET, bukan POST.
  const list1 = await get(MCP_ROUTES.list);
  const listOk = list1.status === 200;
  console.log(`MCP_LIST status=${list1.status} ok=${listOk}`);

  // Save server stdio dummy: command yang tidak ada tidak dijalankan saat save.
  // Server baru dikirim dengan id kosong — store yang membuatkan id-nya; id
  // non-kosong yang belum ada memang ditolak (mcpServerGone di mcp-server-store).
  const saved = await post(MCP_ROUTES.save, {
    config: {
      id: "",
      name: "E2E MCP",
      transport: "stdio",
      enabled: false,
      command: "nonexistent-e2e-command",
      args: [],
      env: [],
      envPassthrough: [],
      workingDirectory: "",
      url: "",
      headers: [],
    },
  });
  const savedOk = saved.status === 200 && saved.text.includes("E2E MCP");
  console.log(`MCP_SAVE status=${saved.status} ok=${savedOk}`);
  if (!savedOk) console.log(`MCP_SAVE_BODY ${saved.text.slice(0, 400)}`);

  const list2 = await get(MCP_ROUTES.list);
  const listedOk = list2.status === 200 && list2.text.includes("E2E MCP");
  console.log(`MCP_LIST_AFTER_SAVE status=${list2.status} ok=${listedOk}`);

  const ok = capOk && listOk && savedOk && listedOk;
  console.log(ok ? "HEADLESS_MCP_OK" : "HEADLESS_MCP_UNEXPECTED");

  await Effect.runPromise(api.stop()).catch(() => undefined);
  await mcpServices.close().catch(() => undefined);
  await Effect.runPromise(agents.stop()).catch(() => undefined);
  process.exit(ok ? 0 : 1);
}

main().catch((error) => {
  console.error("HEADLESS_MCP_FAIL", error);
  process.exit(1);
});
