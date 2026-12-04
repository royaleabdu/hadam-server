import { join } from "node:path";
import { Effect } from "effect";
import { OpenBotDatabase } from "../src/backend/openbot-database";
import { AgentStore } from "../src/backend/agent-store";
import { MailboxStore } from "../src/backend/mailbox-store";

async function main(): Promise<void> {
  const userDataPath = process.env.HADAM_DATA_DIR?.trim() || "/data";
  const database = new OpenBotDatabase(userDataPath, null);
  const store = new AgentStore(userDataPath, join(userDataPath, "OpenBot"), database);
  await Effect.runPromise(store.initialize());
  console.log(`SHARED_ROOT ${store.sharedRoot}`);

  const mailbox = new MailboxStore(userDataPath, store.sharedRoot, store.database);
  await Effect.runPromise(mailbox.initialize());
  console.log("MAILBOX_INITIALIZED");
  console.log("MAILBOX_OK");
  process.exit(0);
}

main().catch((error) => {
  console.error("MAILBOX_FAIL", error);
  process.exit(1);
});