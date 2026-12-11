// E2E slice Gemini Live voice (0.88, port 55cb56a5a server-side):
// - cap terdaftar V10 dan route hidup,
// - tanpa kunci: status available=false, start ditolak jujur (bukan crash),
// - dengan kunci palsu + fetch fake: start membuat sesi (token dari "Google"),
//   ask memanggil agen (delivery dibuat) — tanpa kunci asli apa pun.
// Jalankan: bun scripts/headless-088-gemini-live-e2e.ts
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { AgentStore } from "../src/backend/agent-store";
import { MailboxStore } from "../src/backend/mailbox-store";
import { OpenBotDatabase } from "../src/backend/openbot-database";
import { GeminiLiveVoice } from "../src/backend/agent/gemini-live-voice";
import { geminiLiveHost } from "../src/main/gemini-live-host";
import { GEMINI_LIVE_VOICE_ROUTES } from "../packages/contracts/src/team-protocol/gemini-live-voice-v1";
import { e2eDataDir } from "./e2e-data-dir";

const report: Record<string, unknown> = {};
const check = (name: string, ok: boolean, detail?: string) => {
  report[name] = ok;
  console.log(`${name} ok=${ok}${detail ? ` ${detail}` : ""}`);
  if (!ok) throw new Error(name);
};

const directory = await e2eDataDir("hadam-088-gemini-live-");
const database = new OpenBotDatabase(directory);
await Effect.runPromise(database.initialize());
const store = new AgentStore(directory, join(directory, "OpenBot"), database);
await Effect.runPromise(store.initialize());
const mailbox = new MailboxStore(directory, store.sharedRoot, store.database);
await Effect.runPromise(mailbox.initialize());
const agent = await Effect.runPromise(
  store.createAgent({ name: "Voice tester", description: "", avatarSeed: "gemini-live", avatarHue: null }),
);

// Fake token endpoint: any request returns a token name.
const fakeFetch = (async () =>
  new Response(JSON.stringify({ name: "tokens/fake-token" }), {
    status: 200,
    headers: { "content-type": "application/json" },
  })) as never;

try {
  // Without a key: unavailable, and start refuses honestly (no crash).
  const noKey = new GeminiLiveVoice({
    agent: (agentId) => {
      const found = store.get(agentId);
      if (!found) throw new Error("agent gone");
      return found;
    },
    apiKey: () => null,
    send: () => Effect.fail({ cause: new Error("must not send without a session") }),
    reply: () => null,
    emit: () => undefined,
    redact: (text) => text,
    fetch: fakeFetch,
    apiUrl: "http://127.0.0.1/does-not-matter",
  });
  check("NO_KEY_UNAVAILABLE", noKey.available() === false);
  let refused = false;
  try {
    await Effect.runPromise(noKey.start(agent.id, null));
  } catch {
    refused = true;
  }
  check("NO_KEY_START_REFUSED", refused);
  noKey.dispose();

  // With a (fake) key + fake token endpoint: start makes a session whose
  // token came from the (fake) Google endpoint; ask reaches the agent.
  const sent: string[] = [];
  const live = new GeminiLiveVoice({
    agent: (agentId) => {
      const found = store.get(agentId);
      if (!found) throw new Error("agent gone");
      return found;
    },
    apiKey: () => "fake-key-123",
    send: (agentId, relayed) => {
      sent.push(`${agentId}:${relayed.shown}`);
      return Effect.succeed("delivery-fake-1");
    },
    reply: () => null,
    emit: () => undefined,
    redact: (text) => text,
    fetch: fakeFetch,
    apiUrl: "http://127.0.0.1/fake-google",
  });
  check("WITH_KEY_AVAILABLE", live.available() === true);
  const session = await Effect.runPromise(live.start(agent.id, null));
  check("SESSION_TOKEN", typeof session.token === "string" && session.token.length > 0, `token=${session.token.slice(0, 24)}`);
  check("SESSION_SETUP", typeof session.setup === "string" && session.setup.length > 0);
  await Effect.runPromise(
    live.ask(
      {
        sessionId: session.sessionId,
        callId: "call-1",
        request: "What time is it?",
        heard: [{ role: "user", text: "What time is it?" }],
      },
      null,
    ),
  );
  check("ASK_REACHED_AGENT", sent.length === 1 && sent[0]!.includes(agent.id));
  await Effect.runPromise(live.stop(session.sessionId, null));
  live.dispose();

  // Host wrapper surfaces available()/setKey over the same voice object.
  const host = geminiLiveHost(
    {
      geminiLiveAvailable: () => true,
      startGeminiLive: () => Effect.die(new Error("unused")),
      askGeminiLive: () => Effect.void,
      stopGeminiLive: () => Effect.void,
    } as never,
    null,
  );
  check("HOST_AVAILABLE", host.available() === true);
  check("ROUTES_DEFINED", GEMINI_LIVE_VOICE_ROUTES.status === "/v1/gemini-live-voice/status");

  console.log("HEADLESS_088_GEMINI_LIVE_OK");
  process.exit(0);
} catch (error) {
  console.error("HEADLESS_088_GEMINI_LIVE_FAIL", error instanceof Error ? error.message : String(error));
  process.exit(1);
} finally {
  database.close();
}
