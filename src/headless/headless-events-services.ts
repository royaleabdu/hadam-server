// Headless webhook events (cherry-pick 0.87 Fase 3 slice 1): rakit HostEventsService +
// WebhookRelay + HostEventsRuntime + domain kustom untuk TeamApiServer dari AgentService/
// centralAuth/teamStore/SignalIngress yang sudah ada di headless. Tanpa ini webhook
// routines mati total (kapabilitas events/webhook-* tidak teriklankan).
// Tiru application-services.ts desktop (Webhooks block) versi headless.
import { join } from "node:path";
import { Effect } from "effect";
import type { AgentService } from "../backend/agent-service";
import type { WorkflowsHandle } from "../backend/workflows/workflows";
import type { TeamStore } from "../main/team-store";
import type { CentralAuthManager } from "../main/central-auth-manager";
import type { SecretStorageCipher } from "../main/secret-storage-cipher";
import type { SignalIngress } from "../main/signal-ingress";
import { HostEventsRuntime } from "../main/host-events-runtime";
import { HostEventsService, hostAgentWebhookKeys } from "../main/host-events-service";
import { WebhookRelay } from "../main/webhook-relay";
import { hostWebhookDomain, WEBHOOK_DOMAIN_PREFERENCE_FILE } from "../main/webhook-domain";
import { webhookEventFiles, WEBHOOK_EVENT_FILES_DIRECTORY } from "../main/webhook-event-files";
import { toRemoteWorkflowError } from "../main/remote-service-effects";
import { runCauseEffect } from "../backend/effect-boundary";

export interface HeadlessEventsDependencies {
  services: AgentService;
  centralAuth: CentralAuthManager;
  teamStore: TeamStore;
  cipher: SecretStorageCipher;
  signalIngress: SignalIngress;
  workflows: WorkflowsHandle;
  agentApiKeys: import("../backend/agent-api-keys").AgentApiKeys;
  dataDir: string;
}

export interface HeadlessEventsServices {
  events: HostEventsService;
  stop: () => Promise<void>;
  syncRoutes: (input: { all: boolean }) => void;
}

export async function buildHeadlessEventsServices(
  deps: HeadlessEventsDependencies,
): Promise<HeadlessEventsServices> {
  const { services, centralAuth, teamStore, cipher, signalIngress, workflows, agentApiKeys, dataDir } = deps;
  const readHostId = (): string | null => teamStore.getIdentity()?.serverId ?? null;

  const webhookDomain = hostWebhookDomain(join(dataDir, WEBHOOK_DOMAIN_PREFERENCE_FILE), (url, init) =>
    fetch(url, { ...init, credentials: "omit", cache: "no-store" }),
  );
  await runCauseEffect(webhookDomain.load());

  const webhookRelay = new WebhookRelay({
    account: centralAuth,
    ingress: signalIngress,
    hostId: readHostId,
    domain: () => webhookDomain.domain.get(),
    ensureHost: () => {
      const hostId = readHostId();
      if (hostId && centralAuth.hostSiteCredential(hostId)) return Effect.void;
      return Effect.fail({
        cause: new Error("This host could not be registered for webhooks."),
      }) as never;
    },
  });

  const webhookPrincipal = (): string | null => {
    const state = centralAuth.getState();
    return state.status === "signed_in" ? state.user.id : null;
  };

  const webhookFiles = webhookEventFiles(join(dataDir, WEBHOOK_EVENT_FILES_DIRECTORY));
  void Effect.runPromise(webhookFiles.sweep());

  const events = new HostEventsService({
    routines: services.routineRecords,
    agentKeys: hostAgentWebhookKeys(agentApiKeys, (agentId) => services.listAgents().find((a) => a.id === agentId)?.name),
    workflows: {
      receive: (delivery) => workflows.receiveWebhook(delivery),
      changed: (workflowId) => services.notifyWorkflowsChanged(workflowId),
    },
    cipher,
    relay: webhookRelay,
    domain: webhookDomain.domain,
    eventFiles: webhookFiles,
    accountPrincipal: webhookPrincipal,
  });

  const eventsRuntime = new HostEventsRuntime(events);
  signalIngress.handleWebhooks((input) => events.receive(input));
  await Effect.runPromise(eventsRuntime.start());

  const stop = async (): Promise<void> => {
    webhookRelay.stop();
    await Effect.runPromise(eventsRuntime.stop()).catch(() => undefined);
  };

  return {
    events,
    stop,
    syncRoutes: (input) => eventsRuntime.syncRoutes(input),
  };
}
