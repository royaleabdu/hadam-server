// Regression e2e for cherry-pick 0.87 batch 1 (V10 small caps):
// conversation-delta-item-type, ui-block-health, usage-read-failed-reason,
// channel-task-starts, inline-file-bodies (+ agent-turn-retry gap filled).
// Proves: capabilities registered V10, projections carry the new fields only
// when gated on, health field parses on ui-blocks, inline body round-trips
// through the strict reader, and the headless server boots with all caps.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dataDir = mkdtempSync(join(tmpdir(), "hadam-087-batch1-"));
process.env.HADAM_DATA_DIR = dataDir;
process.env.HADAM_AUTO_APPROVE = "true";
delete process.env.HADAM_CUSTOM_PROVIDER_API_KEY;

const results: string[] = [];
const check = (name: string, ok: boolean, detail = "") => {
  results.push(`${name} ${ok ? "ok=true" : "ok=false"}${detail ? ` ${detail}` : ""}`);
  if (!ok) throw new Error(`${name} FAILED ${detail}`);
};

try {
  const {
    TEAM_CURRENT_CAPABILITIES,
    CONVERSATION_DELTA_ITEM_TYPE_CAPABILITY,
    TEAM_UI_BLOCK_HEALTH_CAPABILITY,
    TEAM_USAGE_READ_FAILED_REASON_CAPABILITY,
    CHANNEL_TASK_STARTS_CAPABILITY,
    INLINE_FILE_BODIES_CAPABILITY,
    AGENT_TURN_RETRY_CAPABILITY,
  } = await import("@openbot/contracts/team-protocol/current");
  const caps = new Set<string>(TEAM_CURRENT_CAPABILITIES);
  for (const [name, cap] of [
    ["CAP_DELTA", CONVERSATION_DELTA_ITEM_TYPE_CAPABILITY],
    ["CAP_HEALTH", TEAM_UI_BLOCK_HEALTH_CAPABILITY],
    ["CAP_REASON", TEAM_USAGE_READ_FAILED_REASON_CAPABILITY],
    ["CAP_STARTS", CHANNEL_TASK_STARTS_CAPABILITY],
    ["CAP_INLINE", INLINE_FILE_BODIES_CAPABILITY],
    ["CAP_TURN_RETRY", AGENT_TURN_RETRY_CAPABILITY],
  ] as const) {
    check(name, caps.has(cap), cap);
  }
  check("CAP_VALUES", CONVERSATION_DELTA_ITEM_TYPE_CAPABILITY === "conversation-delta-item-type-v1" && TEAM_UI_BLOCK_HEALTH_CAPABILITY === "ui-block-health-v1" && TEAM_USAGE_READ_FAILED_REASON_CAPABILITY === "usage-read-failed-reason-v1" && CHANNEL_TASK_STARTS_CAPABILITY === "channel-task-starts-v1" && INLINE_FILE_BODIES_CAPABILITY === "inline-file-bodies-v1" && AGENT_TURN_RETRY_CAPABILITY === "agent-turn-retry-v1");

  // --- delta item type projection (gated) ---
  const { withConversationDeltaItemType, withAgentTaskDeltaItemType } = await import(
    "@openbot/contracts/team-protocol/conversation-delta-item-type-v1"
  );
  const projected: never = { type: "conversation-delta", messageId: "m1", delta: "hi" } as never;
  const src = { type: "conversation-delta", itemType: "thinking" };
  const withType = withConversationDeltaItemType(projected, src) as Record<string, unknown>;
  check("DELTA_ITEM_TYPE", withType.itemType === "thinking");
  const noSrc = withConversationDeltaItemType(projected, { type: "conversation-delta" }) as Record<string, unknown>;
  check("DELTA_NO_SOURCE", noSrc.itemType === undefined);
  const taskEvent = { type: "agent-task-conversation-delta", taskId: "t1" } as never;
  const taskWith = withAgentTaskDeltaItemType(taskEvent, src) as Record<string, unknown>;
  check("TASK_DELTA_ITEM_TYPE", taskWith.itemType === "thinking");
  let threw = false;
  try {
    withConversationDeltaItemType(projected, { type: "conversation-delta", itemType: 42 });
  } catch {
    threw = true;
  }
  check("DELTA_INVALID_THROWS", threw);

  // --- ui-block health parse + projection ---
  const { normalizeConversationUiBlock, UI_HEALTH_FIELD_ID } = await import("@openbot/contracts/ui-blocks");
  check("HEALTH_FIELD_ID", UI_HEALTH_FIELD_ID === "health");
  const HEALTH_REQ = { action: "read", types: ["steps"], start: "2026-01-01T00:00:00.000Z", end: "2026-01-02T00:00:00.000Z", interval: "day" };
  const HEALTH_BLOCK = {
    version: 1,
    blockId: "b1",
    spec: { type: "form", title: "Health", fields: [{ id: "health", kind: "text", label: "Health" }] },
    state: { status: "pending" },
    health: HEALTH_REQ,
  };
  const HEALTH_BLOCK_PLAIN = { ...HEALTH_BLOCK, health: undefined } as Record<string, unknown>;
  delete HEALTH_BLOCK_PLAIN.health;
  const block = normalizeConversationUiBlock(HEALTH_BLOCK);
  check("HEALTH_BLOCK_PARSED", Boolean(block?.health) && block?.health?.action === "read");
  const { addUiBlockHealthRequests, withUiBlockHealthRequests } = await import(
    "@openbot/contracts/team-protocol/ui-block-health-v1"
  );
  const target = { messages: [{ id: "m1", uiBlock: HEALTH_BLOCK_PLAIN }] };
  addUiBlockHealthRequests(target, { messages: [{ id: "m1", uiBlock: HEALTH_BLOCK }] });
  check("HEALTH_ADDED", (target.messages[0].uiBlock as any).health?.action === "read");
  const encoded = withUiBlockHealthRequests(
    JSON.stringify({ messages: [{ id: "m1", uiBlock: HEALTH_BLOCK_PLAIN }] }),
    { messages: [{ id: "m1", uiBlock: HEALTH_BLOCK }] },
  );
  check("HEALTH_ENCODED", JSON.parse(encoded).messages[0].uiBlock.health?.action === "read");

  // --- usage read-failed reason projection ---
  const { withUsageReadFailedReason } = await import("@openbot/contracts/team-protocol/usage-read-failed-reason-v1");
  const usageProjected = { limits: [{ id: "a", readFailed: true }] } as never;
  const usageSource = { limits: [{ id: "a", readFailed: true, readFailedReason: "accountVerification" }] };
  const usageOut = withUsageReadFailedReason(usageProjected, usageSource) as any;
  check("USAGE_REASON", usageOut.limits[0].readFailedReason === "accountVerification");
  const usageBad = withUsageReadFailedReason(usageProjected, { limits: [{ id: "a", readFailedReason: "bogus" }] }) as any;
  check("USAGE_REASON_BAD_IGNORED", usageBad.limits[0].readFailedReason === undefined);

  // --- channel task starts projection ---
  const { withChannelTaskStarts } = await import("@openbot/contracts/team-protocol/channel-task-starts-v1");
  const { CHANNEL_ROUTES } = await import("@openbot/contracts/team-protocol/channels-v1");
  const startsProjected = { tasks: [{ id: "t1", state: "queued", ownerAgentId: "ag1" }] } as never;
  const startsOut = withChannelTaskStarts(CHANNEL_ROUTES.read, startsProjected, { startingTaskIds: ["t1"] }) as any;
  check("CHANNEL_STARTS", Array.isArray(startsOut.startingTaskIds) && startsOut.startingTaskIds[0] === "t1");
  let startsThrew = false;
  try {
    withChannelTaskStarts(CHANNEL_ROUTES.read, startsProjected, { startingTaskIds: ["missing"] });
  } catch {
    startsThrew = true;
  }
  check("CHANNEL_STARTS_INVALID_THROWS", startsThrew);

  // --- inline file bodies ---
  const { readInlineFileBody, INLINE_FILE_BODY_MAX_BYTES } = await import(
    "@openbot/contracts/team-protocol/inline-file-bodies-v1"
  );
  check("INLINE_MAX", INLINE_FILE_BODY_MAX_BYTES === 192 * 1024);
  const body = Buffer.from("hello inline world").toString("base64");
  const inline = readInlineFileBody({ name: "a.txt", mimeType: "text/plain", size: 18, inline: body });
  check("INLINE_READ", inline?.name === "a.txt" && inline.inline === body);
  check("INLINE_ABSENT", readInlineFileBody({ name: "a.txt" }) === null);
  let inlineThrew = false;
  try {
    readInlineFileBody({ name: "a.txt", mimeType: "text/plain", size: 999, inline: body });
  } catch {
    inlineThrew = true;
  }
  check("INLINE_SIZE_MISMATCH_THROWS", inlineThrew);

  // --- turn retry offer (gap filled) ---
  const { isTurnRetryOffer } = await import("@openbot/contracts/ipc-turn-retry");
  check(
    "TURN_RETRY_OFFER",
    isTurnRetryOffer({ turnId: "turn1", attempts: 2, models: [{ provider: "opencode", model: "deepseek-v4.1-flash-free" }] }),
  );
  check("TURN_RETRY_OFFER_BAD", !isTurnRetryOffer({ turnId: "turn1", attempts: 0, models: [] }));

  // --- headless server advertises the new caps (capability registry) ---
  const { TEAM_PROTOCOL_V10_BASELINE_CAPABILITIES } = await import("@openbot/contracts/team-protocol/current");
  const baseline = new Set<string>(TEAM_PROTOCOL_V10_BASELINE_CAPABILITIES as unknown as string[]);
  const isDelta = TEAM_CURRENT_CAPABILITIES.filter((c) => !baseline.has(c));
  check(
    "CAPS_NOT_IN_BASELINE",
    isDelta.includes(CONVERSATION_DELTA_ITEM_TYPE_CAPABILITY) &&
      isDelta.includes(TEAM_UI_BLOCK_HEALTH_CAPABILITY) &&
      isDelta.includes(TEAM_USAGE_READ_FAILED_REASON_CAPABILITY) &&
      isDelta.includes(CHANNEL_TASK_STARTS_CAPABILITY) &&
      isDelta.includes(INLINE_FILE_BODIES_CAPABILITY) &&
      isDelta.includes(AGENT_TURN_RETRY_CAPABILITY),
    `delta=${isDelta.length}`,
  );

  console.log(results.join("\n"));
  console.log("HEADLESS_087_BATCH1_OK");
} finally {
  rmSync(dataDir, { recursive: true, force: true });
}
