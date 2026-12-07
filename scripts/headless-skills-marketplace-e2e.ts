// S1/S2 e2e (loopback, offline): buktikan TeamApiServer headless mengiklankan kapabilitas
// skills + marketplace (hilangkan "server too old") dan LocalSkillLibrary jalan offline.
// Jalankan: bun scripts/headless-skills-marketplace-e2e.ts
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
import { buildHeadlessWorkflows } from "../src/headless/headless-workflow-services";
import { decodeStorageUsage } from "@openbot/contracts/ipc";
import { STORAGE_USER_FILES_CODECS, STORAGE_USER_FILES_ROUTES } from "@openbot/contracts/team-protocol/storage-user-files-v1";
import { STORAGE_DISK_CODECS, STORAGE_DISK_ROUTES } from "@openbot/contracts/team-protocol/storage-disk-v1";
import { e2eDataDir } from "./e2e-data-dir";

function makeStub(): unknown {
  const fn = (): unknown => makeStub();
  return new Proxy(fn, {
    get: () => makeStub(),
    apply: () => makeStub(),
    construct: () => makeStub() as object,
  });
}

async function get(port: number, path: string, headers: Record<string, string> = {}): Promise<{ status: number; body: string }> {
  const response = await fetch(`http://127.0.0.1:${port}${path}`, { headers });
  return { status: response.status, body: await response.text() };
}

async function main(): Promise<void> {
  const dir = await e2eDataDir("hadam-skills-marketplace-");
  const database = new OpenBotDatabase(dir, undefined);
  const store = new AgentStore(dir, join(dir, "OpenBot"), database);
  await Effect.runPromise(store.initialize());
  const mailbox = new MailboxStore(dir, store.sharedRoot, store.database);
  await Effect.runPromise(mailbox.initialize());
  const agents = new AgentService({ store, mailbox, browser: makeStub() as never });
  await Effect.runPromise(agents.initialize());

  const teamStore = new TeamStore(join(dir, TEAM_STORE_FILE));
  await Effect.runPromise(teamStore.initialize());
  if (!teamStore.configured)
    await Effect.runPromise(teamStore.configure("Hadam Server", "owner", randomBytes(18).toString("base64url")));

  const centralAuth = createHeadlessCentralAuthManager({ confirmSessionAtStart: false });
  await Effect.runPromise(centralAuth.initialize());

  const admin = await buildHeadlessAdminServices({ centralAuth, agents, dataDir: dir });
  const workflows = await buildHeadlessWorkflows({ agents, mailbox, database });

  // LocalSkillLibrary offline: list harus sukses (kosong), tak throw.
  const library = await Effect.runPromise(admin.skills.listLibrary());
  console.log(`LOCAL_LIBRARY ${Array.isArray(library) ? library.length : "non-array"}`);
  const wfList = await Effect.runPromise(workflows.list());
  console.log(`WORKFLOWS_LIST ${Array.isArray(wfList) ? wfList.length : "non-array"}`);

  // S3 Files: usage headless harus lolos decodeStorageUsage (yang dipakai client 0.85).
  // Sebelum fix, stub mengembalikan bentuk salah -> client "could not load files".
  const usageRaw = await Effect.runPromise(
    (admin.storage as { usage: (input: unknown) => Effect.Effect<unknown> }).usage({ scope: "agent", agentId: "bot1" }),
  );
  let storageUsageOk = false;
  try {
    const decoded = decodeStorageUsage(usageRaw);
    storageUsageOk = decoded.scope === "agent" && decoded.agentId === "bot1" && Array.isArray(decoded.files);
  } catch (error) {
    console.log(`STORAGE_USAGE_DECODE_FAIL ${error instanceof Error ? error.message : String(error)}`);
  }
  console.log(`STORAGE_USAGE_OK ${storageUsageOk}`);

  // Server-side encode (admin.response) harus tak throw untuk disk & diskUse.
  // Sebelum fix, diskUse tanpa userBytes -> "Invalid admin count" (500).
  const storageDiskUse = await Effect.runPromise(
    (admin.storage as { diskUse: () => Effect.Effect<unknown> }).diskUse(),
  );
  const storageDisk = await Effect.runPromise((admin.storage as { disk: () => Effect.Effect<unknown> }).disk());
  let diskEncodeOk = false;
  try {
    STORAGE_USER_FILES_CODECS.get(STORAGE_USER_FILES_ROUTES.disk)?.response(200, storageDiskUse);
    STORAGE_DISK_CODECS.get(STORAGE_DISK_ROUTES.disk)?.response(200, storageDisk);
    diskEncodeOk = true;
  } catch (error) {
    console.log(`STORAGE_DISK_ENCODE_FAIL ${error instanceof Error ? error.message : String(error)}`);
  }
  console.log(`STORAGE_DISK_ENCODE_OK ${diskEncodeOk}`);

  // C6: host agent limit (1–500). get() harus valid; set(500) ok; set(0/501) ditolak parser.
  const { parseHostAgentLimitInput, isHostAgentLimit } = await import("@openbot/contracts/ipc");
  const limitBefore = admin.agentLimit.get();
  await Effect.runPromise(admin.agentLimit.set({ limit: 500 }));
  const limitAfter = admin.agentLimit.get().limit;
  const rejectOutOfRange = (value: unknown): boolean => {
    try {
      parseHostAgentLimitInput(value);
      return false;
    } catch {
      return true;
    }
  };
  const agentLimitOk =
    isHostAgentLimit(limitBefore.defaultLimit) &&
    limitAfter === 500 &&
    rejectOutOfRange({ limit: 0 }) &&
    rejectOutOfRange({ limit: 501 });
  console.log(`AGENT_LIMIT_OK ${agentLimitOk} default=${limitBefore.defaultLimit} after=${limitAfter}`);
  // M-12: pulihkan limit awal agar e2e tak meninggalkan preferensi persisten (500).
  await Effect.runPromise(admin.agentLimit.set({ limit: limitBefore.limit }));

  const api = new TeamApiServer({
    store: teamStore,
    agents: agents as never,
    mailbox: mailbox as never,
    browser: makeStub() as never,
    hiddenAgents: agents as never,
    skills: admin.skills as never,
    agentTasks: agents as never,
    storage: admin.storage as never,
    libraryFolders: admin.libraryFolders as never,
    workflows: workflows as never,
    admin: admin.admin as never,
    appVersion: "0.0.0",
  });
  const port = await Effect.runPromise(api.start());
  console.log(`API_PORT ${port}`);

  // Protokol 9 mengirim daftar penuh (bootstrap + V9). Protokol 10 hanya V10+.
  const compat9 = await get(port, "/v1/compatibility", { "OpenBot-Protocol-Version": "9" });
  const compat10 = await get(port, "/v1/compatibility", { "OpenBot-Protocol-Version": "10" });
  const checks: [string, boolean][] = [
    ["skills-admin-v1", compat9.body.includes("skills-admin-v1")],
    ["github-skills-v1", compat9.body.includes("github-skills-v1")],
    ["agent-install-v1", compat9.body.includes("agent-install-v1")],
    ["skill-library-v1", compat10.body.includes("skill-library-v1")],
    ["storage-user-files-v1", compat9.body.includes("storage-user-files-v1") || compat10.body.includes("storage-user-files-v1")],
    ["library-folders-v1", compat9.body.includes("library-folders-v1") || compat10.body.includes("library-folders-v1")],
    ["agent-thread-files-v1", compat9.body.includes("agent-thread-files-v1") || compat10.body.includes("agent-thread-files-v1")],
    ["workflows-v1", compat9.body.includes("workflows-v1") || compat10.body.includes("workflows-v1")],
    ["host-agent-limit-v1", compat9.body.includes("host-agent-limit-v1") || compat10.body.includes("host-agent-limit-v1")],
  ];
  for (const [name, ok] of checks) console.log(`CAP ${name} ${ok}`);

  await Effect.runPromise(api.stop());
  await Effect.runPromise(workflows.close());
  const ok =
    compat9.status === 200 &&
    compat10.status === 200 &&
    checks.every(([, v]) => v) &&
    Array.isArray(library) &&
    Array.isArray(wfList) &&
    storageUsageOk &&
    diskEncodeOk &&
    agentLimitOk;
  console.log(ok ? "SKILLS_MARKETPLACE_OK" : "SKILLS_MARKETPLACE_UNEXPECTED");
  process.exit(ok ? 0 : 1);
}

main().catch((error) => {
  console.error("SKILLS_MARKETPLACE_FAIL", error);
  process.exit(1);
});