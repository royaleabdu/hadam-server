import { createServer } from "node:http";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { Effect } from "effect";
import { TeamStore, TEAM_STORE_FILE } from "../src/main/team-store";
import { createHeadlessCentralAuthManager } from "../src/headless/account-access";
import { NodeTeamWebRtcBridge } from "../src/headless/node-team-webrtc-bridge";
import { TeamWebRtcHostGateway } from "../src/main/team-webrtc-host-gateway";
import { RemoteWorkflowError } from "../src/main/remote-service-effects";
import { isFinalClientError } from "../src/main/central-auth-manager";
import { e2eDataDir } from "./e2e-data-dir";

const VERSION = process.env.HADAM_VERSION?.trim() || "0.0.0";
const APP_VERSION = VERSION;

function startLocalApi(): Promise<{ port: number; close: () => void }> {
  const server = createServer((request, response) => {
    const path = request.url?.split("?")[0] ?? "/";
    if (request.method === "GET" && path === "/v1/compatibility") {
      const body = JSON.stringify({ protocol: 10, capabilities: [], appVersion: APP_VERSION });
      response.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
      response.end(body);
      return;
    }
    response.writeHead(404, { "content-type": "application/json" });
    response.end(JSON.stringify({ error: "not_found" }));
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const port = (server.address() as { port: number }).port;
      resolve({ port, close: () => server.close() });
    });
  });
}

function toWorkflowError(cause: unknown): RemoteWorkflowError {
  return new RemoteWorkflowError({ cause });
}

async function main(): Promise<void> {
  const dataDir = await e2eDataDir("hadam-publish-");
  const store = new TeamStore(join(dataDir, TEAM_STORE_FILE));
  await Effect.runPromise(store.initialize());
  if (!store.configured) {
    await Effect.runPromise(store.configure("Hadam Server", "owner", randomBytes(18).toString("base64url")));
    console.log("IDENTITY_CREATED");
  }
  const identity = store.getIdentity();
  const ownerMembershipId = store.getOwnerMemberId();
  if (!identity || !ownerMembershipId) throw new Error("Host identity or owner membership missing.");

  const centralAuth = createHeadlessCentralAuthManager({ confirmSessionAtStart: false });
  await Effect.runPromise(centralAuth.initialize());
  if (centralAuth.getState().status !== "signed_in") throw new Error("Account not signed in.");

  const registration = await Effect.runPromise(
    centralAuth.registerRemoteHost({
      hostId: identity.serverId,
      name: identity.serverName,
      ownerMembershipId,
      devicePublicKey: identity.publicKey,
      automatic: true,
    }),
  );
  console.log(`HOST_REGISTERED ${registration.hostId}`);

  const bridge = new NodeTeamWebRtcBridge();
  const api = await startLocalApi();
  const gateway = new TeamWebRtcHostGateway({
    bridge,
    store,
    appVersion: APP_VERSION,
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
    onSignalRecoveryFailure: (error, reason) => console.log(`SIGNAL_RECOVERY_FAILED ${reason} ${error.message}`),
  });

  const bootstrap = await Effect.runPromise(centralAuth.issueRemoteHostTicket(identity.serverId, {}));
  console.log(`SIGNAL_URL ${bootstrap.signalUrl}`);

  const ready = new Promise<void>((resolve, reject) => {
    bridge.on("signalReady", () => resolve());
    bridge.on("error", (_peerId, code, message) => reject(new Error(`signal error ${code}: ${message}`)));
    setTimeout(() => reject(new Error("signal ready timeout")), 30_000);
  });

  Effect.runFork(gateway.start({ hostId: identity.serverId, signalUrl: bootstrap.signalUrl, ticket: bootstrap.ticket, localApiPort: api.port }));
  await ready;
  console.log("PUBLISH_SIGNAL_READY");
  await Effect.runPromise(gateway.stop());
  api.close();
  console.log("PUBLISH_OK");
  process.exit(0);
}

main().catch((error) => {
  console.error("PUBLISH_FAIL", error);
  process.exit(1);
});