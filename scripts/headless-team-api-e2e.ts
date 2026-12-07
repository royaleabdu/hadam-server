import { join } from "node:path";
import { Effect } from "effect";
import { OpenBotDatabase } from "../src/backend/openbot-database";
import { AgentStore } from "../src/backend/agent-store";
import { MailboxStore } from "../src/backend/mailbox-store";
import { AgentService } from "../src/backend/agent-service";
import { TeamStore, TEAM_STORE_FILE } from "../src/main/team-store";
import { TeamApiServer } from "../src/main/team-api-server";
import { randomBytes } from "node:crypto";
import { e2eDataDir } from "./e2e-data-dir";

function makeStub(): unknown {
  const fn = (): unknown => makeStub();
  return new Proxy(fn, { get: () => makeStub(), apply: () => makeStub(), construct: () => makeStub() });
}

async function get(port: number, path: string, headers: Record<string, string> = {}): Promise<{ status: number; body: string }> {
  const response = await fetch(`http://127.0.0.1:${port}${path}`, { headers });
  return { status: response.status, body: await response.text() };
}

async function main(): Promise<void> {
  const userDataPath = await e2eDataDir("hadam-team-api-");
  const database = new OpenBotDatabase(userDataPath, null);
  const store = new AgentStore(userDataPath, join(userDataPath, "OpenBot"), database);
  await Effect.runPromise(store.initialize());
  const mailbox = new MailboxStore(userDataPath, store.sharedRoot, store.database);
  await Effect.runPromise(mailbox.initialize());
  const agents = new AgentService({ store, mailbox, browser: makeStub() as never });
  await Effect.runPromise(agents.initialize());

  const teamStore = new TeamStore(join(userDataPath, TEAM_STORE_FILE));
  await Effect.runPromise(teamStore.initialize());
  if (!teamStore.configured) {
    await Effect.runPromise(teamStore.configure("Hadam Server", "owner", randomBytes(18).toString("base64url")));
  }

  const api = new TeamApiServer({
    store: teamStore,
    agents: agents as never,
    mailbox: mailbox as never,
    browser: makeStub() as never,
    appVersion: "0.0.0",
  });
  const port = await Effect.runPromise(api.start());
  console.log(`API_PORT ${port}`);

  const compat = await get(port, "/v1/compatibility");
  console.log(`COMPAT ${compat.status}`);
  const agentList = await get(port, "/v1/agents");
  console.log(`AGENTS_ROUTE ${agentList.status}`);

  await Effect.runPromise(api.stop());
  const ok = compat.status === 200 && (agentList.status === 426 || agentList.status === 401);
  console.log(ok ? "TEAM_API_OK" : "TEAM_API_UNEXPECTED");
  process.exit(ok ? 0 : 1);
}

main().catch((error) => {
  console.error("TEAM_API_FAIL", error);
  process.exit(1);
});