import { createServer } from "node:http";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { Effect } from "effect";
import { OpenBotDatabase } from "../src/backend/openbot-database";
import { AgentStore } from "../src/backend/agent-store";
import { MailboxStore } from "../src/backend/mailbox-store";
import { AgentService } from "../src/backend/agent-service";
import { TeamStore, TEAM_STORE_FILE } from "../src/main/team-store";
import { TeamApiServer } from "../src/main/team-api-server";
import { TeamWebRtcHostGateway } from "../src/main/team-webrtc-host-gateway";
import { NodeTeamWebRtcBridge } from "../src/headless/node-team-webrtc-bridge";
import { createHeadlessCentralAuthManager } from "../src/headless/account-access";
import { RemoteWorkflowError } from "../src/main/remote-service-effects";
import { isFinalClientError } from "../src/main/central-auth-manager";
import { e2eDataDir } from "./e2e-data-dir";

const VERSION = process.env.HADAM_VERSION?.trim() || "0.0.0";

function makeStub(): unknown {
  const fn = (): unknown => makeStub();
  return new Proxy(fn, { get: () => makeStub(), apply: () => makeStub(), construct: () => makeStub() });
}

const toWorkflowError = (cause: unknown): RemoteWorkflowError => new RemoteWorkflowError({ cause });

async function main(): Promise<void> {
  const dataDir = await e2eDataDir("hadam-host-");

  const database = new OpenBotDatabase(dataDir, null);
  const store = new AgentStore(dataDir, join(dataDir, "OpenBot"), database);
  await Effect.runPromise(store.initialize());
  const mailbox = new MailboxStore(dataDir, store.sharedRoot, store.database);
  await Effect.runPromise(mailbox.initialize());
  const agents = new AgentService({ store, mailbox, browser: makeStub() as never });
  await Effect.runPromise(agents.initialize());

  const teamStore = new TeamStore(join(dataDir, TEAM_STORE_FILE));
  await Effect.runPromise(teamStore.initialize());
  if (!teamStore.configured) {
    await Effect.runPromise(teamStore.configure("Hadam Server", "owner", randomBytes(18).toString("base64url")));
  }
  const identity = teamStore.getIdentity();
  const ownerMembershipId = teamStore.getOwnerMemberId();
  if (!identity || !ownerMembershipId) throw new Error("Identity/owner missing.");

  const centralAuth = createHeadlessCentralAuthManager({ confirmSessionAtStart: false });
  await Effect.runPromise(centralAuth.initialize());
  if (centralAuth.getState().status !== "signed_in") throw new Error("Not signed in.");

  await Effect.runPromise(
    centralAuth.registerRemoteHost({
      hostId: identity.serverId,
      name: identity.serverName,
      ownerMembershipId,
      devicePublicKey: identity.publicKey,
      automatic: true,
    }),
  );
  console.log("HOST_REGISTERED");

  const api = new TeamApiServer({
    store: teamStore,
    agents: agents as never,
    mailbox: mailbox as never,
    browser: makeStub() as never,
    appVersion: VERSION,
  });
  const localApiPort = await Effect.runPromise(api.start());
  console.log(`LOCAL_API_PORT ${localApiPort}`);

  const bridge = new NodeTeamWebRtcBridge();
  const gateway = new TeamWebRtcHostGateway({
    bridge,
    store: teamStore,
    appVersion: VERSION,
    transferDirectory: join(dataDir, "transfers"),
    renewSignal: (hostId, failedSignalUrl) =>
      Effect.mapError(
        failedSignalUrl === undefined
          ? centralAuth.issueRemoteHostTicket(hostId, {})
          : centralAuth.issueRemoteHostTicket(hostId, { failedSignalUrl }),
        toWorkflowError,
      ),
    renewalRefused: isFinalClientError,
    verifyClientTicket: (ticket) => Effect.mapError(centralAuth.verifyRemoteSessionTicket(ticket), toWorkflowError),
    onSignalRecoveryFailure: (error, reason) => console.log(`SIGNAL_RECOVERY_FAILED ${reason}`),
  });

  const bootstrap = await Effect.runPromise(centralAuth.issueRemoteHostTicket(identity.serverId, {}));
  const ready = new Promise<void>((resolve, reject) => {
    bridge.on("signalReady", () => resolve());
    bridge.on("error", (_p, code, message) => reject(new Error(`signal ${code}: ${message}`)));
    setTimeout(() => reject(new Error("signal ready timeout")), 30_000);
  });
  Effect.runFork(gateway.start({ hostId: identity.serverId, signalUrl: bootstrap.signalUrl, ticket: bootstrap.ticket, localApiPort }));
  await ready;
  console.log("HOST_ONLINE");
  console.log("INTEGRATED_HOST_OK");
  await Effect.runPromise(gateway.stop());
  await Effect.runPromise(api.stop());
  process.exit(0);
}

main().catch((error) => {
  console.error("INTEGRATED_HOST_FAIL", error);
  process.exit(1);
});