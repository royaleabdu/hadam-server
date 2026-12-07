// M-05 e2e: storage headless NYATA — workspace berisi file harus terbaca > 0 B
// (sebelumnya stub usage selalu kosong/0 B walau sudah ada pekerjaan).
// Jalankan: bun scripts/headless-storage-real-e2e.ts
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { OpenBotDatabase } from "../src/backend/openbot-database";
import { AgentStore } from "../src/backend/agent-store";
import { MailboxStore } from "../src/backend/mailbox-store";
import { AgentService } from "../src/backend/agent-service";
import { createHeadlessCentralAuthManager } from "../src/headless/account-access";
import { buildHeadlessAdminServices } from "../src/headless/headless-admin-services";
import { decodeStorageUsage } from "@openbot/contracts/ipc";
import { STORAGE_USER_FILES_CODECS, STORAGE_USER_FILES_ROUTES } from "@openbot/contracts/team-protocol/storage-user-files-v1";
import { STORAGE_DISK_CODECS, STORAGE_DISK_ROUTES } from "@openbot/contracts/team-protocol/storage-disk-v1";

function makeStub(): unknown {
  const fn = (): unknown => makeStub();
  return new Proxy(fn, {
    get: () => makeStub(),
    apply: () => makeStub(),
    construct: () => makeStub() as object,
  });
}

async function main(): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), "hadam-storage-real-"));
  const database = new OpenBotDatabase(dir, undefined);
  const store = new AgentStore(dir, join(dir, "OpenBot"), database);
  await Effect.runPromise(store.initialize());
  const mailbox = new MailboxStore(dir, store.sharedRoot, store.database);
  await Effect.runPromise(mailbox.initialize());

  const agent = await Effect.runPromise(
    store.createAgent({ name: "Storage Tester", description: "", avatarSeed: "storage-real-e2e", avatarHue: null }),
  );
  console.log(`AGENT ${agent.id}`);
  console.log(`WORKSPACE ${agent.workspacePath}`);

  // Tulis pekerjaan nyata di workspace agent (> 0 byte).
  const payload = "x".repeat(4096);
  await mkdir(join(agent.workspacePath, "notes"), { recursive: true });
  await writeFile(join(agent.workspacePath, "notes", "work.txt"), payload, "utf8");
  await writeFile(join(agent.workspacePath, "notes", "more.txt"), payload, "utf8");

  const agents = new AgentService({ store, mailbox, browser: makeStub() as never });
  await Effect.runPromise(agents.initialize());
  const centralAuth = createHeadlessCentralAuthManager({ confirmSessionAtStart: false });
  await Effect.runPromise(centralAuth.initialize());
  const admin = await buildHeadlessAdminServices({
    centralAuth,
    agents,
    dataDir: dir,
    storageSources: { database, mailbox, channels: agents.channels },
  });
  const storage = admin.storage as {
    usage: (input: unknown) => Effect.Effect<unknown>;
    disk: () => Effect.Effect<unknown>;
    diskUse: () => Effect.Effect<unknown>;
  };

  // Scope agent: workspace bytes harus > 0 dan bentuk lolos decode client.
  const agentUsageRaw = await Effect.runPromise(storage.usage({ scope: "agent", agentId: agent.id, force: true }));
  const agentUsage = decodeStorageUsage(agentUsageRaw);
  const workspaceBytes = agentUsage.breakdown.filter((row) => row.category === "workspaces").reduce((sum, row) => sum + row.bytes, 0);
  const agentRowBytes = agentUsage.agents.find((row) => row.agentId === agent.id)?.bytes ?? 0;
  console.log(`AGENT_WORKSPACE_BYTES ${workspaceBytes}`);
  console.log(`AGENT_ROW_BYTES ${agentRowBytes}`);
  console.log(`AGENT_FILES ${agentUsage.files.length}`);

  // Scope host: total breakdown > 0, disk nyata (totalBytes > 0 bila statfs didukung).
  const hostUsageRaw = await Effect.runPromise(storage.usage({ scope: "host", force: true }));
  const hostUsage = decodeStorageUsage(hostUsageRaw);
  const hostTotal = hostUsage.breakdown.reduce((sum, row) => sum + row.bytes, 0);
  console.log(`HOST_TOTAL_BYTES ${hostTotal}`);
  console.log(`HOST_AGENTS ${hostUsage.agents.length}`);

  const diskRaw = await Effect.runPromise(storage.disk());
  const diskUseRaw = await Effect.runPromise(storage.diskUse());
  let diskEncodeOk = false;
  try {
    STORAGE_USER_FILES_CODECS.get(STORAGE_USER_FILES_ROUTES.disk)?.response(200, diskUseRaw);
    STORAGE_DISK_CODECS.get(STORAGE_DISK_ROUTES.disk)?.response(200, diskRaw);
    diskEncodeOk = true;
  } catch (error) {
    console.log(`STORAGE_DISK_ENCODE_FAIL ${error instanceof Error ? error.message : String(error)}`);
  }
  const disk = diskRaw as { totalBytes?: number | null; freeBytes?: number | null };
  console.log(`DISK_TOTAL ${disk.totalBytes}`);
  console.log(`DISK_FREE ${disk.freeBytes}`);
  console.log(`DISK_ENCODE_OK ${diskEncodeOk}`);

  const discOk = (disk.totalBytes ?? 0) > 0;
  const ok = workspaceBytes > 0 && agentRowBytes > 0 && hostTotal > 0 && diskEncodeOk && discOk;
  console.log(ok ? "HEADLESS_STORAGE_REAL_OK" : "HEADLESS_STORAGE_REAL_UNEXPECTED");
  process.exit(ok ? 0 : 1);
}

main().catch((error) => {
  console.error("HEADLESS_STORAGE_REAL_FAIL", error);
  process.exit(1);
});
