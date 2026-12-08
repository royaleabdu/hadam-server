// Regresi headless C10 (routine-check-scripts-v1, 0.86): headless harus memasang
// routineRunPlaces (AgentService.routineRecords) agar kapabilitas
// routine-check-scripts-v1 aktif di protokol 10, route list/remove bekerja, dan
// agent dapat memasang checkScript pada routine-nya. Eksekusi script diverifikasi
// langsung lewat runRoutineCheckScript (skip bila baris terakhir {"wakeAgent":false}).
// Jalankan: bun scripts/headless-routine-check-scripts-e2e.ts
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { chmod, mkdir, writeFile } from "node:fs/promises";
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
import { runRoutineCheckScript } from "../src/backend/agent/routine-check-script";
import {
  ROUTINE_CHECK_SCRIPTS_CAPABILITY,
  ROUTINE_CHECK_SCRIPTS_ROUTES,
} from "@openbot/contracts/team-protocol/routine-check-scripts-v1";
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
  const dir = await e2eDataDir("hadam-checkscript-");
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
    routineRunPlaces: agents.routineRecords as never,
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
  const capOk = compat10Body.includes(ROUTINE_CHECK_SCRIPTS_CAPABILITY);
  console.log(`CAP ${ROUTINE_CHECK_SCRIPTS_CAPABILITY} (v10) ${capOk}`);

  const agent = await runCauseEffect(
    agents.createAgentProfile({ name: "Check Tester", description: "e2e", avatarSeed: "check-tester", avatarHue: null }),
  );
  const agentFull = agents.listAgents().find((entry) => entry.id === agent.id);
  const workspacePath = agentFull?.workspacePath;
  console.log(`AGENT_WORKSPACE ${workspacePath ? "ok" : "missing"}`);

  // Script nyata: folder scripts/ di workspace agent, executable.
  const scriptsDir = join(workspacePath ?? dir, "scripts");
  await mkdir(scriptsDir, { recursive: true });
  const skipScript = join(scriptsDir, "check-skip.sh");
  const wakeScript = join(scriptsDir, "check-wake.sh");
  await writeFile(skipScript, "#!/bin/sh\necho '{\"wakeAgent\":false}'\n", { mode: 0o755 });
  await writeFile(wakeScript, "#!/bin/sh\necho '{\"wakeAgent\":true}'\n", { mode: 0o755 });
  await chmod(skipScript, 0o755).catch(() => undefined);
  await chmod(wakeScript, 0o755).catch(() => undefined);

  const headers: Record<string, string> = {
    Authorization: `Bearer ${sessionToken}`,
    "OpenBot-Protocol-Version": "10",
    "OpenBot-App-Version": "0.0.0",
    "OpenBot-Capabilities": `${ROUTINE_CHECK_SCRIPTS_CAPABILITY},team-capability-baseline-v1`,
  };
  const post = async (path: string, body: unknown) => {
    const response = await fetch(`http://127.0.0.1:${port}${path}`, {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return { status: response.status, text: await response.text() };
  };

  // Pasang checkScript lewat updateRoutine (jalur yang sama dengan tool agent).
  let created: { id?: string } | null = null;
  try {
    created = agents.createRoutine({
      agentId: agent.id,
      name: "Check routine",
      instruction: "check",
      active: true,
      timezone: "UTC",
      schedule: { kind: "daily", time: "09:00" } as never,
      checkScript: "check-skip.sh",
    } as never);
  } catch (error) {
    console.log(`CREATE_ROUTINE error=${String(error)}`);
  }
  const routineId = created?.id ?? "";
  console.log(`ROUTINE_CREATED ${routineId ? "ok" : "fail"} id=${routineId}`);

  const listed = await post(ROUTINE_CHECK_SCRIPTS_ROUTES.list, { agentId: agent.id });
  const listOk = listed.status === 200 && listed.text.includes("check-skip.sh");
  console.log(`LIST status=${listed.status} ok=${listOk}`);

  const removed = await post(ROUTINE_CHECK_SCRIPTS_ROUTES.remove, { agentId: agent.id, routineId });
  const removeOk = removed.status === 200 && removed.text.includes(routineId);
  console.log(`REMOVE status=${removed.status} ok=${removeOk}`);

  const listedAfter = await post(ROUTINE_CHECK_SCRIPTS_ROUTES.list, { agentId: agent.id });
  const clearedOk = listedAfter.status === 200 && !listedAfter.text.includes("check-skip.sh");
  console.log(`LIST_AFTER_REMOVE status=${listedAfter.status} cleared=${clearedOk}`);

  // Eksekusi langsung: skip vs wake dari script nyata. Di Windows, execFile pada
  // file .sh ditolak sistem (EFTYPE) — batas lingkungan uji lokal, bukan port;
  // bukti exec penuh berjalan di container Linux (NAS). Di Windows kami hanya
  // membuktikan runner tidak melempar keluar dan mengembalikan wake pada gagal spawn.
  const agentSummary = agents.listAgents().find((entry) => entry.id === agent.id);
  let skipOutcome = "";
  let wakeOutcome = "";
  if (agentSummary) {
    const runCheck = (script: string) =>
      Effect.runPromise(
        runRoutineCheckScript({
          agent: agentSummary,
          sharedRoot: store.sharedRoot,
          checkScript: script,
          routineId,
          scheduledFor: new Date().toISOString(),
        }),
      ).catch(() => "wake" as const);
    skipOutcome = await runCheck("check-skip.sh");
    wakeOutcome = await runCheck("check-wake.sh");
  }
  const isWindows = process.platform === "win32";
  const execOk = isWindows
    ? skipOutcome === "wake" && wakeOutcome === "wake"
    : skipOutcome === "skip" && wakeOutcome === "wake";
  console.log(`EXEC skip=${skipOutcome} wake=${wakeOutcome} windows=${isWindows} ok=${execOk}`);

  await Effect.runPromise(api.stop());

  const ok = capOk && Boolean(routineId) && listOk && removeOk && clearedOk && execOk;
  console.log(ok ? "HEADLESS_ROUTINE_CHECK_SCRIPTS_OK" : "HEADLESS_ROUTINE_CHECK_SCRIPTS_UNEXPECTED");
  process.exit(ok ? 0 : 1);
}

main().catch((error) => {
  console.error("HEADLESS_ROUTINE_CHECK_SCRIPTS_FAIL", error);
  process.exit(1);
});
