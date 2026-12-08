// Regresi headless C9 (context-compaction-sizes-v1, 0.86): TeamApiServer headless
// harus memasang admin.contextCompactionSizes (store Claude compact-window +
// store sizes per-provider) agar kapabilitas context-compaction-sizes-v1 aktif di
// protokol 10 dan APK dapat membaca/mengubah ukuran compaction per provider.
// Default 0.86 = 200K untuk provider non-Claude yang belum disimpan.
// Jalankan: bun scripts/headless-context-compaction-sizes-e2e.ts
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
import { runCauseEffect } from "../src/backend/effect-boundary";
import {
  CONTEXT_COMPACTION_SIZES_CAPABILITY,
  CONTEXT_COMPACTION_SIZES_ROUTES,
} from "@openbot/contracts/team-protocol/context-compaction-sizes-v1";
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
  const dir = await e2eDataDir("hadam-compaction-");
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
  }

  const centralAuth = createHeadlessCentralAuthManager({ confirmSessionAtStart: false });
  await Effect.runPromise(centralAuth.initialize());
  const adminServices = await buildHeadlessAdminServices({
    centralAuth,
    agents,
    dataDir: dir,
    storageSources: { database, mailbox, channels: agents.channels },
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
    storage: adminServices.storage as never,
    libraryFolders: adminServices.libraryFolders as never,
    sidebarLayout: adminServices.sidebarLayout as never,
    admin: adminServices.admin as never,
    appVersion: "0.0.0",
  });
  const port = await Effect.runPromise(api.start());

  const compat10 = await fetch(`http://127.0.0.1:${port}/v1/compatibility`, {
    headers: { "OpenBot-Protocol-Version": "10" },
  });
  const compat10Body = await compat10.text();
  const capOk = compat10Body.includes(CONTEXT_COMPACTION_SIZES_CAPABILITY);
  console.log(`CAP ${CONTEXT_COMPACTION_SIZES_CAPABILITY} (v10) ${capOk}`);

  const headers: Record<string, string> = {
    Authorization: `Bearer ${sessionToken}`,
    "OpenBot-Protocol-Version": "10",
    "OpenBot-App-Version": "0.0.0",
    "OpenBot-Capabilities": `${CONTEXT_COMPACTION_SIZES_CAPABILITY},team-capability-baseline-v1`,
  };
  const post = async (path: string, body: unknown) => {
    const response = await fetch(`http://127.0.0.1:${port}${path}`, {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return { status: response.status, text: await response.text() };
  };

  const initial = await post(CONTEXT_COMPACTION_SIZES_ROUTES.settings, {});
  const initialOk =
    initial.status === 200 && initial.text.includes("\"opencode\"") && initial.text.includes("200000");
  console.log(`SETTINGS_DEFAULT status=${initial.status} ok=${initialOk}`);

  const updated = await post(CONTEXT_COMPACTION_SIZES_ROUTES.update, { provider: "opencode", tokens: 300000 });
  const updateOk = updated.status === 200 && updated.text.includes("300000");
  console.log(`UPDATE_OPENCODE_300K status=${updated.status} ok=${updateOk}`);

  const reread = await post(CONTEXT_COMPACTION_SIZES_ROUTES.settings, {});
  const rereadOk = reread.status === 200 && reread.text.includes("300000");
  console.log(`SETTINGS_REREAD status=${reread.status} ok=${rereadOk}`);

  const tooSmall = await post(CONTEXT_COMPACTION_SIZES_ROUTES.update, { provider: "opencode", tokens: 50000 });
  const tooSmallRejected = tooSmall.status >= 400;
  console.log(`OUT_OF_RANGE_REJECTED status=${tooSmall.status} ok=${tooSmallRejected}`);

  const resolverDefault = adminServices.contextCompactionSize("codex") === 200000;
  const resolverSaved = adminServices.contextCompactionSize("opencode") === 300000;
  const resolverClaudeNullDefault = adminServices.contextCompactionSize("claude") === null;
  console.log(
    `RESOLVER default200k=${resolverDefault} saved300k=${resolverSaved} claudeNull=${resolverClaudeNullDefault}`,
  );

  await Effect.runPromise(api.stop());

  const ok =
    capOk && initialOk && updateOk && rereadOk && tooSmallRejected && resolverDefault && resolverSaved && resolverClaudeNullDefault;
  console.log(ok ? "HEADLESS_CONTEXT_COMPACTION_SIZES_OK" : "HEADLESS_CONTEXT_COMPACTION_SIZES_UNEXPECTED");
  process.exit(ok ? 0 : 1);
}

main().catch((error) => {
  console.error("HEADLESS_CONTEXT_COMPACTION_SIZES_FAIL", error);
  process.exit(1);
});
