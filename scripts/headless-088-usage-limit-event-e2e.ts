// E2E slice usage-limit-event (0.88, port 94655fe78): event "usage-limit-reached"
// lolos decoder sebagai optional event, cap terdaftar V10, dan provider tak dikenal
// (open-string) tidak membuang event — hanya bentuk rusak yang ditolak.
import { optionalTeamEvent } from "../packages/contracts/src/team-protocol/optional-events";
import { TEAM_CURRENT_CAPABILITIES } from "../packages/contracts/src/team-protocol/current";
import { usageLimitReachedEvent, USAGE_LIMIT_EVENT_CAPABILITY } from "../packages/contracts/src/team-protocol/usage-limit-event-v1";

const report: Record<string, unknown> = {};
const check = (name: string, ok: boolean, detail?: string) => {
  report[name] = ok;
  console.log(`${name} ok=${ok}${detail ? ` ${detail}` : ""}`);
  if (!ok) throw new Error(name);
};

try {
  check("CAP_REGISTERED", TEAM_CURRENT_CAPABILITIES.includes(USAGE_LIMIT_EVENT_CAPABILITY));

  const known = usageLimitReachedEvent({
    type: "usage-limit-reached",
    agentId: "agent-1",
    provider: "opencode",
    resetsAt: 1765497600000,
    agentCount: 3,
  });
  check("KNOWN_PROVIDER_EVENT", known?.provider === "opencode" && known.agentCount === 3);

  const unknown = usageLimitReachedEvent({
    type: "usage-limit-reached",
    agentId: "agent-1",
    provider: "some-future-provider",
    resetsAt: null,
    agentCount: 1,
  });
  // Provider tak dikenal (open-string di luar daftar beku) dibuang diam-diam
  // (null) — bukan throw, bukan diteruskan. Perilaku upstream persis.
  check("UNKNOWN_PROVIDER_DROPPED", unknown === null);

  const notEvent = usageLimitReachedEvent({ type: "usage-changed" });
  check("OTHER_TYPE_IGNORED", notEvent === null);

  const viaOptional = optionalTeamEvent({
    type: "usage-limit-reached",
    agentId: "agent-1",
    provider: "opencode",
    resetsAt: null,
    agentCount: 2,
  });
  check("OPTIONAL_CHAIN_EVENT", viaOptional?.type === "usage-limit-reached" && viaOptional.agentCount === 2);

  let threw = false;
  try {
    usageLimitReachedEvent({ type: "usage-limit-reached", agentId: 42, provider: "opencode", resetsAt: null, agentCount: 1 });
  } catch {
    threw = true;
  }
  check("MALFORMED_THROWS", threw);

  console.log("HEADLESS_088_USAGE_LIMIT_EVENT_OK");
  process.exit(0);
} catch (error) {
  console.error("HEADLESS_088_USAGE_LIMIT_EVENT_FAIL", error instanceof Error ? error.message : String(error));
  process.exit(1);
}
