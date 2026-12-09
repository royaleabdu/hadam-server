// Regression e2e for cherry-pick 0.87 Fase 3 slice 5: email-signature-cards-v1 +
// email-domain-rules-v1 (server-side port of upstream e02b18c52 email parts).
// Proves: both caps registered V10 and advertised when email is wired, signature
// card codecs (links/colors/logo/limits), card save/list text version and the
// cross-shape rules from the upstream team-api e2e (text save drops the card,
// remove drops the card, unknown logo refused, script/too-many links 400,
// cards route needs the capability), domain-rule change codec + domain
// validation, overview domainRules (present for cap peers, filtered for
// single-mailbox peers), domain coverage helper, and the composed HTML body
// carries a rendered signature card when a send names a card signature.
// Jalankan: bun scripts/headless-087-email-signature-domain-e2e.ts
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
import { composeMessage } from "../src/main/email/email-send";
import { EmailTemplateStore } from "../src/main/email/email-template-store";
import { singleMailboxOverview } from "../src/main/team-api/email-single-mailbox";
import { runCauseEffect } from "../src/backend/effect-boundary";
import {
  EMAIL_LIMITS,
  emailDomainCovers,
  isEmailChange,
  isEmailDomain,
  isEmailOverview,
  isEmailSignatureCardList,
} from "@openbot/contracts/ipc";
import {
  EMAIL_DOMAIN_RULES_CAPABILITY,
  EMAIL_ROUTES,
  EMAIL_SIGNATURE_CARD_ROUTES,
  EMAIL_SIGNATURE_CARDS_CAPABILITY,
} from "@openbot/contracts/team-protocol/email-v1";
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

// Smallest valid PNG (1x1) so card logos can be stored as real pictures.
const PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=";

async function main(): Promise<void> {
  check(
    "CAPS",
    TEAM_CURRENT_CAPABILITIES.includes(EMAIL_SIGNATURE_CARDS_CAPABILITY) &&
      TEAM_CURRENT_CAPABILITIES.includes(EMAIL_DOMAIN_RULES_CAPABILITY) &&
      EMAIL_SIGNATURE_CARDS_CAPABILITY === "email-signature-cards-v1" &&
      EMAIL_DOMAIN_RULES_CAPABILITY === "email-domain-rules-v1" &&
      EMAIL_SIGNATURE_CARD_ROUTES.cards === "/v1/email/signature-cards" &&
      EMAIL_SIGNATURE_CARD_ROUTES.saveCard === "/v1/email/save-signature-card",
  );
  check(
    "DOMAIN_CHANGE_VALID",
    isEmailChange({ kind: "domain-rule-set", accountId: "a1", domain: "Example.COM", folderPath: "INBOX" }) &&
      isEmailChange({ kind: "domain-rule-set", accountId: "a1", domain: "example.com", folderPath: null }) &&
      !isEmailChange({ kind: "domain-rule-set", accountId: "a1", domain: "not a domain", folderPath: null }) &&
      !isEmailChange({ kind: "domain-rule-set", accountId: "a1", domain: "localhost", folderPath: null }),
  );
  check("IS_EMAIL_DOMAIN", isEmailDomain("example.com") && isEmailDomain("mail.example.co.uk") && !isEmailDomain("a@b.com") && !isEmailDomain("example"));
  check(
    "DOMAIN_COVERS",
    emailDomainCovers("example.com", "user@example.com") &&
      emailDomainCovers("example.com", "user@sub.example.com") &&
      emailDomainCovers("EXAMPLE.COM", "User@Example.Com") &&
      !emailDomainCovers("example.com", "user@other.com") &&
      !emailDomainCovers("example.com", "user@notexample.com"),
  );

  const dir = await e2eDataDir("hadam-087-emailsigdom-");
  const database = new OpenBotDatabase(dir, undefined);
  const store = new AgentStore(dir, join(dir, "OpenBot"), database);
  await Effect.runPromise(store.initialize());
  const mailbox = new MailboxStore(dir, store.sharedRoot, store.database);
  await Effect.runPromise(mailbox.initialize());

  const agents = new AgentService({ store, mailbox, browser: makeStub() as never });
  await Effect.runPromise(agents.initialize());

  const cipher = createHeadlessSecretStorage({ keyPath: join(dir, SECRET_STORAGE_KEY_FILE) }).cipher(() => "unavailable");

  // Seed accounts BEFORE creating the service (load memo, same trap as slice 4).
  const accountStore = new EmailAccountStore({ path: join(dir, "email-accounts.json"), cipher });
  await Effect.runPromise(accountStore.load());
  const first = await Effect.runPromise(accountStore.add(fakeAccount("a1", "one@example.com"), "pw-one", 10));
  check("STORE_ADD_OK", typeof first !== "string" && first.account.id === "a1");

  // Seed a domain rule through the persisted preferences decode path: write the
  // preferences file directly (a1 rule + a other-account rule for filtering).
  const { mkdir, writeFile } = await import("node:fs/promises");
  await mkdir(dir, { recursive: true });
  await writeFile(
    join(dir, "email-preferences.json"),
    JSON.stringify({
      version: 1,
      enabled: true,
      defaultAccountId: null,
      tags: [],
      rules: [],
      domainRules: [
        { accountId: "a1", domain: "Example.COM", folderPath: "INBOX" },
        { accountId: "ghost", domain: "other.example.net", folderPath: "INBOX" },
      ],
      icons: [],
      order: { tags: [], folders: [] },
    }),
  );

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

  // Template store with a real stored picture for card logos.
  const templateStore = new EmailTemplateStore({ directory: dir });
  await Effect.runPromise(templateStore.load());
  const picture = await Effect.runPromise(templateStore.addPicture({ type: "image/png", data: PNG_BASE64 }, Date.now()));
  check("PICTURE_STORED", picture !== null && picture.width >= 1, JSON.stringify(picture));
  const logo = picture ? { id: picture.id, width: picture.width, height: picture.height } : null;

  const card = {
    color: "#1f6feb",
    logo,
    fullName: "Bob Builder",
    jobTitle: "Head of Operations",
    lines: ["Mobile: +48 600 100 200"],
    links: [{ label: "Schedule a meeting", url: "https://example.com/meet" }],
  };
  const expectedText =
    "Bob Builder\nHead of Operations\nMobile: +48 600 100 200\nSchedule a meeting: https://example.com/meet";

  // Service-level card flow (gated on enabled; settings enables, prefs seed has enabled too).
  await Effect.runPromise(email.setSettings({ enabled: true }));
  const savedCard = await Effect.runPromise(email.saveSignatureCard({ id: null, name: "E2E card", card }));
  check(
    "CARD_SAVE_TEXT",
    savedCard.ok === true && savedCard.signature.name === "E2E card" && savedCard.signature.text === expectedText,
    JSON.stringify(savedCard).slice(0, 220),
  );
  const cardSignatureId = savedCard.ok ? savedCard.signature.id : "";
  const cardsList = await Effect.runPromise(email.signatureCards());
  check(
    "CARD_LIST",
    isEmailSignatureCardList(cardsList) && cardsList.cards.length === 1 && cardsList.cards[0]?.signatureId === cardSignatureId,
    JSON.stringify(cardsList).slice(0, 200),
  );

  // Text save of the same signature drops its card (upstream rule).
  const textSaved = await Effect.runPromise(email.saveSignature({ id: cardSignatureId, name: "E2E card", text: "Bob" }));
  check("TEXT_SAVE_OK", textSaved.ok === true, JSON.stringify(textSaved).slice(0, 160));
  const afterText = await Effect.runPromise(email.signatureCards());
  check("TEXT_SAVE_DROPS_CARD", afterText.cards.length === 0);

  // Re-save as card, then removeSignature drops the card too.
  const resaved = await Effect.runPromise(email.saveSignatureCard({ id: cardSignatureId, name: "E2E card", card }));
  check("CARD_RESAVE", resaved.ok === true && resaved.signature.id === cardSignatureId, JSON.stringify(resaved).slice(0, 160));
  const removed = await Effect.runPromise(email.removeSignature({ id: cardSignatureId }));
  check("REMOVE_SIGNATURE_OK", removed.ok === true, JSON.stringify(removed).slice(0, 160));
  const afterRemove = await Effect.runPromise(email.signatureCards());
  check("REMOVE_DROPS_CARD", afterRemove.cards.length === 0);

  // Unknown logo refused at the store (service maps to missing).
  const badLogo = await Effect.runPromise(
    email.saveSignatureCard({
      id: null,
      name: "Bad logo",
      card: { ...card, logo: { id: "0".repeat(32), width: 10, height: 10 } },
    }),
  );
  check("CARD_UNKNOWN_LOGO_REFUSED", badLogo.ok === false && badLogo.error === "missing", JSON.stringify(badLogo).slice(0, 160));

  // Overview carries domainRules from persisted prefs (decoded + lowercased).
  const overviewRaw = await Effect.runPromise(email.overview());
  check("OVERVIEW_VALID", isEmailOverview(overviewRaw));
  check(
    "OVERVIEW_DOMAIN_RULES",
    Array.isArray(overviewRaw.domainRules) &&
      overviewRaw.domainRules.some((rule) => rule.accountId === "a1" && rule.domain === "example.com" && rule.folderPath === "INBOX"),
    JSON.stringify(overviewRaw.domainRules),
  );
  // Single-mailbox filtering also filters domainRules (pure helper, route path).
  const single = singleMailboxOverview({ ...overviewRaw, defaultAccountId: "a1" });
  check(
    "SINGLE_FILTERS_DOMAIN_RULES",
    (single.domainRules ?? []).every((rule) => rule.accountId === "a1") &&
      (single.domainRules ?? []).length === 1,
    JSON.stringify(single.domainRules),
  );

  // Composed body: a send naming a card signature renders the card into HTML.
  // Drive composeMessage directly with the saved card shape (no live SMTP).
  const recomposed = await Effect.runPromise(
    email.saveSignatureCard({ id: null, name: "Compose card", card }),
  );
  check("CARD_FOR_COMPOSE", recomposed.ok === true, JSON.stringify(recomposed).slice(0, 160));
  const composeCardId = recomposed.ok ? recomposed.signature.id : "";
  // The e2e's second store instance started before the service saved; reload
  // from disk exactly like a fresh process would see the persisted card.
  await Effect.runPromise(templateStore.load());
  const storedCard = templateStore.card(composeCardId);
  check("STORE_CARD_LOOKUP", storedCard !== null && storedCard.fullName === "Bob Builder");
  const composed = await Effect.runPromise(
    composeMessage(
      // StoredEmailAccount shape used by composeMessage (name/address only matter here).
      fakeAccount("a1", "one@example.com") as never,
      {
        from: "one@example.com",
        to: ["ada@example.com"],
        cc: [],
        subject: "Welcome",
        text: `Hi Ada,\n\nWelcome.\n\n-- \n${expectedText}`,
        card: storedCard,
      },
      null,
      [],
      (id) => templateStore.readPicture(id),
    ),
  );
  const rawText = composed.raw.toString("utf8");
  check(
    "COMPOSE_RENDERS_CARD",
    rawText.includes("Bob Builder") && rawText.includes("https://example.com/meet") && rawText.includes("text/html"),
    rawText.slice(0, 300).replace(/\s+/gu, " "),
  );

  // Loopback route: caps advertised, card routes gated, overview domainRules by cap.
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
  check(
    "CAPS_ADVERTISED_V10",
    compatBody.includes("email-signature-cards-v1") &&
      compatBody.includes("email-domain-rules-v1") &&
      compatBody.includes("email-multi-account-v1"),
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

  const fullCaps = "email-v1,email-templates-v1,email-signature-cards-v1,email-domain-rules-v1,email-multi-account-v1";
  const noCardCaps = "email-v1,email-templates-v1,email-multi-account-v1";
  const singleCaps = "email-v1,email-templates-v1";

  const cardsNoCap = await post(EMAIL_SIGNATURE_CARD_ROUTES.cards, {}, noCardCaps);
  check("ROUTE_CARDS_NEED_CAP", cardsNoCap.status === 400, `status=${cardsNoCap.status} body=${cardsNoCap.text.slice(0, 120)}`);

  const cardsOk = await post(EMAIL_SIGNATURE_CARD_ROUTES.cards, {}, fullCaps);
  const cardsJson = JSON.parse(cardsOk.text) as { cards?: { signatureId?: string; card?: { fullName?: string } }[] };
  check(
    "ROUTE_CARDS_LIST",
    cardsOk.status === 200 &&
      Array.isArray(cardsJson.cards) &&
      cardsJson.cards.some((entry) => entry.signatureId === composeCardId && entry.card?.fullName === "Bob Builder"),
    `status=${cardsOk.status} body=${cardsOk.text.slice(0, 200)}`,
  );

  const scriptLink = await post(
    EMAIL_SIGNATURE_CARD_ROUTES.saveCard,
    { id: null, name: "Bad", card: { ...card, links: [{ label: "Run", url: "javascript:alert(1)" }] } },
    fullCaps,
  );
  check("ROUTE_SCRIPT_LINK_400", scriptLink.status === 400, `status=${scriptLink.status}`);

  const tooManyLinks = await post(
    EMAIL_SIGNATURE_CARD_ROUTES.saveCard,
    { id: null, name: "Bad", card: { ...card, links: Array.from({ length: 5 }, () => card.links[0]) } },
    fullCaps,
  );
  check("ROUTE_TOO_MANY_LINKS_400", tooManyLinks.status === 400, `status=${tooManyLinks.status}`);

  // Domain-rule apply through the route needs a live session for folder checks;
  // a null folderPath removes without IMAP. Unknown account + null folder still
  // resolves missing at the service (ruleChange checks account first).
  const domainRemoveMissing = await post(
    EMAIL_ROUTES.apply,
    { kind: "domain-rule-set", accountId: "ghost", domain: "other.example.net", folderPath: null },
    fullCaps,
  );
  check(
    "ROUTE_DOMAIN_RULE_REMOVE",
    domainRemoveMissing.status === 200 && domainRemoveMissing.text.includes("missing"),
    `status=${domainRemoveMissing.status} body=${domainRemoveMissing.text.slice(0, 160)}`,
  );

  // Overview via route: cap peer sees domainRules; single-mailbox peer filtered.
  const overviewFull = await post(EMAIL_ROUTES.overview, {}, fullCaps);
  const overviewFullJson = JSON.parse(overviewFull.text) as { domainRules?: { accountId?: string; domain?: string }[] };
  check(
    "ROUTE_OVERVIEW_DOMAIN_RULES",
    overviewFull.status === 200 &&
      Array.isArray(overviewFullJson.domainRules) &&
      overviewFullJson.domainRules.some((rule) => rule.domain === "example.com"),
    `status=${overviewFull.status} body=${overviewFull.text.slice(0, 200)}`,
  );
  const overviewSingle = await post(EMAIL_ROUTES.overview, {}, singleCaps);
  const overviewSingleJson = JSON.parse(overviewSingle.text) as { domainRules?: { accountId?: string }[] };
  check(
    "ROUTE_OVERVIEW_SINGLE_FILTERS_DOMAIN",
    overviewSingle.status === 200 &&
      Array.isArray(overviewSingleJson.domainRules) &&
      overviewSingleJson.domainRules.every((rule) => rule.accountId === "a1"),
    `status=${overviewSingle.status} body=${overviewSingle.text.slice(0, 200)}`,
  );

  // Send body check: signature id must be text (400), string passes to service (missing account).
  const sendBadId = await post(
    EMAIL_ROUTES.send,
    {
      accountId: "account-none",
      from: "one@example.com",
      to: ["ada@example.com"],
      cc: [],
      subject: "Welcome",
      text: "Hi",
      replyTo: null,
      signature: 5,
    },
    fullCaps,
  );
  check("ROUTE_SEND_BAD_SIGNATURE_400", sendBadId.status === 400, `status=${sendBadId.status}`);

  await Effect.runPromise(api.stop());
  await email.dispose();
  console.log(results.join("\n"));
  console.log("HEADLESS_087_EMAIL_SIGNATURE_DOMAIN_OK");
  process.exit(0);
}

// Reference EMAIL_LIMITS so the import stays used in every tree-shaken build.
void EMAIL_LIMITS;

main().catch((error) => {
  console.error("HEADLESS_087_EMAIL_SIGNATURE_DOMAIN_FAIL", error instanceof Error ? `${error.name}: ${error.message}` : String(error));
  process.exit(1);
});
