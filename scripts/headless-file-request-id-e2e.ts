import {
  decodeTeamProtocolV2FileControlFrame,
  encodeTeamProtocolV2Frame,
  FILE_REQUEST_ID_CAPABILITY,
} from "../packages/contracts/src/team-protocol/webrtc-framing";
import { TEAM_CURRENT_CAPABILITIES } from "../packages/contracts/src/team-protocol/current";
import { readFileSync } from "node:fs";

const fixture = JSON.parse(
  readFileSync(new URL("../packages/contracts/src/team-protocol/fixtures/v2/file-open-request-id.json", import.meta.url), "utf8"),
) as Record<string, unknown>;

const registered = TEAM_CURRENT_CAPABILITIES.includes(FILE_REQUEST_ID_CAPABILITY);
console.log(`CAP_REGISTERED ${registered} value=${FILE_REQUEST_ID_CAPABILITY}`);

const withFlag = decodeTeamProtocolV2FileControlFrame(fixture, true);
const keepsRequestId = withFlag.type === "file-open" && withFlag.requestId === "request-1";
console.log(`DECODE_WITH_FLAG ${keepsRequestId} requestId=${withFlag.type === "file-open" ? withFlag.requestId : "?"}`);

const withoutFlag = decodeTeamProtocolV2FileControlFrame(fixture, false);
const dropsRequestId = withoutFlag.type === "file-open" && !("requestId" in withoutFlag);
console.log(`DECODE_WITHOUT_FLAG_DROPS ${dropsRequestId}`);

const encodedWithFlag = encodeTeamProtocolV2Frame(
  {
    version: 2,
    type: "file-open",
    transferId: "transfer-1",
    name: "notes.txt",
    size: 5,
    mimeType: "text/plain",
    sha256: "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824",
    requestId: "request-1",
  },
  true,
);
const roundTrips = decodeTeamProtocolV2FileControlFrame(encodedWithFlag, true);
const roundTripOk = roundTrips.type === "file-open" && roundTrips.requestId === "request-1";
console.log(`ENCODE_ROUNDTRIP ${roundTripOk}`);

const encodedWithoutFlag = encodeTeamProtocolV2Frame(
  {
    version: 2,
    type: "file-open",
    transferId: "transfer-1",
    name: "notes.txt",
    size: 5,
    mimeType: "text/plain",
    sha256: "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824",
    requestId: "request-1",
  },
  false,
);
const stripped = decodeTeamProtocolV2FileControlFrame(encodedWithoutFlag, true);
const strippedOk = stripped.type === "file-open" && !("requestId" in stripped);
console.log(`ENCODE_WITHOUT_FLAG_STRIPS ${strippedOk}`);

let invalidRejected = false;
try {
  decodeTeamProtocolV2FileControlFrame({ ...fixture, requestId: "bad id with spaces" }, true);
} catch {
  invalidRejected = true;
}
console.log(`INVALID_REQUEST_ID_REJECTED ${invalidRejected}`);

const ok =
  registered &&
  keepsRequestId &&
  dropsRequestId &&
  roundTripOk &&
  strippedOk &&
  invalidRejected;
console.log(ok ? "HEADLESS_FILE_REQUEST_ID_OK" : "HEADLESS_FILE_REQUEST_ID_FAIL");
process.exit(ok ? 0 : 1);
