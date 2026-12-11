import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { restartedResultInput } from "../src/backend/agent/delivery-content";
import { MailboxStore } from "../src/backend/mailbox-store";
import { OpenBotDatabase } from "../src/backend/openbot-database";
import { e2eDataDir } from "./e2e-data-dir";

const report: Record<string, unknown> = {};
const check = (name: string, ok: boolean, detail?: string) => {
  report[name] = ok;
  console.log(`${name} ok=${ok}${detail ? ` ${detail}` : ""}`);
  if (!ok) throw new Error(name);
};

const directory = await e2eDataDir("hadam-088-turn-continue-");
const database = new OpenBotDatabase(directory);
await Effect.runPromise(database.initialize());
const mailbox = new MailboxStore(directory, join(directory, "shared"), database);
await Effect.runPromise(mailbox.initialize());
const agentId = "agent-turn-continue";

try {
  // Enqueue a person message, then mark it running like a live turn.
  const receipt = await Effect.runPromise(
    mailbox.enqueue({
      sender: { kind: "user" },
      recipientAgentIds: [agentId],
      text: "Please summarise the report",
      idempotencyKey: "turn-continue-user-1",
    }),
  );
  const deliveryId = receipt.deliveries[0]?.id;
  check("ENQUEUED_USER_DELIVERY", typeof deliveryId === "string" && deliveryId.length > 0, `deliveryId=${deliveryId}`);

  await Effect.runPromise(mailbox.markStarting(deliveryId!));
  await Effect.runPromise(mailbox.markRunning(deliveryId!, "turn-1"));
  const running = mailbox.getDelivery(deliveryId!);
  check("RUNNING_STATE", running?.delivery.status === "running" && running?.delivery.turnId === "turn-1");

  // personRetry=true: a person's own-chat message is requeued after a restart.
  const requeued = await Effect.runPromise(mailbox.requeueAfterRestart(deliveryId!, false, true));
  check("REQUEUED_AFTER_RESTART", requeued === true);
  const context = mailbox.getDelivery(deliveryId!);
  check("STATUS_QUEUED", context?.delivery.status === "queued", `status=${context?.delivery.status}`);
  check("RESTARTED_RESULT_FLAG", context?.restartedResult === true);
  check("RESTARTED_TURN_ID", context?.restartedTurnId === "turn-1", `restartedTurnId=${context?.restartedTurnId}`);

  // Idempotent: a second requeue attempt refuses (the key is already recorded).
  const again = await Effect.runPromise(mailbox.requeueAfterRestart(deliveryId!, false, true));
  check("REQUEUE_IDEMPOTENT_REFUSED", again === false);

  // Teammate-result path unchanged: a person message without personRetry is NOT requeued.
  const receipt2 = await Effect.runPromise(
    mailbox.enqueue({
      sender: { kind: "user" },
      recipientAgentIds: [agentId],
      text: "Second message",
      idempotencyKey: "turn-continue-user-2",
    }),
  );
  const deliveryId2 = receipt2.deliveries[0]!.id;
  await Effect.runPromise(mailbox.markStarting(deliveryId2));
  const notRequeued = await Effect.runPromise(mailbox.requeueAfterRestart(deliveryId2, false));
  check("PERSON_WITHOUT_FLAG_NOT_REQUEUED", notRequeued === false);
  const context2 = mailbox.getDelivery(deliveryId2);
  check("SECOND_STATUS_STARTING", context2?.delivery.status === "starting", `status=${context2?.delivery.status}`);

  // restartedResultInput: the message note is prepended for a person retry.
  const input = restartedResultInput([{ type: "text", text: "Please summarise the report" }], {
    routine: false,
    result: false,
    message: true,
  });
  const text0 = input[0]?.type === "text" ? input[0].text : "";
  check("MESSAGE_NOTE_PREPENDED", text0.includes("OpenBot note, not from the user") && text0.includes("Continue the work"));

  // Without any flag the input is unchanged apart from the empty note frame.
  const plain = restartedResultInput([{ type: "text", text: "hi" }], { routine: false, result: false, message: false });
  const plain0 = plain[0]?.type === "text" ? plain[0].text : "";
  check("NO_NOTE_WITHOUT_FLAGS", !plain0.includes("OpenBot note"));

  // Teammate result note still fires for agent senders.
  const teammate = restartedResultInput([{ type: "text", text: "result" }], {
    routine: false,
    result: true,
    message: false,
  });
  const teammate0 = teammate[0]?.type === "text" ? teammate[0].text : "";
  check("RESULT_NOTE_STILL_FIRES", teammate0.includes("not from the teammate"));

  console.log("HEADLESS_088_TURN_CONTINUE_OK");
  process.exit(0);
} catch (error) {
  console.error("HEADLESS_088_TURN_CONTINUE_FAIL", error instanceof Error ? error.message : String(error));
  process.exit(1);
} finally {
  database.close();
  await rm(directory, { recursive: true, force: true }).catch(() => {});
}
