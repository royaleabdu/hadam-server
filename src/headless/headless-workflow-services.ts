// Headless Workflows (opsi B): rakit WorkflowsHandle dari AgentService + mailbox yang sudah ada.
// Media/channel/GitHub trigger di-stub aman (opsional). Memasok `workflows` ke TeamApiServer
// mengaktifkan kapabilitas workflow (menghilangkan "server too old"). Dipakai server-main & e2e.
import { Effect } from "effect";
import type { AgentService } from "../backend/agent-service";
import type { MailboxStore } from "../backend/mailbox-store";
import type { OpenBotDatabase } from "../backend/openbot-database";
import { WorkflowStore } from "../backend/workflows/workflow-store";
import { WorkflowRunStore } from "../backend/workflows/workflow-run-store";
import { WorkflowGitHubStore } from "../backend/workflows/workflow-github-store";
import { createWorkflows, type WorkflowsHandle } from "../backend/workflows/workflows";

export async function buildHeadlessWorkflows(options: {
  agents: AgentService;
  mailbox: MailboxStore;
  database: OpenBotDatabase;
  timezone?: string;
}): Promise<WorkflowsHandle> {
  const { agents, mailbox, database } = options;
  const timezone = options.timezone?.trim() || "UTC";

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

  return workflows;
}