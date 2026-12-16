// Headless admin services (S1 Skills + S2 Marketplace): rakit SkillMarketplaceService,
// AgentMarketplaceService, AgentTemplateService dari centralAuth + AgentService yang sudah
// ada di headless. Memasok opsi ini ke TeamApiServer mengaktifkan kapabilitas skills &
// marketplace (menghilangkan "server too old"). Dipakai server-main dan e2e loopback.
import { join } from "node:path";
import { Effect } from "effect";
import type { OpenBotDatabase } from "../backend/openbot-database";
import type { MailboxStore } from "../backend/mailbox-store";
import { SidebarLayoutStore } from "../backend/sidebar-layout-store";
import { StorageUsageScanner, StorageUsageService, type StorageUsageSources } from "../backend/storage-usage";
import { WorkflowRunStore } from "../backend/workflows/workflow-run-store";
import { WorkflowStore } from "../backend/workflows/workflow-store";
import { workflowFileOwners } from "../backend/workflows/workflow-file-owners";
import { WORKFLOW_FOLDERS_FILE, WorkflowFoldersStore } from "../backend/workflow-folders-store";
import type { CentralAuthManager } from "../main/central-auth-manager";
import { SkillMarketplaceService } from "../main/skill-marketplace-service";
import { LocalSkillLibrary } from "../main/local-skill-library";
import { githubSkillSource } from "../main/github-skill-source";
import { AgentMarketplaceService } from "../main/agent-marketplace-service";
import { AgentTemplateService } from "../main/agent-template-service";
import { LibraryFoldersService } from "../main/library-folders-service";
import { createAgentFolders } from "../main/agent-folders";
import { createChannelFolders } from "../main/channel-folders";
import { localSkillTools } from "../main/local-skill-tools";
import type { LocalSkillTools } from "../backend/agent/skill-tools";
import { LibraryFoldersStore } from "../backend/library-folders-store";
import {
  type HostAgentLimitSetting,
  HostAgentLimitPreferenceStore,
  hostAgentLimitSetting,
} from "../main/host-agent-limit-preference-store";
import {
  claudeCompactWindowControl,
  createClaudeCompactWindowPreferenceStore,
} from "../main/claude-compact-window-preference-store";
import {
  contextCompactionSizesControl,
  createContextCompactionSizesPreferenceStore,
  openBotContextCompactionSize,
  type ContextCompactionSizesControl,
  type ContextCompactionSizesPreferenceStore,
} from "../main/context-compaction-sizes-preference-store";
import type { AgentService } from "../backend/agent-service";
import { SidebarPinStore } from "../main/sidebar-pin-store";
import type { HeadlessProviderAdmin } from "./headless-provider-admin";
import type { HeadlessAppsServices } from "./headless-apps-services";
import { SERVER_TIMEZONE_PREFERENCE_FILE, ServerTimezonePreferenceStore } from "../main/server-timezone-preference-store";
import { localTimezone } from "../backend/agent/routine-tools";
import { createAgentHostSettings } from "../main/agent-host-settings";
import { BusyMessageModePreferenceStore } from "../main/busy-message-mode-preference-store";
import { createAgentDefaultsPreferenceStore } from "../main/agent-defaults-preference-store";
import {
  type BackgroundCompactionControl,
  backgroundCompactionControl,
  createBackgroundCompactionPreferenceStore,
} from "../main/background-compaction-preference-store";
import type { McpAccessControl } from "../main/mcp-access-store";

export interface HeadlessAdminServices {
  skills: SkillMarketplaceService;
  /** Tool agent create_skill/list_local_skills/... yang diikat ke library yang sama. */
  localSkillTools: LocalSkillTools;
  marketplaceAgents: AgentMarketplaceService;
  agentTemplates: AgentTemplateService;
  /** S3 Files: storage nyata (usage/diskUse/delete/clear) bila sources tersedia, else stub valid. */
  storage: unknown;
  libraryFolders: LibraryFoldersService;
  /** Folder agent + channel (route admin folders) — aktifkan agent-folders-v1/channel-folders-v1. */
  folders: ReturnType<typeof createAgentFolders>;
  channelFolders: ReturnType<typeof createChannelFolders>;
  /** Layout sidebar nyata (folder sidebar APK) — ganti stub unavailable 503 di TeamApiServer. */
  sidebarLayout: SidebarLayoutStore;
  /** Pins sidebar nyata (pinned chats + folder pins C11b) — tanpa ini kapabilitas sidebar-pins-v1/sidebar-folder-pins-v1 mati di headless. */
  sidebarPins: SidebarPinStore;
  /** C6: batasi jumlah agent (1–500, default 100). */
  agentLimit: HostAgentLimitSetting;
  /** C9: ukuran compaction per provider + resolver untuk AgentService. */
  contextCompactionSizes: ContextCompactionSizesControl;
  contextCompactionSize: (provider: string) => number | null;
  /** Slice C: Apps (connectors + plugin catalog) — diteruskan ke opsi TeamApiServer. */
  connectors?: import("../main/team-api/dependencies").TeamApiConnectors;
  pluginCatalogLoaded?: () => boolean;
  admin: {
    skills: SkillMarketplaceService;
    marketplaceAgents: AgentMarketplaceService;
    agentTemplates: AgentTemplateService;
    folders: ReturnType<typeof createAgentFolders>;
    channelFolders: ReturnType<typeof createChannelFolders>;
    agentLimit: HostAgentLimitSetting;
    contextCompactionSizes: ContextCompactionSizesControl;
    timezone: ServerTimezonePreferenceStore;
    /**
     * 0.87 Fase 3 slice 3: AgentHostSettings headless (gate agent-host-settings-v1 +
     * agent-memory-source-v1). Dibangun setelah MCP services karena butuh McpAccessControl.
     */
    agentHost?: ReturnType<typeof createAgentHostSettings>;
    /**
     * 0.90 background compaction: switch server (gate background-compaction-v1).
     * Tanpa ini kapabilitas mati di headless dan APK/desktop joined tidak bisa
     * menyalakannya. Callback changed memanggil AgentService.backgroundCompactionChanged.
     */
    backgroundCompaction?: BackgroundCompactionControl;
  };
}

export async function buildHeadlessAdminServices(options: {
  centralAuth: CentralAuthManager;
  agents: AgentService;
  dataDir: string;
  githubFetch?: (url: string, init?: RequestInit) => Promise<Response>;
  /**
   * Sumber storage nyata (M-05): database + mailbox + daftar agent dari AgentService.
   * Bila diberikan, `storage` memakai StorageUsageService upstream (usage/disk/delete/
   * clear nyata — tidak lagi selalu 0 B). Bila tidak, stub bentuk-valid lama dipakai
   * (e2e lama tetap jalan).
   */
  storageSources?: {
    database: OpenBotDatabase;
    mailbox: MailboxStore;
    channels: AgentService["channels"];
  };
  /**
   * Slice B: opsi admin.providers (service/credentials/runtimes/customProviders)
   * dari buildHeadlessProviderAdmin. Tanpa ini kapabilitas providers-* mati di
   * headless dan APK tidak bisa membuka halaman provider. Opsional agar e2e lama
   * tanpa provider tetap jalan.
   */
  providers?: HeadlessProviderAdmin["providers"];
  /**
   * Slice C: Apps (connectors + plugin catalog) dari buildHeadlessAppsServices.
   * Tanpa ini kapabilitas connectors-v1 / plugin-catalog-v1 mati dan APK menampilkan
   * "runs an older OpenBot version that cannot connect apps". Opsional agar e2e lama
   * tanpa Apps tetap jalan.
   */
  apps?: HeadlessAppsServices;
  /**
   * 0.87 Fase 3 slice 3: McpAccessControl dari buildHeadlessMcpServices.
   * Tanpa ini agent-host-settings-v1/agent-memory-source-v1 mati di headless.
   * Opsional agar e2e lama tetap jalan; server-main memasangnya setelah MCP services.
   */
  mcpAccess?: Pick<McpAccessControl, "get" | "set" | "revision">;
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

  // S3 Files: storage nyata bila sources tersedia; fallback stub bentuk-valid.
  // Bentuk StorageUsage harus valid agar decodeStorageUsage di client tak throw
  // ("could not load files") — pelajaran F-012. Service upstream menghitung
  // workspace/attachments/generated/chats/downloads/caches/logs dari disk nyata,
  // sehingga UI tak lagi menampilkan 0 B padahal sudah ada pekerjaan (M-05).
  const storage = options.storageSources
    ? await buildRealStorage(options.storageSources, listAgents, dataDir)
    : {
        usage: (input: { scope: string; agentId?: string; conversationId?: string; channelId?: string }) =>
          Effect.succeed({
            scope: input.scope,
            agentId: input.agentId ?? null,
            conversationId: input.conversationId ?? null,
            ...(input.channelId ? { channelId: input.channelId } : {}),
            scannedAt: new Date().toISOString(),
            freeBytes: null,
            breakdown: [],
            agents: [],
            conversations: [],
            files: [],
            truncated: false,
          }),
        deleteFile: () => Effect.succeed(undefined),
        clear: () => Effect.succeed(undefined),
        disk: () => Effect.succeed({ totalBytes: 0, freeBytes: 0 }),
        diskUse: () => Effect.succeed({ totalBytes: 0, freeBytes: 0, userBytes: 0 }),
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

  // C6: host agent limit (1–500) — aktifkan kapabilitas agent-limit-v1.
  const hostAgentLimitPreference = new HostAgentLimitPreferenceStore(
    join(dataDir, "openbot-host-agent-limit-v1.json"),
  );
  await Effect.runPromise(hostAgentLimitPreference.load());
  const agentLimit = hostAgentLimitSetting(hostAgentLimitPreference, () => listAgents().length);

  // C9: ukuran compaction per provider (default 0.86: 200K). Claude memakai store
  // compact-window yang sudah ada; provider lain memakai store sizes baru dan
  // resolver-nya diteruskan ke AgentService (compactionSize) dari server-main.
  const claudeCompactWindowStore = createClaudeCompactWindowPreferenceStore(
    join(dataDir, "openbot-claude-compact-window-v1.json"),
  );
  await Effect.runPromise(claudeCompactWindowStore.load());
  const claudeCompactWindow = claudeCompactWindowControl(claudeCompactWindowStore, () => undefined);
  const contextCompactionSizesStore: ContextCompactionSizesPreferenceStore =
    createContextCompactionSizesPreferenceStore(join(dataDir, "openbot-context-compaction-sizes-v1.json"));
  await Effect.runPromise(contextCompactionSizesStore.load());
  const contextCompactionSizes = contextCompactionSizesControl(
    contextCompactionSizesStore,
    claudeCompactWindow,
    () => undefined,
  );

  // 0.90 background compaction: store + control headless; changed diteruskan ke
  // AgentService (drop semua preparation saat dimatikan) seperti desktop.
  const backgroundCompactionStore = createBackgroundCompactionPreferenceStore(
    join(dataDir, "openbot-background-compaction-v1.json"),
  );
  await Effect.runPromise(backgroundCompactionStore.load());
  const backgroundCompaction = backgroundCompactionControl(backgroundCompactionStore, (enabled) =>
    agents.backgroundCompactionChanged(enabled),
  );

  // Folder: tanpa ini kapabilitas agent-folders-v1/channel-folders-v1 mati dan APK
  // tidak bisa membuat folder agent (desktop memasangnya di application-services).
  const folders = createAgentFolders({ service: agents, userDataPath: dataDir });
  const channelFolders = createChannelFolders({ service: agents, userDataPath: dataDir, browse: folders.browse });

  // Layout sidebar nyata: tanpa ini TeamApiServer memakai stub unavailable (mutate 503),
  // sehingga membuat folder sidebar di APK selalu gagal.
  const sidebarLayout = new SidebarLayoutStore(join(dataDir, "openbot-sidebar-layout-v1.json"));
  await Effect.runPromise(sidebarLayout.initialize());
  await Effect.runPromise(sidebarLayout.reconcileAgents(agents.sidebarChatIds()));

  // Pins sidebar nyata: tanpa ini kapabilitas sidebar-pins-v1 (+ folder pins C11b)
  // tidak diiklankan dan route pins membalas 400 sidebarPinsUnsupported — e2e lama
  // mengonstruksi store sendiri sehingga hijau semu. Nama file mengikuti desktop.
  const sidebarPins = new SidebarPinStore(join(dataDir, "openbot-sidebar-pins-v1.json"));
  await Effect.runPromise(sidebarPins.load());

  const timezone = new ServerTimezonePreferenceStore(
    join(dataDir, SERVER_TIMEZONE_PREFERENCE_FILE),
    () => localTimezone(),
  );
  await Effect.runPromise(timezone.load());

  // 0.87 Fase 3 slice 3: AgentHostSettings nyata headless (gerbang agent-host-settings-v1,
  // agent-builtin-memory-v1, agent-memory-source-v1, agent-task-limit-v1, fast-mode,
  // speed, backup-models). Store mengikuti nama file desktop. Hanya bila mcpAccess
  // diberikan (server-main membangunnya setelah MCP services; e2e lama tetap jalan).
  const agentHost = options.mcpAccess
    ? await (async () => {
        const busyMessageMode = new BusyMessageModePreferenceStore(join(dataDir, "openbot-busy-message-mode-v1.json"));
        await Effect.runPromise(busyMessageMode.load());
        const agentDefaults = createAgentDefaultsPreferenceStore(join(dataDir, "openbot-agent-defaults-v1.json"));
        await Effect.runPromise(agentDefaults.load());
        return createAgentHostSettings({
          agents,
          busyMessageMode,
          agentDefaults,
          mcpAccess: options.mcpAccess!,
        });
      })()
    : undefined;

  return {
    skills,
    localSkillTools: localSkillTools(skills),
    marketplaceAgents,
    agentTemplates,
    storage,
    libraryFolders,
    folders,
    channelFolders,
    sidebarLayout,
    sidebarPins,
    agentLimit,
    contextCompactionSizes,
    contextCompactionSize: (provider: string) => openBotContextCompactionSize(contextCompactionSizesStore, provider),
    ...(options.apps
      ? { connectors: options.apps.connectors, pluginCatalogLoaded: options.apps.pluginCatalogLoaded }
      : {}),
    admin: {
      skills,
      marketplaceAgents,
      agentTemplates,
      folders,
      channelFolders,
      agentLimit,
      contextCompactionSizes,
      timezone,
      backgroundCompaction,
      ...(agentHost ? { agentHost } : {}),
      ...(options.providers ? { providers: options.providers } : {}),
    },
  };
}

/**
 * Storage nyata untuk headless (M-05): rakit StorageUsageService upstream dari
 * database + mailbox headless yang sudah ada. Roots mengikuti konvensi upstream
 * (database path, downloads di store downloadsRoot, caches/logs di dataDir).
 * `agents` dibaca saat scan (getter), jadi daftar selalu terkini.
 * `channelFiles` memakai AgentService.channels bila tersedia.
 * `libraryFiles` kosong untuk headless (penempatan library mulai dari scan host).
 */
async function buildRealStorage(
  sources: { database: OpenBotDatabase; mailbox: MailboxStore; channels: AgentService["channels"] },
  listAgents: () => ReturnType<AgentService["listAgents"]>,
  dataDir: string,
): Promise<StorageUsageService> {
  const { database, mailbox, channels } = sources;
  const workflowFolders = new WorkflowFoldersStore(join(dataDir, WORKFLOW_FOLDERS_FILE));
  await Effect.runPromise(workflowFolders.initialize());
  const workflowStore = new WorkflowStore({ database });
  const workflowRuns = new WorkflowRunStore({ database });
  const usageSources: StorageUsageSources = {
    roots: {
      database: database.path,
      downloads: join(dataDir, "OpenBot", "Downloads"),
      caches: ["remote-attachments", "remote-shared-files", "remote-workspace-files"].map((name) => join(dataDir, name)),
      logs: [
        join(dataDir, "logs", "remote"),
        join(dataDir, "logs", "update"),
        join(dataDir, "logs", "providers"),
        join(dataDir, "logs", "agents"),
        join(dataDir, "logs", "main"),
      ],
      runtimes: join(dataDir, "provider-runtimes"),
      data: dataDir,
    },
    database: () => database.connection,
    mailbox: {
      listStoredFiles: () => mailbox.listStoredFiles(),
      deleteStoredFile: mailbox.deleteStoredFile.bind(mailbox),
    },
    agents: () => listAgents(),
    channelFiles: (channelId: string) =>
      channels.store.exists(channelId)
        ? channels.store.messages(channelId).flatMap((entry) =>
            (entry.message.attachments ?? []).map((attachment) => ({
              attachmentId: attachment.id,
              messageId: entry.id,
            })),
          )
        : null,
    workflowFiles: () =>
      workflowFileOwners({
        outputs: () => workflowRuns.mediaOutputs(),
        workflows: () => workflowStore.list(),
        folders: (workflowIds) => workflowFolders.getSnapshot({ workflowIds }),
      }),
    // libraryFiles sengaja tidak diisi: storage.usage() tetap menghitung file nyata;
    // penempatan library (libraryFilesFirst) hanya memprioritaskan urutan file.
  };
  return new StorageUsageService(new StorageUsageScanner(usageSources), usageSources);
}