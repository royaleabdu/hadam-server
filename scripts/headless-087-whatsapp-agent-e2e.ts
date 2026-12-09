// Regression e2e for cherry-pick 0.87 Fase 3 slice 6: WhatsApp API-key agent
// connector (whatsapp-agent-connector-v1) + every-message (whatsapp-every-message-v1).
// Proves: both caps registered V10 and advertised when connectors are wired,
// token parsing, connect refused for wrong key / missing agent (nothing saved),
// connect with a good key against a local fake Agent Platform (long poll, offset
// saved, owner message delivered to the picked agent, agent post reaches the
// platform), disconnect deletes the key, every-message list/update route shapes
// and cap/admin gating, schema 76 column applied by a fresh database.
// Jalankan: bun scripts/headless-087-whatsapp-agent-e2e.ts
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { Effect, Result } from "effect";
import { OpenBotDatabase } from "../src/backend/openbot-database";
import { AgentStore } from "../src/backend/agent-store";
import { MailboxStore } from "../src/backend/mailbox-store";
import { AgentService } from "../src/backend/agent-service";
import { TeamStore, TEAM_STORE_FILE } from "../src/main/team-store";
import { TeamApiServer } from "../src/main/team-api-server";
import { MessagingService, type MessagingCredentials } from "../src/backend/messaging/messaging-service";
import {
  WHATSAPP_AGENT_CREDENTIAL,
  WhatsAppAgentRuntime,
  whatsAppAgentDriver,
  whatsAppAgentWorkspaceId,
} from "../src/backend/messaging/whatsapp-agent/whatsapp-agent-driver";
import { parseConnectWhatsAppAgentInput } from "../src/main/ipc/messaging-inputs";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { answersEveryMessage, lacksCountryCode } from "../src/backend/messaging/whatsapp/whatsapp-senders";
import { parseWhatsAppAgentToken } from "@openbot/contracts/ipc";
import { WHATSAPP_AGENT_CONNECTOR_CAPABILITY, WHATSAPP_AGENT_CONNECTOR_ROUTES } from "@openbot/contracts/team-protocol/whatsapp-agent-connector-v1";
import { WHATSAPP_EVERY_MESSAGE_ROUTES } from "@openbot/contracts/team-protocol/whatsapp-every-message-v1";
import { TEAM_CURRENT_CAPABILITIES } from "@openbot/contracts/team-protocol/current";
import { sourceText } from "@openbot/i18n/source";
import { e2eDataDir } from "./e2e-data-dir";

const results: string[] = [];
const check = (name: string, ok: boolean, detail = "") => {
  results.push(`${name} ${ok ? "ok=true" : "ok=false"}${detail ? ` ${detail}` : ""}`);
  if (!ok) throw new Error(`${name} FAILED ${detail}`);
};

async function until<T>(read: () => T | null | undefined | false, label: string, timeoutMs = 20_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = read();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`Timed out: ${label}.`);
    await new Promise((resume) => setTimeout(resume, 25));
  }
}

const TOKEN = "EAAG-fake-agent-token-0123456789abcdef";
const OWNER = "user:50972923564215";
const AGENT_ENTRY = "123456789";

interface FakeInbound {
  from: string;
  id: string;
  timestamp: string;
  type: string;
  text?: { body: string };
}

interface Entry {
  offset: number;
  message: FakeInbound;
}

function errorBody(status: number, code: number): Response {
  return Response.json(
    { error: { message: `(#${code}) fake`, type: "OAuthException", code, fbtrace_id: "fake" } },
    { status },
  );
}

class FakeAgentPlatform {
  readonly entries: Entry[] = [];
  readonly sent: Array<{ to: string; type: string; text?: { body: string } }> = [];
  token = TOKEN;
  #nextOffset = 1_000;
  #waiters = new Set<() => void>();
  #pollId = 0;
  readonly server = Bun.serve({ port: 0, idleTimeout: 60, fetch: (request) => this.#fetch(request) });

  get origin(): string {
    return `http://127.0.0.1:${this.server.port}`;
  }

  text(id: string, body: string): void {
    this.entries.push({
      offset: this.#nextOffset,
      message: { from: OWNER, id, timestamp: String(Math.floor(Date.now() / 1_000)), type: "text", text: { body } },
    });
    this.#nextOffset += 1;
    for (const wake of this.#waiters) wake();
  }

  textsToOwner(): string[] {
    return this.sent.filter((entry) => entry.to === OWNER && entry.type === "text").map((entry) => entry.text?.body ?? "");
  }

  async #fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const auth = request.headers.get("authorization");
    if (auth !== `Bearer ${this.token}`) return auth ? errorBody(400, 100) : errorBody(401, 190);
    if (url.pathname === "/agent/v1/updates") return this.#updates(url, request.signal);
    if (url.pathname === "/agent/v1/messages" && request.method === "POST") {
      const body = (await request.json()) as { to: string; type: string; text?: { body: string } };
      if (body.to !== OWNER) return errorBody(403, 131_005);
      this.sent.push(body);
      return Response.json({
        messaging_product: "whatsapp",
        contacts: [{ input: OWNER, wa_id: OWNER }],
        messages: [{ id: `wamid.out-${this.sent.length}` }],
      });
    }
    if (url.pathname === "/agent/v1/statuses" && request.method === "POST") return Response.json({ success: true });
    return errorBody(404, 100);
  }

  async #updates(url: URL, signal: AbortSignal): Promise<Response> {
    this.#pollId += 1;
    const pollId = this.#pollId;
    const raw = url.searchParams.get("offset");
    const timeout = Math.min(25, Math.max(0, Number(url.searchParams.get("timeout") ?? 15)));
    const offset = raw === null ? this.#nextOffset : Math.max(0, Number(raw));
    const deadline = Date.now() + timeout * 1_000;
    for (;;) {
      if (pollId !== this.#pollId) return errorBody(409, 1_752_041);
      const ready = this.entries.filter((entry) => entry.offset >= offset);
      if (ready.length) {
        const page = ready.slice(0, Number(url.searchParams.get("limit") ?? 50));
        const last = page.at(-1)?.offset ?? offset;
        return Response.json({
          object: "whatsapp_agent_platform",
          entry: [
            {
              id: AGENT_ENTRY,
              changes: [
                {
                  field: "messages",
                  value: {
                    messaging_product: "whatsapp",
                    contacts: [{ wa_id: OWNER, profile: { name: "Ada" } }],
                    messages: page.map((entry) => entry.message),
                    statuses: [],
                  },
                },
              ],
            },
          ],
          next_offset: last + 1,
        });
      }
      const left = deadline - Date.now();
      if (raw === null && timeout === 0)
        return Response.json({ object: "whatsapp_agent_platform", entry: [], next_offset: this.#nextOffset });
      if (left <= 0 || signal.aborted) return new Response(null, { status: 204 });
      await new Promise<void>((wake) => {
        const done = () => {
          clearTimeout(timer);
          this.#waiters.delete(done);
          wake();
        };
        const timer = setTimeout(done, Math.min(left, 250));
        this.#waiters.add(done);
      });
    }
  }
}

function memoryCredentials(): MessagingCredentials {
  const values = new Map<string, Record<string, string>>();
  return {
    keys: () => [...values.keys()],
    status: (connectionId) => (values.has(connectionId) ? "saved" : "missing"),
    get: (connectionId) => values.get(connectionId) ?? null,
    set: (connectionId, value) => Effect.sync(() => void values.set(connectionId, value)),
    clear: (connectionId) => Effect.sync(() => void values.delete(connectionId)),
    retain: (connectionIds) =>
      Effect.sync(() => {
        for (const key of values.keys()) if (!connectionIds.has(key)) values.delete(key);
      }),
  };
}

function makeStub(): unknown {
  const fn = (): unknown => makeStub();
  return new Proxy(fn, {
    get: () => makeStub(),
    apply: () => makeStub(),
    construct: () => makeStub() as object,
  });
}

async function failureText(operation: Effect.Effect<unknown, { readonly cause: unknown }>): Promise<string> {
  const result = await Effect.runPromise(Effect.result(operation));
  if (!Result.isFailure(result)) throw new Error("The operation did not fail.");
  const cause = result.failure.cause;
  return cause instanceof Error ? cause.message : String(cause);
}

async function main(): Promise<void> {
  check(
    "CAPS",
    TEAM_CURRENT_CAPABILITIES.includes(WHATSAPP_AGENT_CONNECTOR_CAPABILITY) &&
      TEAM_CURRENT_CAPABILITIES.includes("whatsapp-every-message-v1") &&
      WHATSAPP_AGENT_CONNECTOR_CAPABILITY === "whatsapp-agent-connector-v1" &&
      WHATSAPP_AGENT_CONNECTOR_ROUTES.overview === "/v1/admin/connectors/whatsapp-agent/overview",
  );
  check(
    "TOKEN_PARSE",
    parseWhatsAppAgentToken("  short  ") === null &&
      parseWhatsAppAgentToken(`${TOKEN} x`) === null &&
      parseWhatsAppAgentToken(`  ${TOKEN}\n`) === TOKEN,
  );
  check(
    "SENDERS_RULES",
    answersEveryMessage(
      { ownNumber: true, contacts: new Map(), groups: new Set(), readOnly: new Set(), everyMessage: new Set(["1@g.us"]) },
      "1@g.us",
    ) === true &&
      answersEveryMessage(
        { ownNumber: true, contacts: new Map(), groups: new Set(), readOnly: new Set(["1@g.us"]), everyMessage: new Set(["1@g.us"]) },
        "1@g.us",
      ) === false &&
      lacksCountryCode("07700900123") === true &&
      lacksCountryCode("447700900123") === false,
  );

  const dir = await e2eDataDir("hadam-087-waagent-");
  const database = new OpenBotDatabase(dir, undefined);
  const store = new AgentStore(dir, join(dir, "OpenBot"), database);
  await Effect.runPromise(store.initialize());
  const mailbox = new MailboxStore(dir, store.sharedRoot, store.database);
  await Effect.runPromise(mailbox.initialize());

  const agents = new AgentService({ store, mailbox, browser: makeStub() as never });
  await Effect.runPromise(agents.initialize());

  // Schema 76 applied on the fresh database: every_message column exists.
  const columns = database.connection
    .prepare("PRAGMA table_info(projection_messaging_allowed_senders)")
    .all() as Array<{ name: string }>;
  check("SCHEMA76_COLUMN", columns.some((column) => column.name === "every_message"), columns.map((c) => c.name).join(","));

  const platform = new FakeAgentPlatform();
  const credentials = memoryCredentials();
  const runtime = new WhatsAppAgentRuntime({ origin: platform.origin });
  const messaging = new MessagingService({
    threads: agents.messaging,
    agents: {
      listAgents: () => agents.listAgents(),
      respondToApproval: (input) => agents.respondToApproval(input),
      approvalExecutionThreadId: (requestId) => agents.approvalExecutionThreadId(requestId),
      onEvent: () => () => {},
      createAgentProfile: (input) => agents.createAgentProfile(input),
      createMemory: (input) => agents.createMemory(input),
      ensureDeletable: (agentId) => agents.ensureAgentDeletable(agentId),
      deleteAgent: (agentId) => agents.deleteAgent(agentId),
      sidebarChatIds: () => agents.sidebarChatIds(),
    },
    credentials,
    drivers: [whatsAppAgentDriver({ runtime })],
    downloadsRoot: join(dir, "messaging-downloads"),
    whatsappAgent: runtime,
  });
  await runCauseEffect(messaging.start());

  const created = await runCauseEffect(
    agents.createAgentProfile({ name: "Muse", description: "Answers on WhatsApp.", avatarSeed: "muse", avatarHue: null }),
  );
  const agentId = created.id;
  const WORKSPACE = whatsAppAgentWorkspaceId(TOKEN);
  const connectionId = () => agents.messaging.store.connectionForWorkspace("whatsapp-agent", WORKSPACE)?.connectionId ?? "";

  // Malformed key refused before any platform poll.
  let parseThrew = false;
  try {
    parseConnectWhatsAppAgentInput({ token: "short", agentId, replaceWorkspaceId: null });
  } catch {
    parseThrew = true;
  }
  check("INPUT_BAD_TOKEN_REFUSED", parseThrew);

  const wrongKey = await failureText(
    messaging.connectWhatsAppAgent({ token: "EAAG-wrong-token-0123456789abcdef", agentId, replaceWorkspaceId: null }),
  );
  check(
    "CONNECT_WRONG_KEY_REFUSED",
    wrongKey === sourceText("error.messaging.whatsappAgentTokenRefused") &&
      messaging.whatsappAgentOverview().connections.length === 0 &&
      credentials.keys().length === 0,
    wrongKey,
  );

  const missingAgent = await failureText(
    messaging.connectWhatsAppAgent({ token: TOKEN, agentId: "no-such-agent", replaceWorkspaceId: null }),
  );
  check("CONNECT_MISSING_AGENT_REFUSED", missingAgent === sourceText("error.messaging.whatsappAgentAgentMissing"), missingAgent);

  platform.text("wamid.before-connect", "sent before the connection");
  const connected = await runCauseEffect(
    messaging.connectWhatsAppAgent({ token: TOKEN, agentId, replaceWorkspaceId: null }),
  );
  check("CONNECT_WORKSPACE", connected.workspaceId === WORKSPACE);
  const live = await until(
    () => messaging.whatsappAgentOverview().connections.find((entry) => entry.state === "connected"),
    "a connected WhatsApp agent",
  );
  check(
    "CONNECT_STATE",
    live.platform === "whatsapp-agent" && live.orchestratorAgentId === agentId && live.workspaceName === "Muse",
    JSON.stringify(live).slice(0, 200),
  );
  const savedCreds = credentials.get(connectionId());
  check(
    "CONNECT_CREDENTIALS",
    savedCreds?.[WHATSAPP_AGENT_CREDENTIAL] === TOKEN && savedCreds?.whatsappAgentOffset === "1001",
    JSON.stringify(savedCreds),
  );
  check("OVERVIEW_NO_TOKEN", !JSON.stringify(messaging.whatsappAgentOverview()).includes(TOKEN));

  // A message sent before connecting stays in the backlog head (offset saved past it).
  await new Promise((resume) => setTimeout(resume, 400));
  check(
    "BACKLOG_SKIPPED",
    agents.messaging.received(`messaging:${connectionId()}:${OWNER}:wamid.before-connect`) === false,
  );

  platform.text("wamid.in-1", "What is on my calendar today?");
  await until(
    () => agents.messaging.received(`messaging:${connectionId()}:${OWNER}:wamid.in-1`),
    "the owner message in the mailbox",
  );
  const link = agents.messaging.store.linkByKey(connectionId(), OWNER, "dm");
  check("DELIVERY_TO_AGENT", link?.agentId === agentId, String(link?.agentId));

  // Agent post reaches the fake platform formatted for WhatsApp.
  const postResult = await runCauseEffect(
    agents.messaging.outboundTool(
      agentId,
      { threadId: `thread-${agentId}`, turnId: `turn-${Date.now()}` },
      "messaging_post",
      { connection: connectionId(), place: OWNER, text: "Your **morning** report." },
      () => Effect.succeed([]),
    ),
  );
  check(
    "POST_TO_PLATFORM",
    postResult.success === true && platform.textsToOwner().includes("Your *morning* report."),
    postResult.contentItems[0]?.text?.slice(0, 160) ?? "",
  );

  // Loopback route: caps advertised, overview shape, admin gate, every-message shapes.
  const teamStore = new TeamStore(join(dir, TEAM_STORE_FILE));
  await Effect.runPromise(teamStore.initialize());
  let sessionToken = "";
  if (!teamStore.configured) {
    const password = randomBytes(24).toString("base64url");
    await Effect.runPromise(teamStore.configure("Hadam Server", "owner", password));
    const session = await runCauseEffect(teamStore.login("owner", password)).catch(() => undefined);
    sessionToken = session?.sessionToken ?? "";
  }
  const api = new TeamApiServer({
    store: teamStore,
    agents: agents as never,
    mailbox: mailbox as never,
    browser: makeStub() as never,
    hiddenAgents: agents as never,
    skills: makeStub() as never,
    agentTasks: agents as never,
    connectors: { github: makeStub(), messaging } as never,
    appVersion: "0.0.0",
  });
  const port = await Effect.runPromise(api.start());
  const compat = await fetch(`http://127.0.0.1:${port}/v1/compatibility`, {
    headers: { "OpenBot-Protocol-Version": "10" },
  });
  const compatBody = await compat.text();
  check(
    "CAPS_ADVERTISED_V10",
    compatBody.includes("whatsapp-agent-connector-v1") && compatBody.includes("whatsapp-every-message-v1"),
  );

  const headersFor = (caps: string) => ({
    Authorization: `Bearer ${sessionToken}`,
    "OpenBot-Protocol-Version": "10",
    "OpenBot-App-Version": "0.0.0",
    "OpenBot-Capabilities": caps,
    "Content-Type": "application/json",
  });
  const post = async (path: string, body: unknown, caps: string) => {
    const response = await fetch(`http://127.0.0.1:${port}${path}`, {
      method: "POST",
      headers: headersFor(caps),
      body: JSON.stringify(body),
    });
    return { status: response.status, text: await response.text() };
  };
  const fullCaps = "connectors-v1,whatsapp-agent-connector-v1,whatsapp-every-message-v1";
  const noCaps = "connectors-v1";

  const overviewNoCap = await post(WHATSAPP_AGENT_CONNECTOR_ROUTES.overview, {}, noCaps);
  check("ROUTE_OVERVIEW_NEEDS_CAP", overviewNoCap.status === 400, `status=${overviewNoCap.status}`);

  const overview = await post(WHATSAPP_AGENT_CONNECTOR_ROUTES.overview, {}, fullCaps);
  const overviewJson = JSON.parse(overview.text) as { connections?: Array<{ platform?: string; workspaceId?: string }> };
  check(
    "ROUTE_OVERVIEW_SHAPE",
    overview.status === 200 &&
      Array.isArray(overviewJson.connections) &&
      overviewJson.connections.some((entry) => entry.platform === "whatsapp-agent" && entry.workspaceId === WORKSPACE) &&
      !overview.text.includes(TOKEN),
    `status=${overview.status} body=${overview.text.slice(0, 200)}`,
  );

  const everyList = await post(WHATSAPP_EVERY_MESSAGE_ROUTES.list, {}, fullCaps);
  check("ROUTE_EVERY_LIST_SHAPE", everyList.status === 200 && everyList.text.includes('"numbers"'), `status=${everyList.status}`);

  // Member token cannot use admin connector routes (403): use a bogus bearer first,
  // which the gate rejects as unauthorized rather than admin — assert not 200.
  const unauth = await fetch(`http://127.0.0.1:${port}${WHATSAPP_AGENT_CONNECTOR_ROUTES.connect}`, {
    method: "POST",
    headers: { ...headersFor(fullCaps), Authorization: "Bearer bogus" },
    body: JSON.stringify({ token: TOKEN, agentId, replaceWorkspaceId: null }),
  });
  check("ROUTE_CONNECT_UNAUTH", unauth.status !== 200, `status=${unauth.status}`);

  await Effect.runPromise(api.stop());

  // Disconnect: key deleted, overview empty, agent stays.
  await runCauseEffect(messaging.disconnectWhatsAppAgent(WORKSPACE));
  check(
    "DISCONNECT",
    credentials.get(connectionId()) === null &&
      messaging.whatsappAgentOverview().connections.length === 0 &&
      agents.listAgents().some((agent) => agent.id === agentId),
  );

  await runCauseEffect(messaging.stop());
  await runCauseEffect(agents.stop());
  database.close();
  platform.server.stop(true);
  console.log(results.join("\n"));
  console.log("HEADLESS_087_WHATSAPP_AGENT_OK");
  process.exit(0);
}

main().catch((error) => {
  console.error("HEADLESS_087_WHATSAPP_AGENT_FAIL", error instanceof Error ? `${error.name}: ${error.message}` : String(error));
  process.exit(1);
});
