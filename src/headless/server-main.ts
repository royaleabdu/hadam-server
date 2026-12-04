import { chmod, mkdir } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { randomBytes } from "node:crypto";
import { Effect } from "effect";
import { createOpenBotLogger } from "@openbot/logging";
import { OpenBotDatabase } from "../backend/openbot-database";
import { AgentStore } from "../backend/agent-store";
import { MailboxStore } from "../backend/mailbox-store";
import { AgentService } from "../backend/agent-service";
import { TeamStore, TEAM_STORE_FILE } from "../main/team-store";
import { TeamApiServer } from "../main/team-api-server";
import { TeamWebRtcHostGateway } from "../main/team-webrtc-host-gateway";
import { RemoteWorkflowError } from "../main/remote-service-effects";
import { isFinalClientError } from "../main/central-auth-manager";
import { NodeTeamWebRtcBridge } from "./node-team-webrtc-bridge";
import { createHeadlessCentralAuthManager } from "./account-access";
import { createControlServer, type ControlServer } from "./control-server";
import { createHostStub } from "./host-stub";

const logger = createOpenBotLogger("server-main");
const VERSION = process.env.HADAM_VERSION?.trim() || "0.0.0";
const CONTROL_SOCKET_FILE = "control.sock";
const RECONNECT_DELAY_MS = 5_000;

function makeStub(): unknown {
  const fn = (): unknown => makeStub();
  return new Proxy(fn, { get: () => makeStub(), apply: () => makeStub(), construct: () => makeStub() });
}

const toWorkflowError = (cause: unknown): RemoteWorkflowError => new RemoteWorkflowError({ cause });

function dataDir(): string {
  return process.env.HADAM_DATA_DIR?.trim() || "/data";
}

function runtimeDir(): string {
  const fromEnv = process.env.XDG_RUNTIME_DIR?.trim() ?? "";
  return isAbsolute(fromEnv) ? fromEnv : join(dataDir(), "run");
}

interface Stack {
  centralAuth: ReturnType<typeof createHeadlessCentralAuthManager>;
  teamStore: TeamStore;
  api: TeamApiServer;
  localApiPort: number;
  identity: { serverId: string; serverName: string; publicKey: string };
}

async function buildStack(): Promise<Stack> {
  const dir = dataDir();
  const database = new OpenBotDatabase(dir, null);
  const store = new AgentStore(dir, join(dir, "OpenBot"), database);
  await Effect.runPromise(store.initialize());
  const mailbox = new MailboxStore(dir, store.sharedRoot, store.database);
  await Effect.runPromise(mailbox.initialize());
  const agents = new AgentService({
    store,
    mailbox,
    browser: makeStub() as never,
    ...(process.env.HADAM_DEFAULT_PROVIDER ? { preferredProvider: process.env.HADAM_DEFAULT_PROVIDER as never } : {}),
    ...(process.env.HADAM_DEFAULT_MODEL ? { preferredModel: process.env.HADAM_DEFAULT_MODEL as never } : {}),
  });
  await Effect.runPromise(agents.initialize());

  const teamStore = new TeamStore(join(dir, TEAM_STORE_FILE));
  await Effect.runPromise(teamStore.initialize());
  if (!teamStore.configured) {
    await Effect.runPromise(teamStore.configure("Hadam Server", "owner", randomBytes(18).toString("base64url")));
    logger.info("Host identity created.");
  }
  const identity = teamStore.getIdentity();
  const ownerMembershipId = teamStore.getOwnerMemberId();
  if (!identity || !ownerMembershipId) throw new Error("Host identity or owner membership missing.");

  const centralAuth = createHeadlessCentralAuthManager({ confirmSessionAtStart: false });
  await Effect.runPromise(centralAuth.initialize());

  const api = new TeamApiServer({
    store: teamStore,
    agents: agents as never,
    mailbox: mailbox as never,
    browser: makeStub() as never,
    hiddenAgents: agents as never,
    appVersion: VERSION,
  });
  const localApiPort = await Effect.runPromise(api.start());
  return { centralAuth, teamStore, api, localApiPort, identity };
}

async function ensureRegistered(stack: Stack): Promise<void> {
  if (stack.centralAuth.getState().status !== "signed_in") {
    logger.warn("Account is signed out. Run `openbot login`.");
    return;
  }
  await Effect.runPromise(
    stack.centralAuth.registerRemoteHost({
      hostId: stack.identity.serverId,
      name: stack.identity.serverName,
      ownerMembershipId: stack.teamStore.getOwnerMemberId()!,
      devicePublicKey: stack.identity.publicKey,
      automatic: true,
    }),
  );
}

async function publishLoop(stack: Stack): Promise<void> {
  const bridge = new NodeTeamWebRtcBridge();
  const gateway = new TeamWebRtcHostGateway({
    bridge,
    store: stack.teamStore,
    appVersion: VERSION,
    transferDirectory: join(dataDir(), "transfers"),
    renewSignal: (hostId, failedSignalUrl) =>
      Effect.mapError(
        failedSignalUrl === undefined
          ? stack.centralAuth.issueRemoteHostTicket(hostId, {})
          : stack.centralAuth.issueRemoteHostTicket(hostId, { failedSignalUrl }),
        toWorkflowError,
      ),
    renewalRefused: isFinalClientError,
    verifyClientTicket: (ticket) => Effect.mapError(stack.centralAuth.verifyRemoteSessionTicket(ticket), toWorkflowError),
    onSignalRecoveryFailure: (_error, reason) => logger.warn(`Signal recovery failed: ${reason}.`),
  });

  for (;;) {
    if (stack.centralAuth.getState().status !== "signed_in") {
      await new Promise((resolve) => setTimeout(resolve, RECONNECT_DELAY_MS));
      await ensureRegistered(stack);
      continue;
    }
    let bootstrap: { signalUrl: string; ticket: string };
    try {
      bootstrap = await Effect.runPromise(stack.centralAuth.issueRemoteHostTicket(stack.identity.serverId, {}));
    } catch (error) {
      logger.warn(`Could not issue host ticket: ${error instanceof Error ? error.message : String(error)}`);
      await new Promise((resolve) => setTimeout(resolve, RECONNECT_DELAY_MS));
      continue;
    }
    const ready = new Promise<void>((resolve) => bridge.on("signalReady", () => resolve()));
    Effect.runFork(gateway.start({ hostId: stack.identity.serverId, signalUrl: bootstrap.signalUrl, ticket: bootstrap.ticket, localApiPort: stack.localApiPort }));
    await ready;
    logger.info("Host is online on Signal.");
    await new Promise((resolve) => bridge.on("signalClosed", () => resolve()));
    logger.warn("Signal closed. Reconnecting.");
    await Effect.runPromise(gateway.stop().pipe(Effect.ignore));
    await new Promise((resolve) => setTimeout(resolve, RECONNECT_DELAY_MS));
  }
}

async function main(): Promise<void> {
  const dir = runtimeDir();
  await mkdir(dir, { recursive: true, mode: 0o700 });
  await chmod(dir, 0o700);

  const stack = await buildStack();
  const host = createHostStub();
  const control: ControlServer = createControlServer({
    version: VERSION,
    centralAuth: stack.centralAuth,
    host,
    onError: (message, error) => logger.warn(`${message} ${error instanceof Error ? error.message : String(error)}`),
  });

  const tcp = process.env.HADAM_CONTROL_TCP?.trim() ?? "";
  if (/^[0-9]+$/u.test(tcp)) {
    await control.listenTcp(Number(tcp));
    logger.info(`Control (dev TCP) on 127.0.0.1:${tcp}.`);
  } else {
    await control.listen(join(dir, CONTROL_SOCKET_FILE));
    logger.info(`Control socket at ${join(dir, CONTROL_SOCKET_FILE)}.`);
  }

  await ensureRegistered(stack);
  void publishLoop(stack);
}

main().catch((error) => {
  logger.warn(`Server failed to start: ${error instanceof Error ? error.stack : String(error)}`);
  process.exit(1);
});