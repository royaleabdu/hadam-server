// Headless Workflows (opsi B): rakit WorkflowsHandle dari AgentService + mailbox yang sudah ada.
// Media/channel/GitHub trigger di-stub aman (opsional). Memasok `workflows` ke TeamApiServer
// mengaktifkan kapabilitas workflow (menghilangkan "server too old"). Dipakai server-main & e2e.
import { Effect } from "effect";
import type { AgentService } from "../backend/agent-service";
import type { MailboxStore } from "../backend/mailbox-store";
import type { OpenBotDatabase } from "../backend/openbot-database";
import type { EmailService } from "../main/email/email-operations";
import { WorkflowStore } from "../backend/workflows/workflow-store";
import { WorkflowRunStore } from "../backend/workflows/workflow-run-store";
import { WorkflowGitHubStore } from "../backend/workflows/workflow-github-store";
import { createWorkflows, type WorkflowsHandle } from "../backend/workflows/workflows";
import type { WorkflowEmailResult } from "../backend/workflows/workflows";
import type { EmailArrival } from "../main/email/email-watcher";

export async function buildHeadlessWorkflows(options: {
  agents: AgentService;
  mailbox: MailboxStore;
  database: OpenBotDatabase;
  timezone?: string;
  email?: (() => EmailService | null) | undefined;
}): Promise<WorkflowsHandle> {
  const { agents, mailbox, database } = options;
  const timezone = options.timezone?.trim() || "UTC";
  const readEmail = options.email ?? (() => null);

  const store = new WorkflowStore({ database: database as never });
  const runs = new WorkflowRunStore({ database: database as never });

  const workflows = await Effect.runPromise(
    createWorkflows({
      store: store as never,
      runs: runs as never,
      github: new WorkflowGitHubStore({ database: database as never }) as never,
      githubApp: () => null,
      delivery: (deliveryId: string) => {
        const found = mailbox.getDelivery(deliveryId)?.delivery;
        return found ? { status: found.status, turnId: found.turnId, error: found.error } : null;
      },
      turnAnswer: () => null,
      sendHandoff: (input: never) => agents.enqueueRoutineHandoff(input) as never,
      filePath: (attachmentId: string) =>
        mailbox.resolveAttachment(attachmentId).pipe(Effect.map((file) => (file ? file.path : null))) as never,
      stopDelivery: () => Effect.void,
      generateText: (request: never) =>
        agents.generateWorkflowText(request).pipe(
          Effect.mapError((failure) => ({
            message: failure.cause instanceof Error ? failure.cause.message : "Workflow text failed.",
          })),
        ) as never,
      chooseTextModel: (request: never) =>
        agents.chooseWorkflowModel(request).pipe(
          Effect.mapError((failure) => ({
            message: failure.cause instanceof Error ? failure.cause.message : "Workflow model failed.",
          })),
        ) as never,
      notify: () => undefined,
      connectionOn: () => false,
      post: () => Effect.succeed({ failure: "no-channel" } as never),
      // Node output "chat-channel" memanggil ini; tanpa channelPost langkah langsung gagal
      // dengan outputChannelFailed. Desktop memakai service.channels.postNote yang sama.
      channelPost: (input: never) => agents.channels.postNote(input),
      // 0.90 workflow email: output Email memakai service email headless yang sama
      // (pola desktop application-services emailSend). Tanpa ini output email
      // membalas not-running.
      emailSend: (accountId: string, send: never) => {
        const email = readEmail();
        if (!email) return Effect.succeed({ failure: "not-running" as const }) as never;
        return email.settings().pipe(
          Effect.flatMap(({ enabled }) =>
            enabled
              ? email.sendFromWorkflow({ accountId, ...(send as object) }).pipe(
                  Effect.map(
                    (result): WorkflowEmailResult =>
                      result.ok ? { posted: true } : { failure: emailPostFailure(result.error) },
                  ),
                )
              : Effect.succeed({ failure: "email-off" } as WorkflowEmailResult),
          ),
          Effect.catch((failure: { code: string }) =>
            Effect.succeed<WorkflowEmailResult>({ failure: emailPostFailure(failure.code) }),
          ),
        ) as never;
      },
      changed: (workflowId: string, agentId?: string) => {
        agents.notifyWorkflowsChanged(workflowId, agentId);
      },
      rearm: () => {
        agents.armRoutines();
      },
      timezone: () => timezone,
      runEnded: (end: never) => {
        agents.notifyWorkflowRunEnded(end);
      },
    } as never),
  );

  // 0.90 workflow email: trigger "New email" — listener memanggil receiveEmail
  // untuk arrival yang cocok (pola desktop receiveEmailArrival). Flag terbuka
  // dibalik lewat close() wrapper di bawah agar teardown aman.
  let workflowsOpen = true;
  const email = readEmail();
  if (email) {
    const receiveEmailArrival = Effect.fn("receiveEmailArrival")(function* (arrival: EmailArrival) {
      if (!workflowsOpen || !workflows.matchesEmail(arrival)) return;
      const mail = yield* email.readArrival(arrival).pipe(
        Effect.catch((failure: { code: string }) =>
          Effect.sync(() => {
            console.warn("[workflows] could not read a new email for the workflows.", { code: failure.code });
            return null;
          }),
        ),
      );
      if (!mail || !workflowsOpen) return;
      yield* workflows.receiveEmail(arrival, mail).pipe(
        Effect.catch((failure: { cause: unknown }) =>
          Effect.sync(() =>
            console.warn("[workflows] a new email could not reach the workflows.", { cause: String(failure.cause) }),
          ),
        ),
      );
    });
    email.setArrivalListener({
      wants: (accountId) => workflowsOpen && workflows.wantsEmail(accountId),
      arrived: (arrivals) => {
        Effect.runFork(Effect.forEach(arrivals, receiveEmailArrival, { discard: true }));
      },
    });
  }

  return {
    ...workflows,
    close: () => {
      workflowsOpen = false;
      const emailNow = readEmail();
      if (emailNow) emailNow.setArrivalListener(null);
      return workflows.close();
    },
  } as WorkflowsHandle;
}

function emailPostFailure(code: string): WorkflowEmailResult["failure"] {
  switch (code) {
    case "missing":
      return "gone";
    case "auth":
    case "app-password":
    case "oauth-only":
    case "network":
    case "tls":
      return "not-running";
    case "timeout":
      return "unknown";
    default:
      return "refused";
  }
}