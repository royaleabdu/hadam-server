// Regresi headless workflow channels: TeamApiServer headless harus meneruskan
// `channels` (agents.channels) agar kapabilitas channel-chats-v1 aktif dan
// GET /v1/channels tidak membalas 400 "Channel chats are not supported by this
// connection." (error.team.channelsUnsupported) — log yang muncul di APK/desktop
// saat membuka Workflow. Engine workflow headless juga harus memasang channelPost
// agar node output "chat-channel" benar-benar memposting catatan.
// Jalankan: bun scripts/headless-workflow-channels-e2e.ts
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { Effect } from "effect";
import { OpenBotDatabase } from "../src/backend/openbot-database";
import { AgentStore } from "../src/backend/agent-store";
import { MailboxStore } from "../src/backend/mailbox-store";
import { AgentService } from "../src/backend/agent-service";
import { TeamStore, TEAM_STORE_FILE } from "../src/main/team-store";
import { TeamApiServer } from "../src/main/team-api-server";
import { buildHeadlessWorkflows } from "../src/headless/headless-workflow-services";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { CHANNEL_ROUTES } from "@openbot/contracts/team-protocol/channels-v1";
import { e2eDataDir } from "./e2e-data-dir";

function makeStub(): unknown {
  const fn = (): unknown => makeStub();
  return new Proxy(fn, {
    get: () => makeStub(),
    apply: () => makeStub(),
    construct: () => makeStub() as object,
  });
}

const OWNER = { id: "owner-e2e", name: "Owner" };
const CHANNEL_ID = "channel-wf-e2e";

async function main(): Promise<void> {
  const dir = await e2eDataDir("hadam-workflow-channels-");
  const database = new OpenBotDatabase(dir, undefined);
  const store = new AgentStore(dir, join(dir, "OpenBot"), database);
  await Effect.runPromise(store.initialize());
  const mailbox = new MailboxStore(dir, store.sharedRoot, store.database);
  await Effect.runPromise(mailbox.initialize());

  const agents = new AgentService({ store, mailbox, browser: makeStub() as never });
  await Effect.runPromise(agents.initialize());

  const teamStore = new TeamStore(join(dir, TEAM_STORE_FILE));
  await Effect.runPromise(teamStore.initialize());
  let sessionToken = "";
  if (!teamStore.configured) {
    const password = randomBytes(24).toString("base64url");
    await Effect.runPromise(teamStore.configure("Hadam Server", "owner", password));
    const session = await runCauseEffect(teamStore.login("owner", password)).catch(() => undefined);
    sessionToken = session?.sessionToken ?? "";
    console.log(`LOGIN ${sessionToken ? "ok" : "skip"}`);
  }

  const workflows = await buildHeadlessWorkflows({ agents, mailbox, database });

  // Seed channel lewat service yang sama yang kini diteruskan ke TeamApiServer.
  await runCauseEffect(
    agents.channels.command(
      {
        type: "save",
        operationId: "seed-wf-channel",
        channelId: CHANNEL_ID,
        draft: { name: CHANNEL_ID, title: "", instructions: "", members: [], leadAgentId: null },
      } as never,
      OWNER as never,
    ),
  );

  // Tiru wiring server-main.ts pasca-fix: channels diteruskan.
  const api = new TeamApiServer({
    store: teamStore,
    agents: agents as never,
    mailbox: mailbox as never,
    channels: agents.channels as never,
    browser: makeStub() as never,
    hiddenAgents: agents as never,
    workflows: workflows as never,
    appVersion: "0.0.0",
  });
  const port = await Effect.runPromise(api.start());
  console.log(`API_PORT ${port}`);

  const compat = await fetch(`http://127.0.0.1:${port}/v1/compatibility`, {
    headers: { "OpenBot-Protocol-Version": "9" },
  });
  const compatBody = await compat.text();
  const capChats = compatBody.includes("channel-chats-v1");
  const capWfChannels = compatBody.includes("workflows-channels-v1");
  console.log(`CAP channel-chats-v1 ${capChats}`);
  console.log(`CAP workflows-channels-v1 ${capWfChannels}`);

  const token = sessionToken;
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    "OpenBot-Protocol-Version": "9",
    "OpenBot-App-Version": "0.0.0",
    "OpenBot-Capabilities": "channel-chats-v1",
  };
  const list = await fetch(`http://127.0.0.1:${port}${CHANNEL_ROUTES.list}`, { headers });
  const listBody = await list.text();
  const listOk = list.status === 200 && listBody.includes(CHANNEL_ID);
  console.log(`CHANNELS_LIST status=${list.status} ok=${listOk}`);

  // Node output chat-channel lewat engine headless harus memposting catatan.
  const created = await runCauseEffect(workflows.create({ title: "Digest" }));
  const graph = {
    nodes: [
      { id: "prompt", kind: "prompt", at: { x: 0, y: 0 }, fields: { text: "Three new competitors." } },
      {
        id: "output",
        kind: "output",
        at: { x: 300, y: 0 },
        fields: { target: "chat-channel", channelId: CHANNEL_ID },
      },
    ],
    edges: [{ id: "edge", from: "prompt", to: "output", type: "text" }],
    strokes: [],
  };
  const saved = await runCauseEffect(
    workflows.saveGraph({ workflowId: created.summary.id, baseRevision: created.revision, graph } as never),
  );
  let outputOk = false;
  if ((saved as { ok?: boolean }).ok) {
    const run = (
      await runCauseEffect(workflows.startRun({ workflowId: created.summary.id, requestId: "e2e-run-1" }))
    ).run;
    const deadline = Date.now() + 10_000;
    for (;;) {
      const detail = await runCauseEffect(workflows.run(run.id));
      const step = detail.steps.filter((candidate) => candidate.nodeId === "output").sort((a, b) => b.attempt - a.attempt)[0];
      if (step && step.status !== "running") {
        outputOk = step.status === "done";
        console.log(`OUTPUT_STEP status=${step.status}`);
        break;
      }
      if (Date.now() > deadline) break;
      await new Promise((done) => setTimeout(done, 50));
    }
  } else {
    console.log(`SAVE_GRAPH not ok ${JSON.stringify(saved).slice(0, 200)}`);
  }
  const notes = agents.channels.store
    .messages(CHANNEL_ID)
    .filter((entry) => entry.author.kind === "coordinator");
  const noteOk = notes.length === 1 && notes[0]?.message.text === "Three new competitors.";
  console.log(`CHANNEL_NOTES ${notes.length} ok=${noteOk}`);

  await Effect.runPromise(api.stop());
  await Effect.runPromise(workflows.close());

  const ok = capChats && capWfChannels && listOk && outputOk && noteOk;
  console.log(ok ? "HEADLESS_WORKFLOW_CHANNELS_OK" : "HEADLESS_WORKFLOW_CHANNELS_UNEXPECTED");
  process.exit(ok ? 0 : 1);
}

main().catch((error) => {
  console.error("HEADLESS_WORKFLOW_CHANNELS_FAIL", error);
  process.exit(1);
});
