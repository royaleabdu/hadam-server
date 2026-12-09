// Headless Apps services (Slice C): rakit MessagingService + GitHubConnectorService +
// PluginCatalogService untuk TeamApiServer dari AgentService/centralAuth/teamStore yang
// sudah ada di headless. Tanpa ini kapabilitas connectors-v1 dan plugin-catalog-v1
// mati di headless (gate `options.connectors !== undefined` dan
// `pluginCatalogLoaded() === true` di team-api-server) sehingga APK menampilkan
// "runs an older OpenBot version that cannot connect apps" untuk bagian Apps.
// Tiru createMessagingServices desktop (application-services.ts) — di headless
// accountSession adalah centralAuth itu sendiri (tidak ada localServerChild),
 // readHostId dari teamStore, dan openExternal adalah no-op terlog (tidak ada browser).
import { join } from "node:path";
import { Effect, Fiber } from "effect";
import { MessagingService } from "../backend/messaging/messaging-service";
import { MessagingCredentialStore } from "../main/messaging-credential-store";
import { SignalIngress } from "../main/signal-ingress";
import { loadIngressQueueKey } from "../main/ingress-queue-key";
import { WhatsAppRuntime } from "../backend/messaging/whatsapp/whatsapp-runtime";
import { makeWASocket } from "@openbot/whatsapp/baileys";
import { slackDriver } from "../backend/messaging/slack/slack-driver";
import { discordDriver } from "../backend/messaging/discord/discord-driver";
import { telegramDriver } from "../backend/messaging/telegram/telegram-driver";
import { whatsAppDriver } from "../backend/messaging/whatsapp/whatsapp-driver";
import { WhatsAppAgentRuntime, whatsAppAgentDriver } from "../backend/messaging/whatsapp-agent/whatsapp-agent-driver";
import { GitHubConnectorService } from "../main/github-connector-service";
import { GitHubConnectorStore } from "../main/github-connector-store";
import { githubAppConfig } from "../main/github-connector-config";
import { centralAuthApiUrl } from "../main/account-service-access";
import { GitHubRelay } from "../main/github-relay";
import { PluginCatalogService } from "../main/plugin-catalog-service";
import { loadCatalogPluginServers } from "../main/analytics-plugin-catalog";
import { makeOpenBotSignalRepository } from "@openbot/whatsapp/signal-repository";
import type { AgentService } from "../backend/agent-service";
import type { SecretStorageCipher } from "../main/secret-storage-cipher";
import type { CentralAuthManager } from "../main/central-auth-manager";
import type { SidebarLayoutStore } from "../backend/sidebar-layout-store";
import type { TeamStore } from "../main/team-store";
import { toRemoteWorkflowError } from "../main/remote-service-effects";
import { SlackConnectFailed, toSlackConnectFailed } from "../backend/messaging/slack/slack-connect";
import { DiscordConnectFailed, toDiscordConnectFailed } from "../backend/messaging/discord/discord-connect";
import { MessagingOperationFailed } from "../backend/messaging/messaging-service";
import { decodeRecord, requiredString } from "@openbot/contracts/ipc-decoding";
import { sourceText } from "@openbot/i18n/source";
import { createOpenBotLogger } from "@openbot/logging";
import { runCauseEffect } from "../backend/effect-boundary";

const logger = createOpenBotLogger("headless-apps");

const MESSAGING_CREDENTIAL_FILE = "openbot-messaging-credentials-v1.json";
const INGRESS_QUEUE_KEY_FILE = "openbot-ingress-queue-key-v1.json";
const GITHUB_CONNECTOR_FILE = "openbot-github-connector-v1.json";

export interface HeadlessAppsDependencies {
  services: AgentService;
  centralAuth: CentralAuthManager;
  teamStore: TeamStore;
  cipher: SecretStorageCipher;
  sidebarLayout: SidebarLayoutStore;
  dataDir: string;
}

export interface HeadlessAppsServices {
  messaging: MessagingService;
  github: GitHubConnectorService;
  pluginCatalog: PluginCatalogService;
  signalIngress: SignalIngress;
  connectors: {
    github: Pick<
      GitHubConnectorService,
      "status" | "pages" | "connect" | "cancel" | "disconnect" | "repositories"
    >;
    messaging: MessagingService;
  };
  pluginCatalogLoaded: () => boolean;
  stop: () => Promise<void>;
}

export async function buildHeadlessAppsServices(
  deps: HeadlessAppsDependencies,
): Promise<HeadlessAppsServices> {
  const { services, centralAuth, teamStore, cipher, sidebarLayout, dataDir } = deps;
  const readHostId = (): string | null => teamStore.getIdentity()?.serverId ?? null;
  const openExternal = (_url: string): Promise<void> => Promise.resolve();

  const messagingCredentials = new MessagingCredentialStore(join(dataDir, MESSAGING_CREDENTIAL_FILE), cipher);
  const messagingCredentialLoadError = await Effect.runPromise(messagingCredentials.load());
  if (messagingCredentialLoadError)
    logger.warn(`OpenBot could not read all of the messaging token file (${messagingCredentialLoadError.name}).`);

  // GitHub connector dibangun dulu: GitHubRelay membaca tokennya.
  const github = new GitHubConnectorService({
    app: githubAppConfig(),
    store: new GitHubConnectorStore(join(dataDir, GITHUB_CONNECTOR_FILE), cipher),
    toolDirectory: join(dataDir, "provider-state", "github"),
    apiUrl: centralAuthApiUrl(),
    openExternal,
  });
  await runCauseEffect(github.load());

  const signalIngress = new SignalIngress({
    hostId: readHostId,
    signedIn: () => {
      const hostId = readHostId();
      if (hostId && centralAuth.hostSiteCredential(hostId)) return true;
      try {
        centralAuth.getSignedInUser();
        return true;
      } catch {
        return false;
      }
    },
    issueTicket: (hostId) => centralAuth.issueRemoteHostTicket(hostId).pipe(toRemoteWorkflowError),
    issueSlackRoute: (hostId) => centralAuth.issueSlackRoute(hostId).pipe(toRemoteWorkflowError),
    issueDiscordRoute: (hostId) => centralAuth.issueDiscordRoute(hostId).pipe(toRemoteWorkflowError),
    issueWebhookRoute: (hostId) => centralAuth.issueWebhookRoute(hostId).pipe(toRemoteWorkflowError),
    issueTelegramRoute: (hostId) => centralAuth.issueTelegramRoute(hostId).pipe(toRemoteWorkflowError),
    issueIngressTickets: (hostId, routes, ingressHome) =>
      centralAuth.issueIngressTickets(hostId, routes, ingressHome).pipe(toRemoteWorkflowError),
    issueGitHubRoute: (hostId) => githubRelay.issueRoute(hostId),
    queueKey: () => loadIngressQueueKey(join(dataDir, INGRESS_QUEUE_KEY_FILE), cipher),
  });

  const githubRelay = new GitHubRelay({
    account: centralAuth,
    githubToken: () => github.accessToken(),
    ingress: () => signalIngress,
  });

  const whatsapp = new WhatsAppRuntime({
    root: join(dataDir, "whatsapp"),
    createSocket: (config) => makeWASocket(config),
    makeSignalRepository: makeOpenBotSignalRepository,
  });

  const whatsappAgent = new WhatsAppAgentRuntime({
    origin: process.env.OPENBOT_DEV_WHATSAPP_AGENT_API_URL || undefined,
  });

  const accountSession = centralAuth;
  const messaging = new MessagingService({
    threads: services.messaging,
    agents: {
      listAgents: () => services.listAgents(),
      respondToApproval: (input) => services.respondToApproval(input, { owner: false }),
      approvalExecutionThreadId: (requestId) => services.approvalExecutionThreadId(requestId),
      onEvent: (listener) => {
        services.on("event", listener);
        return () => services.off("event", listener);
      },
      createAgentProfile: (input) => services.createAgentProfile(input),
      createMemory: (input) => services.createMemory(input),
      ensureDeletable: (agentId) => services.ensureAgentDeletable(agentId),
      deleteAgent: (agentId) => services.deleteAgent(agentId),
      sidebarChatIds: () => services.sidebarChatIds(),
    },
    credentials: messagingCredentials,
    drivers: [
      slackDriver({ ingress: signalIngress }),
      discordDriver({ ingress: signalIngress }),
      telegramDriver({ ingress: signalIngress, history: services.messaging.history }),
      whatsAppDriver({ runtime: whatsapp }),
      whatsAppAgentDriver({ runtime: whatsappAgent }),
    ],
    downloadsRoot: join(dataDir, "messaging-downloads"),
    statusPath: join(dataDir, "openbot-messaging-status-v1.json"),
    ingress: signalIngress,
    whatsapp,
    whatsappAgent,
    sidebar: sidebarLayout,
    slackApp: {
      authorize: (input) =>
        Effect.suspend(() => {
          const hostId = readHostId();
          if (!hostId)
            return Effect.fail(
              new SlackConnectFailed({ cause: new Error(sourceText("error.messaging.relayUnavailable")) }),
            );
          return accountSession
            .requestAuthorized(
              "/v2/slack/authorize",
              {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ hostId, ...input }),
              },
              (value) => requiredString(decodeRecord(value, "Slack sign-in"), "authorizeUrl"),
            )
            .pipe(toSlackConnectFailed);
        }),
      unlink: (workspaceId) =>
        Effect.suspend(() => {
          const hostId = readHostId();
          return hostId
            ? centralAuth.unlinkSlackWorkspace(hostId, workspaceId).pipe(toSlackConnectFailed)
            : Effect.void;
        }),
      openExternal,
    },
    discordApp: {
      authorize: (input) =>
        Effect.suspend(() => {
          const hostId = readHostId();
          if (!hostId)
            return Effect.fail(
              new DiscordConnectFailed({ cause: new Error(sourceText("error.messaging.discordRelayUnavailable")) }),
            );
          return accountSession
            .requestAuthorized(
              "/v2/discord/authorize",
              {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ hostId, ...input }),
              },
              (value) => requiredString(decodeRecord(value, "Discord sign-in"), "authorizeUrl"),
            )
            .pipe(toDiscordConnectFailed);
        }),
      unlink: (guildId) =>
        Effect.suspend(() => {
          const hostId = readHostId();
          return hostId ? centralAuth.unlinkDiscordGuild(hostId, guildId).pipe(toDiscordConnectFailed) : Effect.void;
        }),
      openExternal,
    },
    telegramApp: {
      createLink: () =>
        Effect.suspend(() => {
          const hostId = readHostId();
          if (!hostId)
            return Effect.fail(
              new MessagingOperationFailed({
                cause: new Error(sourceText("error.messaging.telegramRelayUnavailable")),
              }),
            );
          return centralAuth.createTelegramLink(hostId).pipe(
            Effect.mapError(({ cause }) => {
              const notConfigured =
                cause instanceof Error && "code" in cause && cause.code === "telegram_not_configured";
              return new MessagingOperationFailed({
                cause: notConfigured ? new Error(sourceText("error.messaging.telegramServiceUnavailable")) : cause,
              });
            }),
          );
        }),
      unlink: (chatId) =>
        Effect.suspend(() => {
          const hostId = readHostId();
          return hostId
            ? centralAuth
                .unlinkTelegramChat(hostId, chatId)
                .pipe(Effect.mapError((error) => new MessagingOperationFailed({ cause: error.cause })))
            : Effect.void;
        }),
      openExternal,
    },
  });
  void runCauseEffect(messaging.start()).catch((error) =>
    logger.warn("Messaging connections did not start.", error instanceof Error ? error.message : String(error)),
  );

  const pluginCatalog = new PluginCatalogService({
    bundled: await Effect.runPromise(loadCatalogPluginServers(join(dataDir, "..", "resources", "plugin-catalog"))).catch(
      () => [],
    ),
    resolveApiUrl: (path) => centralAuth.resolveApiUrl(path),
  });
  const pluginCatalogRefresh = Effect.runFork(pluginCatalog.refreshLoop());

  return {
    messaging,
    github,
    pluginCatalog,
    signalIngress,
    connectors: { github, messaging },
    pluginCatalogLoaded: () => pluginCatalog.loaded(),
    stop: async () => {
      await Effect.runPromise(Fiber.interrupt(pluginCatalogRefresh)).catch(() => undefined);
      await Effect.runPromise(messaging.stop()).catch(() => undefined);
      await Effect.runPromise(github.dispose()).catch(() => undefined);
      await Effect.runPromise(signalIngress.dispose()).catch(() => undefined);
      githubRelay.stop();
    },
  };
}
