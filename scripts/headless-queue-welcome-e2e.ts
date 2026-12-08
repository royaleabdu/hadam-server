import {
  QUEUE_WELCOME_CAPABILITY,
  supportsQueueWelcome,
  withQueueEventWelcome,
  withQueueResponseWelcome,
  withQueueWelcome,
} from "../packages/contracts/src/team-protocol/queue-welcome-v1";
import { TEAM_CURRENT_CAPABILITIES } from "../packages/contracts/src/team-protocol/current";
import { encodeTeamProtocolV8CurrentHttpResponse } from "../packages/contracts/src/team-protocol/v8-adapter";
import { decodeTeamProtocolV10WebRtcHttpResponse } from "../packages/contracts/src/team-protocol/v10-webrtc-adapter";

const registered = TEAM_CURRENT_CAPABILITIES.includes(QUEUE_WELCOME_CAPABILITY);
console.log(`CAP_REGISTERED ${registered} value=${QUEUE_WELCOME_CAPABILITY}`);

const supports = supportsQueueWelcome(10, [QUEUE_WELCOME_CAPABILITY]) && !supportsQueueWelcome(9, [QUEUE_WELCOME_CAPABILITY]);
console.log(`SUPPORTS_V10_ONLY ${supports}`);

const snapshot = { deliveries: [{ id: "d1" }], queue: [] };
const projected = withQueueWelcome(snapshot, { deliveries: [{ id: "d1" }], welcome: true });
const projectedOk = (projected as { welcome?: boolean }).welcome === true;
console.log(`WITH_WELCOME ${projectedOk}`);

const noFlag = withQueueWelcome(snapshot, { deliveries: [] });
const noFlagOk = !("welcome" in (noFlag as Record<string, unknown>));
console.log(`WITHOUT_FLAG_UNCHANGED ${noFlagOk}`);

let invalidRejected = false;
try {
  withQueueWelcome(snapshot, { welcome: false });
} catch {
  invalidRejected = true;
}
console.log(`INVALID_FLAG_REJECTED ${invalidRejected}`);

const eventProjected = withQueueEventWelcome(
  { type: "queue-changed", snapshot: { deliveries: [] } },
  { type: "queue-changed", snapshot: { deliveries: [], welcome: true } },
) as { snapshot: { welcome?: boolean } };
const eventOk = eventProjected.snapshot.welcome === true;
console.log(`EVENT_WELCOME ${eventOk}`);

const response = withQueueResponseWelcome(
  "GET",
  "/v1/agents/agent-1/queue",
  200,
  { deliveries: [] },
  { deliveries: [], welcome: true },
) as { welcome?: boolean };
const responseOk = response.welcome === true;
console.log(`RESPONSE_WELCOME ${responseOk}`);

const otherRoute = withQueueResponseWelcome(
  "GET",
  "/v1/agents/agent-1/conversation",
  200,
  { deliveries: [] },
  { deliveries: [], welcome: true },
) as Record<string, unknown>;
const otherRouteOk = !("welcome" in otherRoute);
console.log(`OTHER_ROUTE_UNCHANGED ${otherRouteOk}`);

const validSnapshot = {
  botId: "agent-1",
  deliveries: [
    {
      id: "d1",
      messageId: "m1",
      recipientBotId: "agent-1",
      sender: { kind: "user" },
      text: "hello",
      attachments: [],
      replyToMessageId: null,
      status: "queued",
      position: 1,
      turnId: null,
      error: null,
      createdAt: "2026-12-08T00:00:00.000Z",
    },
  ],
  welcome: true,
};

const encoded = JSON.parse(
  encodeTeamProtocolV8CurrentHttpResponse("GET", "/v1/agents/agent-1/queue", 200, validSnapshot, {
    queueWelcome: true,
  }),
) as Record<string, unknown>;
const encodedOk = encoded.welcome === true;
console.log(`V8_ENCODE_WELCOME ${encodedOk}`);

const encodedOff = JSON.parse(
  encodeTeamProtocolV8CurrentHttpResponse("GET", "/v1/agents/agent-1/queue", 200, validSnapshot, {}),
) as Record<string, unknown>;
const encodedOffOk = !("welcome" in encodedOff);
console.log(`V8_ENCODE_WITHOUT_FLAG ${encodedOffOk}`);

const decoded10 = decodeTeamProtocolV10WebRtcHttpResponse(
  "GET",
  "/v1/agents/agent-1/queue",
  200,
  validSnapshot,
  true,
) as Record<string, unknown>;
const decoded10Ok = decoded10.welcome === true;
console.log(`V10_DECODE_WELCOME ${decoded10Ok}`);

const ok =
  registered &&
  supports &&
  projectedOk &&
  noFlagOk &&
  invalidRejected &&
  eventOk &&
  responseOk &&
  otherRouteOk &&
  encodedOk &&
  encodedOffOk &&
  decoded10Ok;
console.log(ok ? "HEADLESS_QUEUE_WELCOME_OK" : "HEADLESS_QUEUE_WELCOME_FAIL");
process.exit(ok ? 0 : 1);
