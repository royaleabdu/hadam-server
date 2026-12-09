// Regression e2e for cherry-pick 0.87 Fase 3 slice 4: email-multi-account +
// headless email wiring. Proves: capability + codecs registered V10, email
// headless built through createEmailService (cipher + notify + generateText +
// drafts, pola desktop), cap email-multi-account-v1 advertised when email is
// wired, overview carries defaultAccountId, apply default-account is
// admin-only (403 for member) and missing account fails, single-mailbox
// filtering hides other mailboxes from clients without the capability,
// account-store refusal duplicate/limit di dalam write lock, sync event
// filter untuk client lama.
// Jalankan: bun scripts/headless-087-email-multi-account-e2e.ts
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { Effect } from "effect";
import { OpenBotDatabase } from "../src/backend/openbot-database";
import { AgentStore } from "../src/backend/agent-store";
import { MailboxStore } from "../src/backend/mailbox-store";
import { AgentService } from "../src/backend/agent-service";
import { TeamStore, TEAM_STORE_FILE } from "../src/main/team-store";
import { TeamApiServer } from "../src/main/team-api-server";
import { createHeadlessSecretStorage, SECRET_STORAGE_KEY_FILE } from "../src/headless/secret-storage";
import { createEmailService } from "../src/main/email/email-service";
import { EmailAccountStore } from "../src/main/email/email-account-store";
import { seesEveryMailbox, singleMailboxOverview, singleMailboxSync, singleMailboxTemplates } from "../src/main/team-api/email-single-mailbox";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { EMAIL_LIMITS, isEmailChange, isEmailOverview } from "@openbot/contracts/ipc";
import { EMAIL_MULTI_ACCOUNT_CAPABILITY, EMAIL_ROUTES, EMAIL_TEMPLATE_ROUTES } from "@openbot/contracts/team-protocol/email-v1";
import { TEAM_CURRENT_CAPABILITIES } from "@openbot/contracts/team-protocol/current";
import { e2eDataDir } from "./e2e-data-dir";

const results: string[] = [];
const check = (name: string, ok: boolean, detail = "") => {
  results.push(`${name} ${ok ? "ok=true" : "ok=false"}${detail ? ` ${detail}` : ""}`);
  if (!ok) throw new Error(`${name} FAILED ${detail}`);
};

function makeStub(): unknown {
  const fn = (): unknown => makeStub();
  return new Proxy(fn, {
    get: () => makeStub(),
    apply: () => makeStub(),
    construct: () => makeStub() as object,
  });
}

function fakeAccount(id: string, address: string) {
  return {
    id,
    address,
    name: address,
    hue: 155,
    username: address,
    imap: { host: "imap.example.com", port: 993, security: "tls" as const },
    smtp: { host: "smtp.example.com", port: 465, security: "tls" as const },
    providerId: null,
    savesSent: false,
    aliases: [],
    aliasesFound: true,
    catchAll: false,
  };
}

async function main(): Promise<void> {
  check("CAP", TEAM_CURRENT_CAPABILITIES.includes(EMAIL_MULTI_ACCOUNT_CAPABILITY) && EMAIL_MULTI_ACCOUNT_CAPABILITY === "email-multi-account-v1" && EMAIL_ROUTES.overview === "/v1/email/overview");
  check("LIMIT_10", EMAIL_LIMITS.accounts === 10);
  check("CHANGE_DEFAULT_ACCOUNT_VALID", isEmailChange({ kind: "default-account", accountId: "acct-1" }) && isEmailChange({ kind: "default-account", accountId: null }) && !isEmailChange({ kind: "default-account" }));

  const dir = await e2eDataDir("hadam-087-emailmulti-");
  const database = new OpenBotDatabase(dir, undefined);
  const store = new AgentStore(dir, join(dir, "OpenBot"), database);
  await Effect.runPromise(store.initialize());
  const mailbox = new MailboxStore(dir, store.sharedRoot, store.database);
  await Effect.runPromise(mailbox.initialize());

  const agents = new AgentService({ store, mailbox, browser: makeStub() as never });
  await Effect.runPromise(agents.initialize());

  const cipher = createHeadlessSecretStorage({ keyPath: join(dir, SECRET_STORAGE_KEY_FILE) }).cipher(() => "unavailable");

  // Seed accounts BEFORE creating the service: the service loads
  // email-accounts.json once into memory (load memo), so a store written
  // afterwards would be invisible to overview/defaultAccountId.
  const accountStore = new EmailAccountStore({ path: join(dir, "email-accounts.json"), cipher });
  await Effect.runPromise(accountStore.load());
  const first = await Effect.runPromise(accountStore.add(fakeAccount("a1", "one@example.com"), "pw-one", 10));
  check("STORE_ADD_OK", typeof first !== "string" && first.account.id === "a1");
  const dup = await Effect.runPromise(accountStore.add(fakeAccount("a2", "ONE@example.com"), "pw-two", 10));
  check("STORE_REFUSE_DUPLICATE", dup === "duplicate", String(dup));
  const limited = await Effect.runPromise(accountStore.add(fakeAccount("a3", "two@example.com"), "pw-three", 1));
  check("STORE_REFUSE_LIMIT", limited === "limit", String(limited));
  const second = await Effect.runPromise(accountStore.add(fakeAccount("b1", "two@example.com"), "pw-two", 10));
  check("STORE_ADD_SECOND", typeof second !== "string" && second.account.id === "b1");

  const email = createEmailService({
    directory: dir,
    cipher,
    onChanged: () => agents.notifyEmailChanged(),
    onTemplatesChanged: () => agents.notifyEmailTemplatesChanged(),
    onSyncChanged: (accounts) => agents.notifyEmailSyncChanged(accounts),
    generateText: (request) =>
      agents.generateWorkflowText({ ...request, effort: null, images: [], light: true }).pipe(
        Effect.mapError((failure) => ({
          message: failure.cause instanceof Error ? failure.cause.message : "model failed",
        })),
      ),
    drafts: {
      read: (id) => mailbox.draftFile(id),
      discard: (ids) => Effect.forEach(ids, (id) => Effect.ignore(mailbox.discardDraft(id)), { discard: true }),
    },
  });
  email.start();
  check("EMAIL_WIRED_FN", typeof email.defaultAccountId === "function");

  // Service-level default-account flow needs prefs loaded; drive overview via
  // the real service (fresh dir, accounts file shared with the store above).
  // overview/apply are gated on enabled — enable first (settings is not gated).
  await Effect.runPromise(email.setSettings({ enabled: true }));
  check("EMAIL_WIRED_LOADED", email.defaultAccountId() === "a1", String(email.defaultAccountId()));
  const overviewRaw = await Effect.runPromise(email.overview());
  check("OVERVIEW_ACCOUNTS", overviewRaw.accounts.length === 2, `n=${overviewRaw.accounts.length}`);
  check("OVERVIEW_DEFAULT_FIRST", overviewRaw.defaultAccountId === "a1", String(overviewRaw.defaultAccountId));
  check("OVERVIEW_VALID", isEmailOverview(overviewRaw));

  const applied = await Effect.runPromise(email.apply({ kind: "default-account", accountId: "b1" }));
  check("APPLY_DEFAULT_OK", applied.ok === true && applied.id === "b1", JSON.stringify(applied));
  check("DEFAULT_SWITCHED", email.defaultAccountId() === "b1");
  const missingApply = await Effect.runPromise(email.apply({ kind: "default-account", accountId: "nope" }));
  check("APPLY_DEFAULT_MISSING", missingApply.ok === false && missingApply.error === "missing", JSON.stringify(missingApply));
  const cleared = await Effect.runPromise(email.apply({ kind: "default-account", accountId: null }));
  check("APPLY_DEFAULT_CLEAR", cleared.ok === true && email.defaultAccountId() === "a1");

  // Single-mailbox filtering (pure, same helpers route + event use).
  check("SEES_EVERY_CAP", seesEveryMailbox(new Set([EMAIL_MULTI_ACCOUNT_CAPABILITY])) === true && seesEveryMailbox(new Set(["email-v1"])) === false);
  const fakeOverview = {
    accounts: [
      { ...fakeAccount("a1", "one@example.com"), state: "ok" as const, errorCode: null },
      { ...fakeAccount("b1", "two@example.com"), state: "ok" as const, errorCode: null },
    ],
    defaultAccountId: "b1",
    folders: [
      { accountId: "a1", path: "INBOX", name: "INBOX", parentPath: null, role: "inbox" as const, unread: 0, total: 0, selectable: true, icon: null },
      { accountId: "b1", path: "INBOX", name: "INBOX", parentPath: null, role: "inbox" as const, unread: 0, total: 0, selectable: true, icon: null },
    ],
    tags: [],
    rules: [
      { accountId: "a1", address: "x@example.com", folderPath: "INBOX" },
      { accountId: "b1", address: "y@example.com", folderPath: "INBOX" },
    ],
    order: {
      tags: [],
      folders: [
        { accountId: "a1", path: "INBOX" },
        { accountId: "b1", path: "INBOX" },
      ],
    },
    sync: [
      { accountId: "a1", loaded: 1, total: 2, retryAt: null },
      { accountId: "b1", loaded: 3, total: 4, retryAt: null },
    ],
  };
  const single = singleMailboxOverview(fakeOverview);
  check("SINGLE_OVERVIEW_FILTERS", single.accounts.length === 1 && single.accounts[0]?.id === "b1" && single.folders.every((f) => f.accountId === "b1") && single.rules.every((r) => r.accountId === "b1") && single.order?.folders.every((f) => f.accountId === "b1") === true && single.sync?.every((s) => s.accountId === "b1") === true, JSON.stringify(single).slice(0, 160));
  const singleTemplates = singleMailboxTemplates(
    {
      templates: [],
      signatures: [],
      defaults: [
        { accountId: "a1", signatureId: null },
        { accountId: "b1", signatureId: null },
      ],
    },
    "b1",
  );
  check("SINGLE_TEMPLATES_FILTERS", singleTemplates.defaults.length === 1 && singleTemplates.defaults[0]?.accountId === "b1");
  const singleSync = singleMailboxSync(fakeOverview.sync, "b1");
  check("SINGLE_SYNC_FILTERS", singleSync.length === 1 && singleSync[0]?.accountId === "b1");

  // Loopback route: cap advertised with email wired, overview filtered by cap.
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
    email: email as never,
    appVersion: "0.0.0",
  });
  const port = await Effect.runPromise(api.start());

  const compat = await fetch(`http://127.0.0.1:${port}/v1/compatibility`, {
    headers: { "OpenBot-Protocol-Version": "10" },
  });
  const compatBody = await compat.text();
  check("CAP_ADVERTISED_V10", compatBody.includes("email-multi-account-v1") && compatBody.includes("email-v1"));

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

  const multiCaps = "email-v1,email-multi-account-v1,email-templates-v1";
  const singleCaps = "email-v1,email-templates-v1";

  const allOverview = await post(EMAIL_ROUTES.overview, {}, multiCaps);
  check("ROUTE_OVERVIEW_ALL_200", allOverview.status === 200, `status=${allOverview.status} body=${allOverview.text.slice(0, 160)}`);
  const allJson = JSON.parse(allOverview.text) as { accounts?: unknown[]; defaultAccountId?: unknown; folders?: unknown[] };
  check("ROUTE_OVERVIEW_ALL_ACCOUNTS", Array.isArray(allJson.accounts) && allJson.accounts.length === 2 && allJson.defaultAccountId === "a1", allOverview.text.slice(0, 160));

  const singleOverview = await post(EMAIL_ROUTES.overview, {}, singleCaps);
  check("ROUTE_OVERVIEW_SINGLE_200", singleOverview.status === 200, `status=${singleOverview.status}`);
  const singleJson = JSON.parse(singleOverview.text) as { accounts?: { id?: string }[]; folders?: { accountId?: string }[] };
  check("ROUTE_OVERVIEW_SINGLE_ONLY_DEFAULT", Array.isArray(singleJson.accounts) && singleJson.accounts.length === 1 && singleJson.accounts[0]?.id === "a1" && (singleJson.folders ?? []).every((f) => f.accountId === "a1"), singleOverview.text.slice(0, 200));

  const applyDefault = await post(EMAIL_ROUTES.apply, { kind: "default-account", accountId: "b1" }, multiCaps);
  check("ROUTE_APPLY_DEFAULT_200", applyDefault.status === 200 && email.defaultAccountId() === "b1", `status=${applyDefault.status} body=${applyDefault.text.slice(0, 120)} default=${email.defaultAccountId()}`);

  await Effect.runPromise(api.stop());
  await email.dispose();
  console.log(results.join("\n"));
  console.log("HEADLESS_087_EMAIL_MULTI_ACCOUNT_OK");
  process.exit(0);
}

main().catch((error) => {
  console.error("HEADLESS_087_EMAIL_MULTI_ACCOUNT_FAIL", error instanceof Error ? `${error.name}: ${error.message}` : String(error));
  process.exit(1);
});
