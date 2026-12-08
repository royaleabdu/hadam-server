// Regresi headless Slice C (Apps): TeamApiServer headless harus memasang
// connectors (GitHub + Messaging) dan pluginCatalogLoaded dari
// buildHeadlessAppsServices (jalur produksi yang sama dengan server-main), agar
// kapabilitas connectors-v1 / plugin-catalog-v1 aktif dan APK tidak lagi menampilkan
// "runs an older OpenBot version that cannot connect apps" untuk bagian Apps.
// Tanpa wiring ini gerbang (options.connectors / pluginCatalogLoaded) = false.
// Jalankan: bun scripts/headless-apps-e2e.ts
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
import { buildHeadlessAppsServices } from "../src/headless/headless-apps-services";
import { createHeadlessSecretStorage } from "../src/headless/secret-storage";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { CONNECTORS_CAPABILITY, CONNECTORS_ROUTES } from "@openbot/contracts/team-protocol/connectors-v1";
import { PLUGIN_CATALOG_CAPABILITY } from "@openbot/contracts/team-protocol/plugin-catalog-v1";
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
  const dir = await e2eDataDir("hadam-apps-");
  const database = new OpenBotDatabase(dir, undefined);
  const store = new AgentStore(dir, join(dir, "OpenBot"), database);
  await Effect.runPromise(store.initialize());
  const mailbox = new MailboxStore(dir, store.sharedRoot, store.database);
  await Effect.runPromise(mailbox.initialize());

  const agents = new AgentService({ store, mailbox, browser: makeStub() as never });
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

  const cipher = createHeadlessSecretStorage({ keyPath: join(dir, "secret-storage-key") }).cipher(() => "e2e");

  // Builder admin dulu (sidebarLayout nyata), lalu Apps dari builder produksi —
  // urutan yang sama dengan server-main Slice C.
  const adminServices = await buildHeadlessAdminServices({
    centralAuth,
    agents,
    dataDir: dir,
    storageSources: { database, mailbox, channels: agents.channels },
  });
  const appsServices = await buildHeadlessAppsServices({
    services: agents,
    centralAuth,
    teamStore,
    cipher,
    sidebarLayout: adminServices.sidebarLayout,
    dataDir: dir,
  });
  // plugin-catalog-v1 hanya teriklankan sesudah katalog remote pertama dimuat
  // (loaded() === #catalog !== null) — sama seperti desktop. Beri satu load eksplisit
  // dengan timeout wajar; bila API katalog tak terjangkau dari mesin ini, capability
  // memang tetap tidak muncul (perilaku produk, bukan cacat wiring).
  await Effect.runPromise(
    appsServices.pluginCatalog.load().pipe(
      Effect.timeout("15 seconds"),
      Effect.ignore,
    ),
  );
  console.log(`PLUGIN_CATALOG_LOADED ${appsServices.pluginCatalogLoaded()}`);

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
    connectors: appsServices.connectors as never,
    pluginCatalogLoaded: appsServices.pluginCatalogLoaded,
    workflows: undefined as never,
    admin: adminServices.admin as never,
    appVersion: "0.0.0-test",
  });
  const port = await Effect.runPromise(api.start());
  console.log(`API_PORT ${port}`);

  const clientCaps = `${CONNECTORS_CAPABILITY},${PLUGIN_CATALOG_CAPABILITY}`;
  const headers: Record<string, string> = {
    Authorization: `Bearer ${sessionToken}`,
    "OpenBot-Protocol-Version": "10",
    "OpenBot-App-Version": "0.0.0",
    "OpenBot-Capabilities": clientCaps,
  };
  const post = async (path: string, body: unknown = {}) => {
    const response = await fetch(`http://127.0.0.1:${port}${path}`, {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return { status: response.status, text: await response.text() };
  };

  // connectors-v1 adalah V7 (baseline): polling protokol 9 harus menampilkannya.
  const compat9 = await fetch(`http://127.0.0.1:${port}/v1/compatibility`, {
    headers: { "OpenBot-Protocol-Version": "9" },
  });
  const compat9Body = await compat9.text();
  const capConnectorsOk = compat9Body.includes(CONNECTORS_CAPABILITY);
  console.log(`CAP_CONNECTORS_V9 ok=${capConnectorsOk}`);

  // plugin-catalog-v1 adalah V10 (delta): polling protokol 10 harus menampilkannya.
  const compat10 = await fetch(`http://127.0.0.1:${port}/v1/compatibility`, {
    headers: { "OpenBot-Protocol-Version": "10" },
  });
  const compat10Body = await compat10.text();
  const capCatalogOk = compat10Body.includes(PLUGIN_CATALOG_CAPABILITY);
  console.log(`CAP_PLUGIN_CATALOG_V10 ok=${capCatalogOk}`);

  // github/status 200 dengan status nyata (sebelumnya 400 connectorsUnsupported).
  const github = await post(CONNECTORS_ROUTES.githubStatus);
  const githubOk = github.status === 200;
  console.log(`GITHUB_STATUS status=${github.status} ok=${githubOk}`);

  const ok = capConnectorsOk && capCatalogOk && githubOk;
  console.log(ok ? "HEADLESS_APPS_OK" : "HEADLESS_APPS_UNEXPECTED");

  await Effect.runPromise(api.stop()).catch(() => undefined);
  await appsServices.stop().catch(() => undefined);
  await Effect.runPromise(agents.stop()).catch(() => undefined);
  process.exit(ok ? 0 : 1);
}

main().catch((error) => {
  console.error("HEADLESS_APPS_FAIL", error);
  process.exit(1);
});
