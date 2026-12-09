// Regression e2e for cherry-pick 0.87 batch 3 (channel):
// - channel turn starts without waiting for summary (prepare uses saved summary)
// - channel agent note to own main chat (senderChannelId stored + framed)
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dataDir = mkdtempSync(join(tmpdir(), "hadam-087-batch3-"));
process.env.HADAM_DATA_DIR = dataDir;
process.env.HADAM_AUTO_APPROVE = "true";
delete process.env.HADAM_CUSTOM_PROVIDER_API_KEY;

const results: string[] = [];
const check = (name: string, ok: boolean, detail = "") => {
  results.push(`${name} ${ok ? "ok=true" : "ok=false"}${detail ? ` ${detail}` : ""}`);
  if (!ok) throw new Error(`${name} FAILED ${detail}`);
};

try {
  // --- Slack bot-id mention (upstream 5121b5b7e) wired in messaging types ---
  const { slackMentionIds, plainText, slackInboundMessage } = await import(
    "../src/backend/messaging/slack/slack-events.ts"
  );
  const ids = slackMentionIds("hi <@B123> and <@U999> and <@U111>", "U999", "B123");
  check("SLACK_BOT_ID_FILTERED", !ids.includes("B123") && !ids.includes("U999") && ids.includes("U111"), ids.join(","));
  check("SLACK_PLAIN_BOT_ID", !plainText("hi <@B123> there", "U999", "B123").includes("B123"));
  const inbound = slackInboundMessage(
    {
      team_id: "T1",
      event: {
        type: "message",
        user: "U111",
        channel: "C1",
        ts: "1700.1",
        text: "<@B123> hello bot",
        channel_type: "channel",
      },
    },
    "T1",
    "U999",
    "B123",
  );
  check("SLACK_BOT_ID_MENTION", inbound !== null, JSON.stringify(inbound?.target));
  const otherApp = slackInboundMessage(
    {
      team_id: "T1",
      event: {
        type: "message",
        user: "U111",
        channel: "C1",
        ts: "1700.2",
        text: "<@BOTHER> hello",
        channel_type: "channel",
      },
    },
    "T1",
    "U999",
    "B123",
  );
  check("SLACK_OTHER_APP_NOT_MENTION", otherApp === null, JSON.stringify(otherApp));

  // --- channel note senderChannelId framing (delivery-content) ---
  const { deliveryPromptInput } = await import("../src/backend/agent/delivery-content.ts");
  const ctx: any = {
    delivery: {
      id: "d1",
      recipientAgentId: "ag1",
      sender: { kind: "agent", agentId: "ag1" },
      text: "note body",
      attachments: [],
      expectsReply: false,
      replyToMessageId: null,
    },
    senderChannelId: "ch1",
    managedAttachments: [],
  };
  const sources: any = {
    agentNames: new Map(),
    snapshot: { messages: [] },
    taskReport: null,
    taskReportWaiting: [],
    steerFramedAsUser: false,
  };
  const items = deliveryPromptInput(ctx, sources) as any[];
  const framed = JSON.stringify(items);
  check("CHANNEL_NOTE_FRAMED", framed.includes("note that you sent to your main chat") && framed.includes("channelId ch1"));
  check("CHANNEL_NOTE_NO_USER_FAKE", !framed.includes("This message comes from your own chat, which started this task"));

  // --- channel history prepare no longer takes lead (signature) ---
  const { ChannelHistory } = await import("../src/backend/channel-history.ts");
  check("HISTORY_NO_NEEDS_SUMMARY", typeof (ChannelHistory.prototype as any).needsSummary === "undefined");
  const proto = Object.getOwnPropertyNames(ChannelHistory.prototype);
  check("HISTORY_HAS_PREPARE", proto.includes("prepare") || "prepare" in ChannelHistory.prototype || typeof (new (ChannelHistory as any)(null, null, null) as any).prepare === "function", proto.join(","));

  // --- move-back return cause lands in Fase 2 (9eadaa7e9); here we only
  // prove the summary-free prepare path exists by typecheck (see commit). ---

  console.log(results.join("\n"));
  console.log("HEADLESS_087_BATCH3_OK");
} finally {
  rmSync(dataDir, { recursive: true, force: true });
}
