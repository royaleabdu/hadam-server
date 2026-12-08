// Headless MCP services: rakit McpServerOwnersStore + McpAccessStore (McpAccessControl)
// + McpHostSignIns dari AgentService/browser headless, meniru wiring desktop
// (application-services.ts). Tanpa ini kapabilitas mcp-servers-v1 (list/save/test
// MCP server dari APK) dan mcp-sign-ins-v1 mati di headless meskipun daftarnya
// terlihat: ratusan plugin katalog tidak bisa dipasang dari APK. Sign-in relay
// (SignInRelayHost) butuh ProviderHostSignIns/ProviderAccountsHost dan tetap
// pekerjaan slice terpisah — tidak dipasang di sini.
import { join } from "node:path";
import { Effect } from "effect";
import type { AgentService } from "../backend/agent-service";
import type { BrowserHost } from "../backend/browser-host";
import {
  MCP_ACCESS_FILE,
  McpAccessStore,
  mcpAgentsOnlyAdded,
  sameMcpAgents,
  type McpAccessControl,
} from "../main/mcp-access-store";
import { MCP_SERVER_OWNERS_FILE, McpServerOwnersStore } from "../main/mcp-server-owners-store";
import { McpHostSignIns } from "../main/mcp-host-sign-ins";

export interface HeadlessMcpServices {
  mcpServers: AgentService;
  mcpServerOwners: McpServerOwnersStore;
  mcpAccess: McpAccessControl;
  mcpSignIns: McpHostSignIns;
  allowsAgent: (mcpServerId: string, agentId: string | null) => boolean;
  close: () => Promise<void>;
}

export async function buildHeadlessMcpServices(input: {
  services: AgentService;
  browser: BrowserHost;
  dataDir: string;
}): Promise<HeadlessMcpServices> {
  const { services, browser, dataDir } = input;
  const mcpServerOwners = new McpServerOwnersStore(join(dataDir, MCP_SERVER_OWNERS_FILE));
  const mcpAccessStore = new McpAccessStore(join(dataDir, MCP_ACCESS_FILE));
  await Effect.runPromise(mcpServerOwners.load());
  await Effect.runPromise(mcpAccessStore.load());

  const mcpAccess: McpAccessControl = {
    revision: () => mcpAccessStore.revision(),
    get: (mcpServerId) => mcpAccessStore.get(mcpServerId),
    set: (change, existing) =>
      Effect.suspend(() => {
        const before = mcpAccessStore.get(change.mcpServerId).agents;
        return mcpAccessStore.set(change, existing).pipe(
          Effect.andThen(
            sameMcpAgents(before, change.access.agents)
              ? Effect.void
              : services.refreshAllAgentRuntimes(
                  mcpAgentsOnlyAdded(before, change.access.agents) ? "after-background-work" : "now",
                ),
          ),
        );
      }),
    remove: (mcpServerId) => mcpAccessStore.remove(mcpServerId),
    limitNewServer: (mcpServerId, agents) => mcpAccessStore.limitNewServer(mcpServerId, agents),
    memberServersLimited: () => mcpAccessStore.memberServersLimited(),
    limitMemberServers: (limits) => mcpAccessStore.limitMemberServers(limits),
  };

  const mcpSignIns = new McpHostSignIns({ service: services, browser });

  return {
    mcpServers: services,
    mcpServerOwners,
    mcpAccess,
    mcpSignIns,
    allowsAgent: (mcpServerId, agentId) => mcpAccessStore.allowsAgent(mcpServerId, agentId),
    close: () => Effect.runPromise(mcpSignIns.close()).catch(() => undefined),
  };
}
