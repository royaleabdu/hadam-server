import { join } from "node:path";
import { Effect } from "effect";
import { OpenBotDatabase } from "../src/backend/openbot-database";
import { AgentStore } from "../src/backend/agent-store";
import { MailboxStore } from "../src/backend/mailbox-store";
import { AgentService } from "../src/backend/agent-service";
import { e2eDataDir } from "./e2e-data-dir";

function makeBrowserStub(): unknown {
  const fn = (): unknown => makeBrowserStub();
  return new Proxy(fn, {
    get: () => makeBrowserStub(),
    apply: () => makeBrowserStub(),
    construct: () => makeBrowserStub(),
  });
}

async function main(): Promise<void> {
  const userDataPath = await e2eDataDir("hadam-agent-service-");
  const database = new OpenBotDatabase(userDataPath, null);
  const store = new AgentStore(userDataPath, join(userDataPath, "OpenBot"), database);
  await Effect.runPromise(store.initialize());
  const mailbox = new MailboxStore(userDataPath, store.sharedRoot, store.database);
  await Effect.runPromise(mailbox.initialize());

  const service = new AgentService({
    store,
    mailbox,
    browser: makeBrowserStub() as never,
  });
  await Effect.runPromise(service.initialize());
  const agents = service.listAgents();
  console.log(`AGENTS ${agents.length}`);
  console.log("AGENT_SERVICE_OK");
  process.exit(0);
}

main().catch((error) => {
  console.error("AGENT_SERVICE_FAIL", error);
  process.exit(1);
});