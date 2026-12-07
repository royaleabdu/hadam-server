import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { Effect } from "effect";
import { TeamStore, TEAM_STORE_FILE } from "../src/main/team-store";
import { createHeadlessCentralAuthManager } from "../src/headless/account-access";
import { e2eDataDir } from "./e2e-data-dir";

async function main(): Promise<void> {
  const dataDir = await e2eDataDir("hadam-publish-credential-");
  const store = new TeamStore(join(dataDir, TEAM_STORE_FILE));
  await Effect.runPromise(store.initialize());

  if (!store.configured) {
    await Effect.runPromise(store.configure("Hadam Server", "owner", randomBytes(18).toString("base64url")));
    console.log("IDENTITY_CREATED");
  } else {
    console.log("IDENTITY_EXISTS");
  }
  const identity = store.getIdentity();
  if (!identity) throw new Error("No host identity.");

  const centralAuth = createHeadlessCentralAuthManager({ confirmSessionAtStart: false });
  await Effect.runPromise(centralAuth.initialize());
  const state = centralAuth.getState();
  if (state.status !== "signed_in") throw new Error(`Account not signed in: ${state.status}`);

  const bootstrap = await Effect.runPromise(centralAuth.issueRemoteHostTicket(identity.serverId, {}));
  const looksValid = bootstrap.signalUrl.startsWith("wss://") && bootstrap.ticket.length > 20;
  console.log(`SIGNAL_URL ${bootstrap.signalUrl}`);
  console.log(`TICKET_LEN ${bootstrap.ticket.length}`);
  console.log(looksValid ? "PUBLISH_CREDENTIAL_OK" : "PUBLISH_CREDENTIAL_INVALID");
  process.exit(looksValid ? 0 : 1);
}

main().catch((error) => {
  console.error("PUBLISH_CREDENTIAL_FAIL", error);
  process.exit(1);
});