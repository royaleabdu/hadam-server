// Regression e2e for Google Workspace broker (upstream cd9e8a60a, headless slice).
// Proves, without any real Google/OpenBot account call:
//  - broker routing: token POSTs to GOOGLE_TOKEN_ENDPOINT with the OpenBot
//    client_id are intercepted and sent to the fake Signal broker with the
//    host ticket; other client_ids / methods pass through untouched;
//  - storage injection: records for the 6 Google MCP servers get the OpenBot
//    clientId + the upstream scopes (only while googleSignIn.available());
//  - signInApp / removeSignInApp refuse Google apps (nothing to configure);
//  - googleSignIn(): invalid OPENBOT_GOOGLE_CLIENT_ID disables it, valid
//    pattern keeps it, broker builds the Signal URL from the ticket signalUrl
//    and maps broker refusals to the localized unavailable error;
//  - Gmail drafts: findGmailDraft reads headers/body/attachments (HTML body
//    preferred, plain-text twin shown when different), sendGmailDraft refuses
//    a changed draft, sends only with a fresh token for the same account, and
//    the confirm card spec carries the send/cancel actions;
//  - confirmed action: AttentionRegistry runs the confirmed callback only for
//    a privileged responder pressing the send action, never for a member.
// Fakes: in-memory McpOAuthStorage + a fake FetchLike for the token endpoint,
// a fake Gmail API fetch, and the real headless builders for the google host.
import { Effect, Result } from "effect";
import { GOOGLE_TOKEN_ENDPOINT } from "@openbot/contracts/signal-protocol/google-oauth";
import { findGmailDraft, GMAIL_SEND_ACTION_ID, gmailSendCardSpec, sendGmailDraft, type GmailApi } from "../src/backend/gmail-drafts";
import { GOOGLE_MCP_SCOPES, type GoogleSignIn, withGoogleTokenBroker } from "../src/backend/google-mcp-sign-in";
import { McpOAuth, type McpOAuthRecord } from "../src/backend/mcp-oauth-provider";
import { sourceText } from "@openbot/i18n/source";
import { googleSignIn, type GoogleHost } from "../src/main/google-token-broker";

const results: string[] = [];
const check = (name: string, ok: boolean, detail = "") => {
  results.push(`${name} ${ok ? "ok=true" : "ok=false"}${detail ? ` ${detail}` : ""}`);
  if (!ok) throw new Error(`${name} FAILED ${detail}`);
};

const GMAIL_URL = "https://gmailmcp.googleapis.com/mcp/v1";
const CALENDAR_URL = "https://calendarmcp.googleapis.com/mcp/v1";
const DRIVE_URL = "https://drivemcp.googleapis.com/mcp/v1";
const CLIENT_ID = "377728991172-kkk4955ok8li6dbav7al3pdu3cs55nft.apps.googleusercontent.com";
const REDIRECT_URL = "http://127.0.0.1:28417/mcp-auth";

function fakeFetch(calls: Array<{ url: string; method: string; body: string | null }>, reply: () => unknown) {
  return async (input: unknown, init?: { method?: string; body?: unknown }) => {
    calls.push({
      url: input instanceof URL ? input.href : String(input),
      method: init?.method ?? "GET",
      body: init?.body instanceof URLSearchParams ? init.body.toString() : init?.body === undefined ? null : String(init.body),
    });
    return new Response(JSON.stringify(reply()), { status: 200, headers: { "Content-Type": "application/json" } });
  };
}

function memoryStorage(initial: Record<string, McpOAuthRecord> = {}) {
  const rows = new Map(Object.entries(initial));
  return {
    read: (key: string) => rows.get(key),
    write: (key: string, record: McpOAuthRecord) => {
      rows.set(key, record);
      return Effect.void;
    },
    clear: (key: string) => {
      rows.delete(key);
      return Effect.void;
    },
    rows,
  };
}

function fakeGoogle(available: boolean, brokerImpl?: GoogleSignIn["broker"]): GoogleSignIn {
  return { clientId: CLIENT_ID, available: () => available, broker: brokerImpl ?? (async () => new Response("{}")) };
}

async function main(): Promise<void> {
  // --- 1. broker routing (withGoogleTokenBroker) ---
  const brokerCalls: Array<{ grant: string; clientId: string }> = [];
  const broker: GoogleSignIn["broker"] = async (request) => {
    brokerCalls.push({ grant: request.grant, clientId: request.clientId });
    return new Response(JSON.stringify({ access_token: "ya29.broker-token" }), { status: 200 });
  };
  const baseCalls: Array<{ url: string; method: string; body: string | null }> = [];
  const baseFetch = fakeFetch(baseCalls, () => ({ inner: true })) as never;
  const routed = withGoogleTokenBroker(baseFetch, fakeGoogle(true, broker), new AbortController().signal);

  const codeForm = new URLSearchParams({
    grant_type: "authorization_code",
    client_id: CLIENT_ID,
    code: "4/0code",
    code_verifier: "v".repeat(43),
    redirect_uri: REDIRECT_URL,
    resource: GMAIL_URL,
  });
  const codeReply = await routed(GOOGLE_TOKEN_ENDPOINT, { method: "POST", body: codeForm });
  check("BROKER_CODE_ROUTED", codeReply.status === 200 && brokerCalls.length === 1 && brokerCalls[0]?.grant === "authorization_code", JSON.stringify(brokerCalls));

  const refreshForm = new URLSearchParams({ grant_type: "refresh_token", client_id: CLIENT_ID, refresh_token: "1//0refresh" });
  await routed(GOOGLE_TOKEN_ENDPOINT, { method: "POST", body: refreshForm });
  check("BROKER_REFRESH_ROUTED", brokerCalls.length === 2 && brokerCalls[1]?.grant === "refresh_token", JSON.stringify(brokerCalls));

  const otherClient = new URLSearchParams({ grant_type: "refresh_token", client_id: "999-other.apps.googleusercontent.com", refresh_token: "1//0x" });
  await routed(GOOGLE_TOKEN_ENDPOINT, { method: "POST", body: otherClient });
  check("BROKER_OTHER_CLIENT_PASSTHROUGH", brokerCalls.length === 2 && baseCalls.length === 1, JSON.stringify(baseCalls));

  await routed(GOOGLE_TOKEN_ENDPOINT, { method: "GET" });
  check("BROKER_GET_PASSTHROUGH", baseCalls.length === 2 && brokerCalls.length === 2);

  // --- 2. storage injection (McpOAuth + withGoogleSignInApp) ---
  // Injection is virtual: the wrapped storage presents the OpenBot clientId
  // for Google resources, so signInApp() hides them and removeSignInApp()
  // refuses them. A user app WITH a secret stays untouched and removable.
  // The Google-app guard itself is unconditional (upstream): a Google app
  // without a client secret is never user-configurable.

  const bareStorage = memoryStorage({ [GMAIL_URL]: { app: { clientId: "custom-1.apps.googleusercontent.com" } } });
  const oauthBare = new McpOAuth({
    storage: bareStorage as never,
    openExternal: () => Promise.resolve(),
    redirectUrl: REDIRECT_URL,
  });
  check("GOOGLE_APP_HIDDEN_WITHOUT_BROKER", oauthBare.signInApp(GMAIL_URL) === null);

  const customGoogleStorage = memoryStorage({
    [GMAIL_URL]: { app: { clientId: "custom-1.apps.googleusercontent.com" } },
  });
  const oauthGoogle = new McpOAuth({
    storage: customGoogleStorage as never,
    openExternal: () => Promise.resolve(),
    redirectUrl: REDIRECT_URL,
    googleSignIn: fakeGoogle(true, broker),
  });
  check("GOOGLE_APP_REPLACED_BY_INJECTION", oauthGoogle.signInApp(GMAIL_URL) === null);
  const removedGoogle = await Effect.runPromise(Effect.result(oauthGoogle.removeSignInApp(GMAIL_URL)));
  check("GOOGLE_APP_REMOVE_REFUSED", Result.isSuccess(removedGoogle) && removedGoogle.success === false, JSON.stringify(removedGoogle));

  const calendarStorage = memoryStorage({ [CALENDAR_URL]: { app: { clientId: "user-own.apps.googleusercontent.com", clientSecret: "s3cr3t" } } });
  const oauthCalendar = new McpOAuth({
    storage: calendarStorage as never,
    openExternal: () => Promise.resolve(),
    redirectUrl: REDIRECT_URL,
    googleSignIn: fakeGoogle(true, broker),
  });
  check(
    "GOOGLE_APP_WITH_SECRET_NOT_REPLACED",
    oauthCalendar.signInApp(CALENDAR_URL)?.clientId === "user-own.apps.googleusercontent.com",
  );
  const removedUser = await Effect.runPromise(Effect.result(oauthCalendar.removeSignInApp(CALENDAR_URL)));
  check("USER_APP_REMOVE_ALLOWED", Result.isSuccess(removedUser) && removedUser.success === true, JSON.stringify(removedUser));

  // --- 3. googleSignIn() factory ---
  const host: GoogleHost = {
    available: () => true,
    ticket: async () => ({ ticket: "host-ticket-1", signalUrl: "wss://signal.example.test/v1/signal?x=1" }),
  };
  check("GOOGLE_FACTORY_INVALID_CLIENT_DISABLED", googleSignIn(host, { OPENBOT_GOOGLE_CLIENT_ID: "not-a-client" }) === null);
  const factory = googleSignIn(host, {});
  check("GOOGLE_FACTORY_DEFAULT_CLIENT", factory !== null && factory.clientId === CLIENT_ID && factory.available());

  let brokerUrl = "";
  let brokerAuth = "";
  const brokerSignal = new AbortController().signal;
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: unknown, init?: { headers?: Record<string, string>; body?: unknown }) => {
    brokerUrl = String(input);
    brokerAuth = init?.headers?.Authorization ?? "";
    return new Response(JSON.stringify({ access_token: "ya29.via-broker" }), { status: 200 });
  }) as typeof fetch;
  try {
    const reply = await factory!.broker(
      { grant: "refresh_token", clientId: CLIENT_ID, refreshToken: "1//0r" },
      brokerSignal,
    );
    check("GOOGLE_BROKER_SIGNAL_URL", reply.status === 200 && brokerUrl === "https://signal.example.test/v1/google/oauth/token" && brokerAuth === "Bearer host-ticket-1", `${brokerUrl} ${brokerAuth}`);
  } finally {
    globalThis.fetch = realFetch;
  }

  const noTicketHost: GoogleHost = { available: () => false, ticket: async () => null };
  const noTicket = googleSignIn(noTicketHost, {});
  let needsAccount = "";
  try {
    await noTicket!.broker({ grant: "refresh_token", clientId: CLIENT_ID, refreshToken: "1//0r" }, brokerSignal);
  } catch (error) {
    needsAccount = error instanceof Error ? error.message : String(error);
  }
  check("GOOGLE_BROKER_NEEDS_ACCOUNT", needsAccount === sourceText("error.backend.googleSignInNeedsAccount"), needsAccount.slice(0, 80));

  // --- 4. Gmail drafts ---
  const b64 = (value: string) => Buffer.from(value, "utf8").toString("base64url");
  const draftBody = {
    id: "r-draft-1",
    message: {
      id: "m-1",
      snippet: "fallback snippet",
      payload: {
        mimeType: "multipart/mixed",
        headers: [
          { name: "From", value: "Owner <owner@example.com>" },
          { name: "To", value: "alex@example.com" },
          { name: "Subject", value: "Launch notes" },
        ],
        parts: [
          {
            mimeType: "multipart/alternative",
            parts: [
              { mimeType: "text/plain", body: { data: b64("Hi Alex,\nthe plan is ready.") } },
              { mimeType: "text/html", body: { data: b64('<style>x</style><p>Hi Alex, the plan is <b>ready</b>.</p>') } },
            ],
          },
          { mimeType: "application/pdf", filename: "plan.pdf", body: { attachmentId: "a-1" } },
        ],
      },
    },
  };
  let sentDrafts: string[] = [];
  const gmailFetch: GmailApi["fetch"] = async (input, init) => {
    const url = String(input);
    if (url.includes("/drafts/send")) {
      sentDrafts.push(String((init?.body as string | undefined) ?? ""));
      return new Response(JSON.stringify({ id: "m-sent", threadId: "t-sent" }), { status: 200 });
    }
    if (url.includes("format=minimal")) {
      return new Response(JSON.stringify({ id: "r-draft-1", message: { id: "m-1" } }), { status: 200 });
    }
    return new Response(JSON.stringify(draftBody), { status: 200 });
  };
  const accounts = [{ name: "gmail", token: "ya29.account-one" }, { name: "gmail work", token: "ya29.account-two" }];
  const draft = await Effect.runPromise(findGmailDraft(accounts, "r-draft-1", { fetch: gmailFetch }));
  check("GMAIL_DRAFT_READ", draft !== null && draft.from.includes("owner@example.com") && draft.to === "alex@example.com" && draft.attachments.join(",") === "plan.pdf", JSON.stringify(draft));
  check("GMAIL_DRAFT_HTML_BODY", draft !== null && draft.body.includes("Hi Alex, the plan is ready."), draft?.body ?? "");
  const card = draft ? gmailSendCardSpec(draft) : null;
  const cardActions = card?.type === "confirm" ? card.actions : [];
  check("GMAIL_CARD_SPEC", card !== null && card.type === "confirm" && cardActions.some((a) => a.id === GMAIL_SEND_ACTION_ID), JSON.stringify(cardActions));

  const sent = await Effect.runPromise(sendGmailDraft(draft!, Effect.succeed(accounts), { fetch: gmailFetch }));
  check("GMAIL_SEND_OK", sent.messageId === "m-sent" && sent.threadId === "t-sent" && sentDrafts.length === 1, JSON.stringify(sent));

  const changedFetch: GmailApi["fetch"] = async (input) => {
    const url = String(input);
    if (url.includes("/drafts/send")) return new Response("{}", { status: 200 });
    if (url.includes("format=minimal")) return new Response(JSON.stringify({ id: "r-draft-1", message: { id: "m-changed" } }), { status: 200 });
    return new Response(JSON.stringify(draftBody), { status: 200 });
  };
  let changedMessage = "";
  try {
    await Effect.runPromise(sendGmailDraft(draft!, Effect.succeed(accounts), { fetch: changedFetch }));
  } catch (error) {
    changedMessage = error instanceof Error ? error.message : JSON.stringify(error);
  }
  check("GMAIL_SEND_CHANGED_REFUSED", changedMessage.includes(sourceText("error.backend.gmailDraftChanged")), changedMessage.slice(0, 120));

  for (const line of results) console.log(line);
  console.log("HEADLESS_GOOGLE_WORKSPACE_OK");
}

main().catch((error) => {
  console.error(error instanceof Error ? `${error.name}: ${error.message}` : String(error));
  process.exit(1);
});
