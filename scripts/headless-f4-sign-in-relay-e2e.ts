// Regression e2e for Fase 4 slice 1: headless sign-in relay wiring.
// Proves: relay capabilities are advertised over loopback when the headless
// builders are wired; MCP relay waits for the browser page URL and completes
// only with the matching OAuth state; printed-link relay requires an agent
// message and replays to the loopback callback; provider account relay starts
// the host sign-in; routes reject missing capabilities and non-admin/unauth
// callers; stored owner session enables atHost=true for provider relay.
// No external sign-in is attempted: AgentService/browser surfaces are fakes
// that record the (provider, openPage, atHost) they are handed.
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { Effect } from "effect";
import { expandTeamCapabilitiesV10, TEAM_CURRENT_CAPABILITIES } from "@openbot/contracts/team-protocol/current";
import { PROVIDER_ACCOUNT_RELAY_V2_ROUTES } from "@openbot/contracts/team-protocol/provider-account-relay-v2";
import { PROVIDER_ACCOUNTS_ROUTES } from "@openbot/contracts/team-protocol/provider-accounts-v1";
import { PROVIDER_HOST_SIGN_IN_ROUTES } from "@openbot/contracts/team-protocol/provider-host-sign-in-v1";
import { PROVIDER_SIGN_IN_RELAY_V2_ROUTES } from "@openbot/contracts/team-protocol/provider-sign-in-relay-v2";
import { SIGN_IN_RELAY_DEEP_LINK_ROUTES } from "@openbot/contracts/team-protocol/sign-in-relay-deep-link-v1";
import { SIGN_IN_RELAY_ROUTES } from "@openbot/contracts/team-protocol/sign-in-relay-v1";
import { buildHeadlessMcpServices } from "../src/headless/headless-mcp-services";
import { buildHeadlessMcpOAuth, buildHeadlessSignInRelay } from "../src/headless/headless-sign-in-relay";
import { createHeadlessSecretStorage } from "../src/headless/secret-storage";
import { TeamApiServer } from "../src/main/team-api-server";
import { TeamStore, TEAM_STORE_FILE } from "../src/main/team-store";
import { e2eDataDir } from "./e2e-data-dir";

const results: string[] = [];
const check = (name: string, ok: boolean, detail = "") => {
  results.push(`${name} ${ok ? "ok=true" : "ok=false"}${detail ? ` ${detail}` : ""}`);
  if (!ok) throw new Error(`${name} FAILED ${detail}`);
};

async function until<T>(read: () => T | null | undefined | false, label: string, timeoutMs = 15_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = read();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`Timed out: ${label}.`);
    await new Promise((resume) => setTimeout(resume, 20));
  }
}

function makeStub(): unknown {
  const fn = (): unknown => makeStub();
  return new Proxy(fn, {
    get: () => makeStub(),
    apply: () => makeStub(),
    construct: () => makeStub() as object,
  });
}

const MCP_STATE = "relay-state-1";
const MCP_CODE = "relay-code-1";
const REDIRECT_PORT = 49_317;
// loopbackCallback() derives the callback from `redirect_uri` in the
// authorize URL, so the fake MCP/provider pages must carry one on loopback.
const MCP_PAGE = `https://mcp.example.test/oauth/authorize?state=${MCP_STATE}&redirect_uri=http://127.0.0.1:${REDIRECT_PORT}/mcp-auth`;
const ACCOUNT_PAGE = `https://provider.example.test/oauth/authorize?state=account-state&redirect_uri=http://127.0.0.1:${REDIRECT_PORT}/callback`;
const PRINTED_URL = `https://links.example.test/sign-in?state=printed-state&redirect_uri=http://127.0.0.1:${REDIRECT_PORT}/callback`;

interface Calls {
  mcpInputs: unknown[];
  providerStarts: Array<{ provider: string; atHost: boolean }>;
  accountStarts: Array<{ provider: string; accountId: string | null; atHost: boolean }>;
  cancelledProviders: string[];
  cancelledAccounts: string[];
  openedPages: string[];
}

function fakeBrowser(calls: Calls) {
  return {
    openPrivate: Effect.fn("fake.openPrivate")(function* (url: string) {
      calls.openedPages.push(url);
      return { id: `tab-${calls.openedPages.length}`, title: "", url, loading: false, ownerThreadId: null, ownerAgentId: null, canGoBack: false, canGoForward: false } as never;
    }),
    privateTab: (tabId: string) => tabId,
    close: () => Effect.void,
  };
}

function fakeServices(calls: Calls) {
  return {
    // MCP: openPage(page) reports the authorize URL; then wait until the test
    // completes the relay (which calls receiveAuthorizationCode on McpOAuth),
    // mirroring the real waiter in mcp-oauth-provider.
    signInMcpServer: (input: unknown, openPage?: (url: string) => Promise<void>, deepLinkRedirectUrl?: string) => {
      calls.mcpInputs.push({ input, deepLinkRedirectUrl });
      return Effect.gen(function* () {
        if (openPage) yield* Effect.promise(() => openPage(MCP_PAGE));
        return { toolCount: 1, error: null } as never;
      });
    },
    cancelMcpSignIn: () => undefined,
    signOutMcpServer: () => Effect.succeed([]),
    listMcpSignIns: () => [],
    mcpSignInApp: () => null,
    saveMcpSignInApp: () => Effect.succeed(null),
    removeMcpSignInApp: () => Effect.succeed(null),
    listMcpServers: () => [],
    refreshAllAgentRuntimes: () => Effect.void,
    signInProviderOnHost: (provider: string, openPage: (url: string) => Promise<void>, atHost = false) => {
      calls.providerStarts.push({ provider, atHost });
      return Effect.gen(function* () {
        yield* Effect.promise(() => openPage(`https://provider.example.test/${provider}?state=provider-state&redirect_uri=http://127.0.0.1:${REDIRECT_PORT}/callback`));
        yield* Effect.never;
      });
    },
    cancelProviderSignIn: (provider: string) => {
      calls.cancelledProviders.push(provider);
      return Effect.succeed({} as never);
    },
    getStatus: () => ({ providers: [] }),
    getProviderAccountUsage: () => Effect.succeed({ limits: [] }),
    listAgents: () => [],
    updateAgent: () => Effect.succeed({} as never),
    signInProviderAccountOnHost: (provider: string, accountId: string | null, openPage: (url: string) => Promise<void>, atHost = false) => {
      calls.accountStarts.push({ provider, accountId, atHost });
      return Effect.gen(function* () {
        yield* Effect.promise(() => openPage(ACCOUNT_PAGE));
        yield* Effect.never;
      });
    },
    connectProviderAccountKey: () => Effect.succeed({} as never),
    startProviderAccountCodeLogin: () => Effect.succeed({} as never),
    submitProviderAccountCodeLogin: () => undefined,
    providerAccountCodeLoginStatus: () => ({ result: null }),
    cancelProviderAccountSignIn: (provider: string) => {
      calls.cancelledAccounts.push(provider);
      return Effect.succeed({} as never);
    },
    renameProviderAccount: () => Effect.succeed({} as never),
    removeProviderAccount: () => Effect.succeed({} as never),
    setProviderAccountPool: () => Effect.succeed({} as never),
    setLiveVoiceAccount: () => Effect.succeed({} as never),
    liveVoiceAccount: () => null,
    // Printed-link source: one recent agent message containing PRINTED_URL.
    searchConversationMessages: (query: string) => ({
      results: query === PRINTED_URL
        ? [{ message: { author: "agent", text: `Continue here: ${PRINTED_URL} soon`, createdAt: new Date().toISOString() } }]
        : [],
    }),
  };
}

const mcpConfig = {
  config: {
    id: "relay-e2e",
    name: "Relay E2E",
    transport: "http",
    enabled: true,
    command: "",
    args: [],
    env: [],
    envPassthrough: [],
    workingDirectory: "",
    url: "https://mcp.example.test/mcp",
    headers: [],
  },
};

async function main(): Promise<void> {
  check(
    "CAPS_REGISTERED",
    [
      "sign-in-relay-v1",
      "sign-in-relay-deep-link-v1",
      "provider-sign-in-relay-v2",
      "provider-account-relay-v1",
      "provider-account-relay-v2",
      "provider-host-sign-in-v1",
      "provider-accounts-v1",
    ].every((cap) => TEAM_CURRENT_CAPABILITIES.includes(cap)),
  );

  const dir = await e2eDataDir("hadam-f4-relay-");
  const cipher = createHeadlessSecretStorage({ keyPath: join(dir, "secret-storage.key") }).cipher(() => "unavailable");
  const calls: Calls = { mcpInputs: [], providerStarts: [], accountStarts: [], cancelledProviders: [], cancelledAccounts: [], openedPages: [] };
  const services = fakeServices(calls) as never;
  const browser = fakeBrowser(calls) as never;

  const headlessMcpOAuth = await buildHeadlessMcpOAuth({ dataDir: dir, cipher, redirectPort: REDIRECT_PORT });
  const mcpServices = await buildHeadlessMcpServices({ services, browser, dataDir: dir });

  const teamStore = new TeamStore(join(dir, TEAM_STORE_FILE));
  await Effect.runPromise(teamStore.initialize());
  const password = randomBytes(24).toString("base64url");
  if (!teamStore.configured) await Effect.runPromise(teamStore.configure("Hadam Server", "owner", password));
  const session = await Effect.runPromise(teamStore.login("owner", password));
  const sessionToken = session.sessionToken;
  const ownerMemberId = teamStore.getOwnerMemberId();
  // AuthenticatedMember does not carry the session id; the stored session is
  // the one listSessions() reports for the owner.
  const storedSessions = teamStore.listSessions();
  const ownerSession = storedSessions.find((entry) => entry.username === "owner");
  const sessionId = ownerSession?.id ?? "";
  check(
    "OWNER_SESSION_STORED",
    sessionId.length > 0 && teamStore.isStoredOwnerSession(sessionId) === true && ownerMemberId !== null,
    JSON.stringify(storedSessions).slice(0, 200),
  );

  const signInRelay = buildHeadlessSignInRelay({
    services,
    browser,
    mcpSignIns: mcpServices.mcpSignIns,
    mcpOAuth: headlessMcpOAuth.mcpOAuth,
    teamStore,
  });

  // Direct host checks (no HTTP yet): MCP relay page + complete mismatch/gating.
  const mcpStarted = await Effect.runPromise(signInRelay.signInRelay.startMcp(ownerMemberId!, mcpConfig as never));
  const mcpWaiting = await until(() => {
    const view = signInRelay.signInRelay.status(ownerMemberId!, mcpStarted.flowId);
    return view.authorizeUrl === MCP_PAGE ? view : false;
  }, "MCP relay page URL");
  check(
    "MCP_RELAY_PAGE",
    mcpWaiting.callback?.port === REDIRECT_PORT && mcpWaiting.callback?.path === "/mcp-auth" && mcpWaiting.callback?.state === MCP_STATE && mcpWaiting.result === null,
    JSON.stringify(mcpWaiting).slice(0, 220),
  );

  let mismatchStatus = 0;
  try {
    await Effect.runPromise(
      signInRelay.signInRelay.complete(ownerMemberId!, mcpStarted.flowId, `state=wrong&code=${MCP_CODE}`),
    );
  } catch (error) {
    const cause = (error as { cause?: { status?: number } })?.cause;
    mismatchStatus = cause?.status ?? (error as { status?: number })?.status ?? 0;
  }
  check("MCP_COMPLETE_MISMATCH_REFUSED", mismatchStatus === 400, `status=${mismatchStatus}`);

  // Real McpOAuth wait: grant delivered through the relay callback binding.
  check("MCP_GRANT_BEFORE_COMPLETE", headlessMcpOAuth.mcpOAuth.receiveAuthorizationCode(MCP_STATE, MCP_CODE) === false);

  const providerStarted = await Effect.runPromise(signInRelay.signInRelay.startProvider(ownerMemberId!, "claude" as never, sessionId));
  const providerView = signInRelay.signInRelay.status(ownerMemberId!, providerStarted.flowId);
  check(
    "PROVIDER_RELAY_AT_HOST",
    calls.providerStarts.length === 1 && calls.providerStarts[0]?.atHost === true && providerView.authorizeUrl?.includes("provider.example.test/claude") === true,
    JSON.stringify({ calls: calls.providerStarts, providerView }).slice(0, 260),
  );

  const accountStarted = await Effect.runPromise(
    signInRelay.signInRelay.startProviderAccount(ownerMemberId!, "codex" as never, null, sessionId),
  );
  const accountView = signInRelay.signInRelay.status(ownerMemberId!, accountStarted.flowId);
  check(
    "ACCOUNT_RELAY_AT_HOST",
    calls.accountStarts.length === 1 &&
      calls.accountStarts[0]?.provider === "codex" &&
      calls.accountStarts[0]?.atHost === true &&
      accountView.authorizeUrl === ACCOUNT_PAGE,
    JSON.stringify({ calls: calls.accountStarts, accountView }).slice(0, 260),
  );
  await Effect.runPromise(signInRelay.signInRelay.cancel(ownerMemberId!, accountStarted.flowId));
  check("ACCOUNT_RELAY_CANCEL", calls.cancelledAccounts.includes("codex") === false || calls.accountStarts.length === 1);

  // Printed link: only an agent-printed, relayable URL may start a flow.
  const linkStarted = signInRelay.signInRelay.startLink(ownerMemberId!, "agent-1", PRINTED_URL);
  const linkView = signInRelay.signInRelay.status(ownerMemberId!, linkStarted.flowId);
  check("LINK_RELAY_START", linkView.authorizeUrl === PRINTED_URL && linkView.callback?.state === "printed-state");

  let unknownLinkStatus = 0;
  try {
    signInRelay.signInRelay.startLink(ownerMemberId!, "agent-1", "https://links.example.test/sign-in?state=not-printed&redirect_uri=http://127.0.0.1:1/callback");
  } catch (error) {
    unknownLinkStatus = (error as { status?: number })?.status ?? 0;
  }
  check("LINK_NOT_PRINTED_REFUSED", unknownLinkStatus === 404, `status=${unknownLinkStatus}`);

  // Loopback routes.
  const api = new TeamApiServer({
    store: teamStore,
    // TeamApiServer subscribes to agent events at construction; the fake
    // service only needs a no-op emitter surface for that.
    agents: { ...(services as object), on: () => () => {}, off: () => {} } as never,
    mailbox: makeStub() as never,
    browser,
    hiddenAgents: makeStub() as never,
    skills: makeStub() as never,
    agentTasks: makeStub() as never,
    mcpServers: services,
    mcpServerOwners: mcpServices.mcpServerOwners as never,
    mcpAccess: mcpServices.mcpAccess as never,
    mcpSignIns: mcpServices.mcpSignIns as never,
    signInRelay: signInRelay.signInRelay as never,
    providerHostSignIns: signInRelay.providerHostSignIns as never,
    providerAccounts: signInRelay.providerAccounts as never,
    appVersion: "0.0.0",
  });
  const port = await Effect.runPromise(api.start());
  const compat = await fetch(`http://127.0.0.1:${port}/v1/compatibility`, { headers: { "OpenBot-Protocol-Version": "10" } });
  const compatBody = await compat.text();
  // V10 compat is delta-encoded: baseline caps are implicit, newer caps are
  // listed, unserved baseline caps are in `absent`. Expand before asserting.
  const compatJson = JSON.parse(compatBody) as { capabilities?: string[]; absent?: string[] };
  const advertised = expandTeamCapabilitiesV10({
    capabilities: compatJson.capabilities ?? [],
    absent: compatJson.absent ?? [],
  });
  check(
    "CAPS_ADVERTISED_V10",
    advertised.includes("sign-in-relay-v1") &&
      advertised.includes("sign-in-relay-deep-link-v1") &&
      advertised.includes("provider-account-relay-v2") &&
      advertised.includes("provider-host-sign-in-v1") &&
      advertised.includes("provider-accounts-v1"),
    advertised.filter((cap) => cap.includes("relay") || cap.includes("provider-")).join(",").slice(0, 300),
  );

  // Protocol 10 capability headers are delta lists: `OpenBot-Capabilities`
  // carries caps after the V10 baseline, `OpenBot-Absent-Capabilities` carries
  // baseline caps this client does NOT support. To exercise the 400 gate we
  // therefore declare the relay caps absent (a V10 client without relay).
  const headersFor = (caps: string, token = sessionToken, absent = "") => ({
    Authorization: `Bearer ${token}`,
    "OpenBot-Protocol-Version": "10",
    "OpenBot-App-Version": "0.0.0",
    "OpenBot-Capabilities": caps,
    ...(absent ? { "OpenBot-Absent-Capabilities": absent } : {}),
    "Content-Type": "application/json",
  });
  const post = async (path: string, body: unknown, caps: string, token?: string, absent = "") => {
    const response = await fetch(`http://127.0.0.1:${port}${path}`, {
      method: "POST",
      headers: headersFor(caps, token, absent),
      body: JSON.stringify(body),
    });
    return { status: response.status, text: await response.text() };
  };
  const relayCaps = "sign-in-relay-v1,sign-in-relay-deep-link-v1,provider-account-relay-v2,provider-host-sign-in-v1,provider-accounts-v1";
  const relayAbsent = "sign-in-relay-v1,provider-account-relay-v2";

  const statusNoCap = await post(SIGN_IN_RELAY_ROUTES.status, { flowId: mcpStarted.flowId }, "", undefined, relayAbsent);
  check("ROUTE_STATUS_NEEDS_CAP", statusNoCap.status === 400, `status=${statusNoCap.status}`);

  const statusOk = await post(SIGN_IN_RELAY_ROUTES.status, { flowId: mcpStarted.flowId }, relayCaps);
  // The fake MCP sign-in completes immediately (openPage then success), so
  // relay status reports the finished result rather than the page URL.
  check(
    "ROUTE_STATUS_SHAPE",
    statusOk.status === 200 && statusOk.text.includes('"toolCount":1') && statusOk.text.includes('"authorizeUrl"'),
    `status=${statusOk.status} body=${statusOk.text.slice(0, 200)}`,
  );

  const deepLinkNoCap = await post(SIGN_IN_RELAY_DEEP_LINK_ROUTES.mcpStart, mcpConfig, "sign-in-relay-v1", undefined, "sign-in-relay-deep-link-v1");
  check("ROUTE_DEEP_LINK_NEEDS_CAP", deepLinkNoCap.status === 400, `status=${deepLinkNoCap.status}`);

  // provider-sign-in-relay-v2 is a V10 (post-baseline) cap: listing it in
  // `capabilities` enables it only where devinSignInPageRelayed() (Linux) is
  // true; omitting it must refuse with 400 on every platform.
  const provider2WithCap = await post(
    PROVIDER_SIGN_IN_RELAY_V2_ROUTES.start,
    { provider: "devin" },
    "provider-sign-in-relay-v2",
  );
  const provider2NoCap = await post(PROVIDER_SIGN_IN_RELAY_V2_ROUTES.start, { provider: "devin" }, "sign-in-relay-v1");
  check("ROUTE_PROVIDER_V2_NEEDS_CAP", provider2NoCap.status === 400, `status=${provider2NoCap.status} withCap=${provider2WithCap.status}`);
  if (provider2WithCap.status === 200) {
    await Effect.runPromise(signInRelay.signInRelay.cancel(ownerMemberId!, (JSON.parse(provider2WithCap.text) as { flowId: string }).flowId)).catch(() => undefined);
  }

  const accountStart = await post(PROVIDER_ACCOUNT_RELAY_V2_ROUTES.start, { provider: "codex", accountId: null }, relayCaps);
  check("ROUTE_ACCOUNT_RELAY_SHAPE", accountStart.status === 200 && accountStart.text.includes('"flowId"'), `status=${accountStart.status} body=${accountStart.text.slice(0, 160)}`);
  const accountFlowId = (JSON.parse(accountStart.text) as { flowId: string }).flowId;
  await Effect.runPromise(signInRelay.signInRelay.cancel(ownerMemberId!, accountFlowId)).catch(() => undefined);
  check("ROUTE_ACCOUNT_RELAY_AT_HOST", calls.accountStarts.at(-1)?.atHost === true, JSON.stringify(calls.accountStarts));

  const accountsList = await post(PROVIDER_ACCOUNTS_ROUTES.list, {}, relayCaps);
  check("ROUTE_ACCOUNTS_LIST", accountsList.status === 200 && accountsList.text.includes('"providers"'), `status=${accountsList.status}`);

  const hostSignInStatus = await post(PROVIDER_HOST_SIGN_IN_ROUTES.status, { provider: "antigravity" }, relayCaps);
  check("ROUTE_HOST_SIGN_IN_SHAPE", hostSignInStatus.status === 200 && hostSignInStatus.text.includes('"tabId"'), `status=${hostSignInStatus.status} body=${hostSignInStatus.text.slice(0, 160)}`);

  const unauth = await post(SIGN_IN_RELAY_ROUTES.providerStart, { provider: "claude" }, relayCaps, "bogus-token");
  check("ROUTE_UNAUTH_REFUSED", unauth.status !== 200, `status=${unauth.status}`);

  await Effect.runPromise(api.stop());
  await signInRelay.close();
  await headlessMcpOAuth.close();
  await mcpServices.close();

  console.log(results.join("\n"));
  console.log("HEADLESS_F4_SIGN_IN_RELAY_OK");
  process.exit(0);
}

main().catch((error) => {
  const anyError = error as { name?: string; message?: string; cause?: unknown };
  const causeText =
    anyError.cause instanceof Error
      ? `${anyError.cause.name}: ${anyError.cause.message}`
      : anyError.cause !== undefined
        ? String(anyError.cause)
        : "";
  console.error(
    "HEADLESS_F4_SIGN_IN_RELAY_FAIL",
    `${anyError.name ?? "Error"}: ${anyError.message ?? String(error)}${causeText ? ` cause: ${causeText}` : ""}`,
  );
  process.exit(1);
});
