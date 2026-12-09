// Regression e2e for cherry-pick 0.87 Fase 3 slice 1:
// webhook-domain (custom domain + probe) + headless events wiring.
import { readFileSync } from "node:fs";

const results: string[] = [];
const check = (name: string, ok: boolean, detail = "") => {
  results.push(`${name} ${ok ? "ok=true" : "ok=false"}${detail ? ` ${detail}` : ""}`);
  if (!ok) throw new Error(`${name} FAILED ${detail}`);
};

const { WEBHOOK_DOMAIN_CAPABILITY, WEBHOOK_DOMAIN_ROUTES, WEBHOOK_DOMAIN_CODECS, WEBHOOK_DOMAIN_MAX_LENGTH } =
  await import("@openbot/contracts/team-protocol/webhook-domain-v1");
check("CAP", WEBHOOK_DOMAIN_CAPABILITY === "webhook-domain-v1" && WEBHOOK_DOMAIN_MAX_LENGTH === 253);
check("ROUTES", WEBHOOK_DOMAIN_ROUTES.settings === "/v1/admin/events/webhook-domain" && WEBHOOK_DOMAIN_CODECS.has("/v1/admin/events/webhook-domain") && WEBHOOK_DOMAIN_CODECS.has("/v1/admin/events/webhook-domain/update"));

const { TEAM_CURRENT_CAPABILITIES } = await import("@openbot/contracts/team-protocol/current");
check("IN_CURRENT", TEAM_CURRENT_CAPABILITIES.includes(WEBHOOK_DOMAIN_CAPABILITY));

const { normalizeWebhookDomain, webhookDomainUrl } = await import("../src/main/webhook-domain.ts");
check("NORMALIZE_OK", normalizeWebhookDomain("hooks.example.com") === "hooks.example.com" && normalizeWebhookDomain("https://Hooks.Example.COM/") === "hooks.example.com");
check("NORMALIZE_BAD", normalizeWebhookDomain("example") === null && normalizeWebhookDomain("hooks.example.localhost:8080/path") === null && normalizeWebhookDomain("foo bar.com") === null);
check("URL", webhookDomainUrl("hooks.example.com", "route-1") === "https://hooks.example.com/v1/webhooks/route-1" || webhookDomainUrl("hooks.example.com", "route-1").includes("/route-1"));

const { sourceText } = await import("@openbot/i18n/source");
check("TEXT_INVALID", sourceText("error.backend.webhookDomainInvalid") === "Enter a domain name, for example hooks.example.com.");
check("TEXT_UNREACHABLE", sourceText("error.backend.webhookDomainUnreachable", { domain: "hooks.example.com" }).includes("hooks.example.com"));
check("TEXT_NOT_FORWARDED", sourceText("error.backend.webhookDomainNotForwarded", { domain: "hooks.example.com" }).includes("hooks.example.com") && sourceText("error.backend.webhookDomainNotForwarded", { domain: "hooks.example.com" }).includes("hooks.openbot.run"));

const service = readFileSync("src/main/host-events-service.ts", "utf8");
check("SERVICE_DOMAIN", service.includes("getWebhookDomain()") && service.includes("setWebhookDomain") && service.includes("domain?: HostWebhookDomain") && service.includes("#applyWebhookDomain"));
check("SERVICE_CHECK_BEFORE_SAVE", service.includes("yield* store.check(domain)") && service.indexOf("store.check(domain)") < service.indexOf("#applyWebhookDomain"));

const relay = readFileSync("src/main/webhook-relay.ts", "utf8");
check("RELAY_DOMAIN_URL", relay.includes("webhookDomainUrl(domain, routeId)") && relay.includes("domain?: () => string | null"));

const route = readFileSync("src/main/team-api/route-events.ts", "utf8");
check("ROUTE_DOMAIN", route.includes("WEBHOOK_DOMAIN_ROUTES.settings") && route.includes("parseWebhookDomainSettings") && route.includes("DOMAIN_ROUTE_PATHS"));

const gate = readFileSync("src/main/team-api-server.ts", "utf8");
check("GATE_DOMAIN", gate.includes("WEBHOOK_DOMAIN_CAPABILITY) return this.#options.events !== undefined"));

const serverMain = readFileSync("src/headless/server-main.ts", "utf8");
check("HEADLESS_EVENTS_WIRED", serverMain.includes("events: eventsServices.events as never") && serverMain.includes("buildHeadlessEventsServices") && serverMain.includes("stack.events.stop()"));
check("HEADLESS_AGENT_KEYS", serverMain.includes("agentApiKeys,") && serverMain.includes("AgentApiKeys"));

const { buildHeadlessEventsServices } = await import("../src/headless/headless-events-services.ts");
check("BUILDER_EXISTS", typeof buildHeadlessEventsServices === "function");

console.log(results.join("\n"));
console.log("HEADLESS_087_WEBHOOK_DOMAIN_OK");
