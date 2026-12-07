// Headless admin services (S1 Skills + S2 Marketplace): rakit SkillMarketplaceService,
// AgentMarketplaceService, AgentTemplateService dari centralAuth + AgentService yang sudah
// ada di headless. Memasok opsi ini ke TeamApiServer mengaktifkan kapabilitas skills &
// marketplace (menghilangkan "server too old"). Dipakai server-main dan e2e loopback.
import { join } from "node:path";
import { Effect } from "effect";
import type { CentralAuthManager } from "../main/central-auth-manager";
import { SkillMarketplaceService } from "../main/skill-marketplace-service";
import { LocalSkillLibrary } from "../main/local-skill-library";
import { githubSkillSource } from "../main/github-skill-source";
import { AgentMarketplaceService } from "../main/agent-marketplace-service";
import { AgentTemplateService } from "../main/agent-template-service";
import { LibraryFoldersService } from "../main/library-folders-service";
import { LibraryFoldersStore } from "../backend/library-folders-store";
import type { AgentService } from "../backend/agent-service";

export interface HeadlessAdminServices {
  skills: SkillMarketplaceService;
  marketplaceAgents: AgentMarketplaceService;
  agentTemplates: AgentTemplateService;
  /** S3 Files: storage (usage kosong) + library folders nyata. */
  storage: unknown;
  libraryFolders: LibraryFoldersService;
  admin: {
    skills: SkillMarketplaceService;
    marketplaceAgents: AgentMarketplaceService;
    agentTemplates: AgentTemplateService;
  };
}

export async function buildHeadlessAdminServices(options: {
  centralAuth: CentralAuthManager;
  agents: AgentService;
  dataDir: string;
  githubFetch?: (url: string, init?: RequestInit) => Promise<Response>;
}): Promise<HeadlessAdminServices> {
  const { centralAuth, agents, dataDir } = options;
  const listAgents = (): ReturnType<AgentService["listAgents"]> => agents.listAgents();

  const skills = new SkillMarketplaceService(
    centralAuth,
    () => listAgents(),
    (agentId: string) =>
      Effect.ensuring(
        agents.refreshAgentRuntime(agentId),
        Effect.sync(() => {
          agents.notifySkillsChanged(agentId);
        }),
      ),
    new LocalSkillLibrary(join(dataDir, "local-skills"), () => listAgents()),
    options.githubFetch ? githubSkillSource(options.githubFetch) : undefined,
  );

  const marketplaceAgents = new AgentMarketplaceService(centralAuth, agents as never, skills as never);

  const agentTemplates = new AgentTemplateService(
    centralAuth,
    agents as never,
    {
      listTemplateSkills: (agentId: string) => skills.listTemplateSkills(agentId),
      installVersion: (input: never) => skills.installVersion(input),
      library: () => skills.requireLocalLibrary(),
      installLocal: (input: never) => skills.installLocal(input),
    } as never,
    centralAuth as never,
  );

  // S3 Files: storage minimal (usage kosong) + library folders nyata (file di /data).
  const storage = {
    usage: () => Effect.succeed({ totalBytes: 0, fileCount: 0, files: [], mailboxBytes: 0, libraryBytes: 0 }),
    deleteFile: () => Effect.succeed(undefined),
    clear: () => Effect.succeed(undefined),
    disk: () => Effect.succeed({ totalBytes: 0, freeBytes: 0, usedBytes: 0 }),
    diskUse: () => Effect.succeed({ totalBytes: 0, freeBytes: 0, usedBytes: 0 }),
    hostFiles: () => new Set<string>(),
    invalidate: () => undefined,
  };
  const libraryStore = new LibraryFoldersStore(join(dataDir, "library-folders.json"));
  await Effect.runPromise(libraryStore.initialize());
  const libraryFolders = new LibraryFoldersService({
    store: libraryStore as never,
    storage: storage as never,
    agents: () => listAgents().map((agent) => ({ id: agent.id })),
  });

  return {
    skills,
    marketplaceAgents,
    agentTemplates,
    storage,
    libraryFolders,
    admin: { skills, marketplaceAgents, agentTemplates },
  };
}