import type { HostStatus } from "@openbot/contracts/ipc";
import { Effect } from "effect";

export interface ConfigureHostInput {
  serverName: string;
}

export interface UpdateHostIdentityInput {
  serverName?: string;
}

export interface HeadlessHost {
  getStatus(): HostStatus;
  configure(input: ConfigureHostInput): Effect.Effect<HostStatus, Error>;
  updateIdentity(input: UpdateHostIdentityInput): Effect.Effect<HostStatus, Error>;
  start(automatic?: boolean): Effect.Effect<HostStatus, Error>;
  getMobileConnectHost(): { hostId: string; fingerprint: string } | null;
}

function initialStatus(): HostStatus {
  return {
    phase: "unconfigured",
    configured: false,
    enabledOnLaunch: false,
    serverId: null,
    serverName: null,
    apiUrl: null,
    logoUrl: null,
    appearance: null,
    apiOnline: false,
    remoteDesktopReady: false,
    remoteDesktopScreenRecordingDenied: false,
    remoteDesktopNeedsX11Session: false,
    remoteDesktopUnattended: false,
    remoteDesktopActiveSessions: 0,
    remoteDesktopMaxSessions: 0,
    message: null,
  };
}

export function createHostStub(): HeadlessHost {
  let status = initialStatus();
  const ok = (next: HostStatus): Effect.Effect<HostStatus, Error> => Effect.succeed(next);
  return {
    getStatus: () => status,
    configure: (input) => {
      status = { ...status, configured: true, phase: "idle", serverName: input.serverName };
      return ok(status);
    },
    updateIdentity: (input) => {
      if (input.serverName !== undefined) status = { ...status, serverName: input.serverName };
      return ok(status);
    },
    start: () => ok(status),
    getMobileConnectHost: () => null,
  };
}