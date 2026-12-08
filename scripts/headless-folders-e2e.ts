// Regresi headless folders: TeamApiServer headless harus memasang
// admin.folders + admin.channelFolders (createAgentFolders/createChannelFolders)
// dan sidebarLayout nyata, agar kapabilitas agent-folders-v1/channel-folders-v1
// aktif dan APK bisa membuat folder agent + folder sidebar. Tanpa wiring ini
// gerbang kapabilitas (admin?.folders) = false dan mutate sidebar membalas 503
// dari stub unavailableSidebarLayout.
// Jalankan: bun scripts/headless-folders-e2e.ts
import { join } from "node:path";
import { mkdir, realpath } from "node:fs/promises";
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
import { runCauseEffect } from "../src/backend/effect-boundary";
import { AGENT_FOLDERS_CAPABILITY, AGENT_FOLDERS_ROUTES } from "@openbot/contracts/team-protocol/agent-folders-v1";
import { CHANNEL_FOLDERS_CAPABILITY, CHANNEL_FOLDERS_ROUTES } from "@openbot/contracts/team-protocol/channel-folders-v1";
import { SIDEBAR_FOLDERS_ROUTES } from "@openbot/contracts/team-protocol/sidebar-folders-v1";
import {
  SIDEBAR_FOLDER_PINS_CAPABILITY,
  SIDEBAR_PINS_CAPABILITY,
  SIDEBAR_PINS_ROUTES,
} from "@openbot/contracts/team-protocol/sidebar-pins-v1";
import { SidebarPinStore } from "../src/main/sidebar-pin-store";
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
  const dir = await e2eDataDir("hadam-folders-");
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
  const sidebarPins = new SidebarPinStore(join(dir, "openbot-sidebar-pins-v1.json"));
  await Effect.runPromise(sidebarPins.load());
  const adminServices = await buildHeadlessAdminServices({
    centralAuth,
    agents,
    dataDir: dir,
    storageSources: { database, mailbox, channels: agents.channels },
  });

  // Tiru wiring server-main.ts pasca-fix: folders/channelFolders di admin, sidebarLayout nyata.
  const api = new TeamApiServer({
    store: teamStore,
    agents: agents as never,
    mailbox: mailbox as never,
    channels: agents.channels as never,
    browser: makeStub() as never,
    hiddenAgents: agents as never,
    skills: adminServices.skills as never,
    agentTasks: agents as never,
    storage: adminServices.storage as never,
    libraryFolders: adminServices.libraryFolders as never,
    sidebarLayout: adminServices.sidebarLayout as never,
    sidebarPins: sidebarPins as never,
    admin: adminServices.admin as never,
    appVersion: "0.0.0",
  });
  const port = await Effect.runPromise(api.start());
  console.log(`API_PORT ${port}`);

  const compat = await fetch(`http://127.0.0.1:${port}/v1/compatibility`, {
    headers: { "OpenBot-Protocol-Version": "9" },
  });
  const compatBody = await compat.text();
  const capAgentFolders = compatBody.includes(AGENT_FOLDERS_CAPABILITY);
  console.log(`CAP ${AGENT_FOLDERS_CAPABILITY} ${capAgentFolders}`);
  // channel-folders-v1 adalah kapabilitas V10: polling protokol 9 takkan menampilkannya.
  const compat10 = await fetch(`http://127.0.0.1:${port}/v1/compatibility`, {
    headers: { "OpenBot-Protocol-Version": "10" },
  });
  const compat10Body = await compat10.text();
  const capChannelFolders = compat10Body.includes(CHANNEL_FOLDERS_CAPABILITY);
  console.log(`CAP ${CHANNEL_FOLDERS_CAPABILITY} (v10) ${capChannelFolders}`);

  const headers: Record<string, string> = {
    Authorization: `Bearer ${sessionToken}`,
    "OpenBot-Protocol-Version": "9",
    "OpenBot-App-Version": "0.0.0",
    "OpenBot-Capabilities": `${AGENT_FOLDERS_CAPABILITY},${CHANNEL_FOLDERS_CAPABILITY},sidebar-folders-v1`,
  };
  const post = async (path: string, body: unknown) => {
    const response = await fetch(`http://127.0.0.1:${port}${path}`, {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return { status: response.status, text: await response.text() };
  };

  // Folder agent: buat agent + folder disk nyata di temp dir e2e (bukan /data produksi).
  const agent = await runCauseEffect(
    agents.createAgentProfile({ name: "Folder Tester", description: "e2e", avatarSeed: "folder-tester", avatarHue: null }),
  );
  // Folder vault HARUS di luar dataDir: folder di dalam userDataPath ditolak "protected"
  // (sama seperti desktop) — jadi pakai sibling tempdir e2e, bukan subdir dataDir.
  const vault = join(dir, "..", `${"hadam-folders-vault-"}${randomBytes(4).toString("hex")}`);
  await mkdir(vault, { recursive: true });
  const vaultReal = await realpath(vault);
  const readBefore = await post(AGENT_FOLDERS_ROUTES.read, { agentId: agent.id });
  const readOk = readBefore.status === 200;
  console.log(`AGENT_FOLDERS_READ status=${readBefore.status} ok=${readOk}`);
  const added = await post(AGENT_FOLDERS_ROUTES.add, { agentId: agent.id, path: vaultReal });
  const addOk = added.status === 200 && added.text.includes("added");
  console.log(`AGENT_FOLDERS_ADD status=${added.status} ok=${addOk}`);
  const readAfter = await post(AGENT_FOLDERS_ROUTES.read, { agentId: agent.id });
  const listedOk = readAfter.status === 200 && readAfter.text.includes("vault");
  console.log(`AGENT_FOLDERS_LISTED status=${readAfter.status} ok=${listedOk}`);

  // Folder channel lewat service yang sama (kapabilitas channel-folders-v1).
  const channelId = "channel-folders-e2e";
  await runCauseEffect(
    agents.channels.command(
      {
        type: "save",
        operationId: "seed-folders-channel",
        channelId,
        draft: { name: channelId, title: "", instructions: "", members: [], leadAgentId: null },
      } as never,
      { id: "owner-e2e", name: "Owner" } as never,
    ),
  );
  const chRead = await post(CHANNEL_FOLDERS_ROUTES.read, { channelId });
  const chReadOk = chRead.status === 200;
  console.log(`CHANNEL_FOLDERS_READ status=${chRead.status} ok=${chReadOk}`);

  // Sidebar: read + create folder (action create) — dulu 503 dari stub unavailable.
  const sideRead = await post(SIDEBAR_FOLDERS_ROUTES.read, {});
  const sideReadOk = sideRead.status === 200;
  console.log(`SIDEBAR_READ status=${sideRead.status} ok=${sideReadOk}`);
  const sideCreate = await post(SIDEBAR_FOLDERS_ROUTES.actions, { type: "create", name: "Proyek" });
  const sideCreateOk = sideCreate.status === 200 && sideCreate.text.includes("Proyek");
  console.log(`SIDEBAR_CREATE status=${sideCreate.status} ok=${sideCreateOk}`);

  // Sidebar pins (C11b): kapabilitas folder pins V10 + set/read folderItems,
  // dan snapshot tanpa kapabilitas folder pins tidak membawa field itu.
  const capFolderPins = compat10Body.includes(SIDEBAR_FOLDER_PINS_CAPABILITY);
  console.log(`CAP ${SIDEBAR_FOLDER_PINS_CAPABILITY} (v10) ${capFolderPins}`);
  const pinHeaders: Record<string, string> = {
    Authorization: `Bearer ${sessionToken}`,
    "OpenBot-Protocol-Version": "10",
    "OpenBot-App-Version": "0.0.0",
    "OpenBot-Capabilities": `${SIDEBAR_PINS_CAPABILITY},${SIDEBAR_FOLDER_PINS_CAPABILITY},team-capability-baseline-v1`,
  };
  const postPins = async (path: string, body: unknown, hdrs: Record<string, string> = pinHeaders) => {
    const response = await fetch(`http://127.0.0.1:${port}${path}`, {
      method: "POST",
      headers: { ...hdrs, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return { status: response.status, text: await response.text() };
  };
  const pinSet = await postPins(SIDEBAR_PINS_ROUTES.set, {
    items: [{ kind: "agent", id: agent.id }],
    folderItems: [{ kind: "agent", id: agent.id }],
  });
  const pinSetOk = pinSet.status === 200 && pinSet.text.includes("folderItems");
  console.log(`SIDEBAR_PINS_SET status=${pinSet.status} ok=${pinSetOk}`);
  const pinRead = await postPins(SIDEBAR_PINS_ROUTES.read, {});
  const pinReadOk = pinRead.status === 200 && pinRead.text.includes("folderItems") && pinRead.text.includes(agent.id);
  console.log(`SIDEBAR_PINS_READ status=${pinRead.status} ok=${pinReadOk}`);
  const legacyRead = await postPins(
    SIDEBAR_PINS_ROUTES.read,
    {},
    {
      Authorization: `Bearer ${sessionToken}`,
      "OpenBot-Protocol-Version": "9",
      "OpenBot-App-Version": "0.0.0",
      "OpenBot-Capabilities": `${SIDEBAR_PINS_CAPABILITY},team-long-capability-lists-v1`,
    },
  );
  const legacyOk = legacyRead.status === 200 && !legacyRead.text.includes("folderItems");
  console.log(`SIDEBAR_PINS_LEGACY_NO_FOLDERITEMS status=${legacyRead.status} ok=${legacyOk}`);

  await Effect.runPromise(api.stop());

  const ok =
    capAgentFolders &&
    capChannelFolders &&
    capFolderPins &&
    pinSetOk &&
    pinReadOk &&
    legacyOk &&
    readOk &&
    addOk &&
    listedOk &&
    chReadOk &&
    sideReadOk &&
    sideCreateOk;
  console.log(ok ? "HEADLESS_FOLDERS_OK" : "HEADLESS_FOLDERS_UNEXPECTED");
  process.exit(ok ? 0 : 1);
}

main().catch((error) => {
  console.error("HEADLESS_FOLDERS_FAIL", error);
  process.exit(1);
});
