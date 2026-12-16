import { chmod, mkdir } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { randomBytes } from "node:crypto";
import { Effect, Exit, Fiber } from "effect";
import { createOpenBotLogger } from "@openbot/logging";
import { OpenBotDatabase } from "../backend/openbot-database";
import { AgentStore } from "../backend/agent-store";
import { MailboxStore } from "../backend/mailbox-store";
import { AgentService } from "../backend/agent-service";
import { TeamStore, TEAM_STORE_FILE } from "../main/team-store";
import { TeamApiServer } from "../main/team-api-server";
import { TeamWebRtcHostGateway } from "../main/team-webrtc-host-gateway";
import { RemoteWorkflowError } from "../main/remote-service-effects";
import { isFinalClientError } from "../main/central-auth-manager";
import { NodeTeamWebRtcBridge } from "./node-team-webrtc-bridge";
import { HeadlessBrowserHost } from "./headless-browser-host";
import { geminiLiveHost } from "../main/gemini-live-host";
import { buildHeadlessAdminServices } from "./headless-admin-services";
import { buildHeadlessWorkflows } from "./headless-workflow-services";
import { createHeadlessCentralAuthManager } from "./account-access";
import { createControlServer, type ControlServer } from "./control-server";
import { createHostStub } from "./host-stub";
import { createHeadlessSecretStorage, SECRET_STORAGE_KEY_FILE } from "./secret-storage";
import { createEmailService } from "../main/email/email-service";
import { isHostSignalEvent, shouldRestartPublish, startFiberRestart, waitForHostSignal, type SignalOutcome } from "./signal-watch";
import { CustomProviderStore } from "../main/custom-provider-store";
import { ProviderCredentialStore } from "../main/provider-credential-store";
import { VaultStore } from "../main/vault-store";
import { VaultService } from "../main/vault-service";
import { BrowserViewGateway } from "../main/browser-view-gateway";
import { ProviderRuntimeManager } from "../main/provider-runtime-manager";
import { ProviderUseSettingsStore } from "../main/provider-use-settings-store";
import { HermesInstaller } from "../main/hermes-installer";
import { isManagedToolRuntime } from "@openbot/contracts/agent-providers";
import { buildHeadlessProviderAdmin, headlessProviderServiceOptions } from "./headless-provider-admin";
import { buildHeadlessAppsServices } from "./headless-apps-services";
import { buildHeadlessEventsServices } from "./headless-events-services";
import { AgentApiKeys } from "../backend/agent-api-keys";
import { buildHeadlessMcpServices } from "./headless-mcp-services";
import { googleSignIn } from "../main/google-token-broker";
import { buildHeadlessSignInRelay, buildHeadlessMcpOAuth } from "./headless-sign-in-relay";
import { mcpSignInSharedWithOthers } from "../main/team-api/mcp-member-access";
import { toProviderRuntimeFailure } from "../main/provider-runtime-effects";
import type { LocalSkillTools } from "../backend/agent/skill-tools";
import type { ApprovalAutomationPolicy } from "../backend/agent/approval-automation";
import { HttpError } from "../main/team-api/http-error";
import { sourceText } from "@openbot/i18n/source";

const CUSTOM_PROVIDERS_FILE = "openbot-custom-providers-v1.json";
const PROVIDER_CREDENTIAL_FILE = "openbot-provider-credentials-v1.json";
const VAULT_FILE = "openbot-vault-v1.json";

const logger = createOpenBotLogger("server-main");
const VERSION = process.env.HADAM_VERSION?.trim() || "0.0.0";
const CONTROL_SOCKET_FILE = "control.sock";
const RECONNECT_DELAY_MS = 5_000;
// M-01: batas tunggu Signal ready; tanpa ini publishLoop bisa menggantung selamanya
// bila gateway.start gagal sebelum signalReady/signalClosed. Penjagaan lifecycle
// (filter peerId host + keputusan restart) ada di signal-watch.ts agar teruji offline.
const SIGNAL_READY_TIMEOUT_MS = 30_000;
// Defensif: bila fiber start mati tanpa recoveryFailure, publishLoop tetap berputar.
const PUBLISH_WATCH_POLL_MS = 30_000;

// Generic auto-stub: every property/call yields another stub. Used where the
// consumer only needs the dependency to exist and never inspects return values
// (e.g. AgentService's browser host in headless mode).
function makeStub(): unknown {
  const fn = (): unknown => makeStub();
  return new Proxy(fn, { get: () => makeStub(), apply: () => makeStub(), construct: () => makeStub() });
}

// Headless server has no embedded browser. Return a stub whose read methods
// yield empty state and whose actions fail with a clean 503 HttpError, so the
// team-api responds with a clear "browser unavailable" message instead of an
// unhandled exception surfacing as http/500/team_api_error.
function makeHeadlessBrowser(): unknown {
  const unavailable = <A = never>(): Effect.Effect<A, { readonly cause: unknown }> =>
    Effect.fail({ cause: new HttpError(503, sourceText("error.team.browserViewUnavailable")) });
  const overrides: Record<string, () => unknown> = {
    listTabs: () => [],
    getDisplayState: () => ({ tabs: [], activeTabId: null }),
    getControlState: () => ({ sessions: [] }),
    isPrivate: () => false,
    releaseUserControl: () => undefined,
    stopTeach: () => [],
    open: () => unavailable(),
    activate: () => unavailable(),
    navigate: () => unavailable(),
    loadUrl: () => unavailable(),
    reload: () => unavailable(),
    close: () => unavailable(),
    capturePreview: () => unavailable(),
    setVisible: () => unavailable(),
    takeUserControl: () => unavailable(),
    startTeach: () => unavailable(),
    stop: () => unavailable(),
    answerPermission: () => unavailable(),
    importSignIn: () => unavailable(),
    answerHttpSignIn: () => unavailable(),
    changeElementNotes: () => unavailable(),
    takeElementNotes: () => unavailable(),
  };
  // Any method not overridden falls back to a generic no-op stub so an
  // unexpected call never crashes the host.
  return new Proxy(overrides, { get: (target, prop) => (prop in target ? target[prop] : makeStub()) });
}

const toWorkflowError = (cause: unknown): RemoteWorkflowError => new RemoteWorkflowError({ cause });

function dataDir(): string {
  return process.env.HADAM_DATA_DIR?.trim() || "/data";
}

function runtimeDir(): string {
  const fromEnv = process.env.XDG_RUNTIME_DIR?.trim() ?? "";
  return isAbsolute(fromEnv) ? fromEnv : join(dataDir(), "run");
}

interface Stack {
  centralAuth: ReturnType<typeof createHeadlessCentralAuthManager>;
  teamStore: TeamStore;
  api: TeamApiServer;
  localApiPort: number;
  identity: { serverId: string; serverName: string; publicKey: string };
  browser: HeadlessBrowserHost | null;
  browserView: BrowserViewGateway | undefined;
  workflows: import("../backend/workflows/workflows").WorkflowsHandle;
  providerRuntimes: ProviderRuntimeManager;
  apps: import("./headless-apps-services").HeadlessAppsServices;
  mcp: import("./headless-mcp-services").HeadlessMcpServices;
  events: import("./headless-events-services").HeadlessEventsServices;
  email: ReturnType<typeof createEmailService>;
  signInRelay: import("./headless-sign-in-relay").HeadlessSignInRelay | undefined;
  mcpOAuth: import("./headless-sign-in-relay").HeadlessMcpOAuth;
}

async function fetchCustomModels(baseUrl: string, apiKey: string | null): Promise<{ id: string; name: string }[]> {
  try {
    const response = await fetch(`${baseUrl.replace(/\/+$/u, "")}/models`, {
      signal: AbortSignal.timeout(5_000),
      headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : {},
    });
    if (!response.ok) throw new Error(`models ${response.status}`);
    const body = (await response.json()) as { data?: { id?: unknown; name?: unknown }[] };
    const models = (body.data ?? [])
      .filter((model) => typeof model.id === "string")
      .map((model) => ({ id: model.id as string, name: typeof model.name === "string" ? model.name : (model.id as string) }));
    if (models.length > 0) return models;
  } catch {
    logger.warn("Could not list models from the custom provider; using a placeholder.");
  }
  return [{ id: "default", name: "Default" }];
}

async function seedCustomProvider(customProviders: CustomProviderStore): Promise<void> {
  try {
    const id = process.env.HADAM_CUSTOM_PROVIDER_ID?.trim() || "omniroute";
    const baseUrl = process.env.HADAM_CUSTOM_PROVIDER_BASE_URL?.trim() || "http://192.168.0.251:20129/v1";
    const envBaseUrl = process.env.HADAM_CUSTOM_PROVIDER_BASE_URL?.trim() || null;
    const apiKey = process.env.HADAM_CUSTOM_PROVIDER_KEY?.trim() || null;
    const name = process.env.HADAM_CUSTOM_PROVIDER_NAME?.trim() || "Omniroute";
    const existing = customProviders.configs().find((config) => config.id === id);
    const modelsEnv = process.env.HADAM_CUSTOM_PROVIDER_MODELS?.trim();
    const models = modelsEnv
      ? modelsEnv
          .split(",")
          .map((entry) => entry.trim())
          .filter(Boolean)
          .map((entry) => {
            const colon = entry.indexOf(":");
            const modelId = colon === -1 ? entry : entry.slice(0, colon);
            const modelName = colon === -1 ? "" : entry.slice(colon + 1);
            return { id: modelId, name: modelName || modelId };
          })
      : await fetchCustomModels(baseUrl, apiKey);
    if (models.length === 0) return;
    if (existing) {
      const sameModels =
        existing.models.length === models.length &&
        existing.models.every((model, index) => model.id === models[index]?.id);
      if (sameModels) {
        logger.info(`Custom provider already up to date: ${name} (${models.length} models).`);
        return;
      }
      await Effect.runPromise(
        customProviders.update({
          id,
          name: existing.name || name,
          // M-04: env yang diisi menang atas nilai tersimpan (rotasi tanpa hapus file).
          baseUrl: envBaseUrl ?? existing.baseUrl,
          models,
          ...(apiKey ? { apiKey } : existing.apiKey ? {} : {}),
        }),
      );
      logger.info(`Custom provider updated: ${name} (${models.length} models).`);
      return;
    }
    await Effect.runPromise(customProviders.save({ id, name, baseUrl, apiKey, models, headers: [] }));
    logger.info(`Custom provider ready: ${name} (${models.length} models).`);
  } catch (error) {
    logger.warn(`Custom provider seed skipped: ${error instanceof Error ? error.message : String(error)}`);
  }
}

async function buildStack(): Promise<Stack> {
  const dir = dataDir();
  const database = new OpenBotDatabase(dir, null);
  const store = new AgentStore(dir, join(dir, "OpenBot"), database);
  await Effect.runPromise(store.initialize());
  const mailbox = new MailboxStore(dir, store.sharedRoot, store.database);
  await Effect.runPromise(mailbox.initialize());

  const cipher = createHeadlessSecretStorage({ keyPath: join(dir, SECRET_STORAGE_KEY_FILE) }).cipher(() =>
    sourceText("error.app.macSecureStorageUnavailable"),
  );
  const customProviders = new CustomProviderStore({ path: join(dir, CUSTOM_PROVIDERS_FILE), cipher });
  await Effect.runPromise(customProviders.load());
  const providerCredentials = new ProviderCredentialStore(join(dir, PROVIDER_CREDENTIAL_FILE), cipher);
  await Effect.runPromise(providerCredentials.load());
  await seedCustomProvider(customProviders);

  // Vault lokal headless (F-026): file + cipher yang sama seperti desktop.
  // Tanpa ini submit_secret/list_logins/fill_card selalu kosong di headless.
  // Connector 1Password/Bitwarden/ProtonPass tetap desktop-only; sumbernya
  // cukup vault.logins lokal untuk slice ini.
  const vault = new VaultService({
    store: new VaultStore(join(dir, VAULT_FILE), cipher),
    canPersist: cipher.canPersist,
  });
  await Effect.runPromise(vault.load());

  const agentApiKeys = new AgentApiKeys(join(dir, "agent-api-keys"), vault.items);
  await Effect.runPromise(agentApiKeys.registerSaved());
  await Effect.runPromise(agentApiKeys.syncVault().pipe(Effect.ignore));
  vault.onChanged(() => void Effect.runPromise(agentApiKeys.syncVault().pipe(Effect.ignore)));

  // Fase 4 slice 1: McpOAuth headless dibangun SEBELUM AgentService agar
  // credentials.mcpOAuth terisi (desktop: application-services.ts:1935).
  // Tanpa ini MCP OAuth (dan relay-nya) mati total di headless.
  // Google Workspace (cd9e8a60a): googleSignIn headless memakai centralAuth +
  // teamStore yang sama seperti desktop (ingressHostId = identity serverId;
  // ticket = issueRemoteHostTicket dengan signal abort). McpOAuth kemudian
  // meng-inject client_id + scopes Google untuk 6 MCP server Workspace dan
  // me-route token exchange ke broker Signal (/v1/google/oauth/token).
  const googleHost = {
    available: () => teamStore.getIdentity() !== null && centralAuth.getState().status === "signed_in",
    ticket: async (signal: AbortSignal) => {
      const hostId = teamStore.getIdentity()?.serverId;
      if (!hostId) return null;
      return Effect.runPromise(centralAuth.issueRemoteHostTicket(hostId, {}), { signal });
    },
  };
  const headlessGoogleSignIn = googleSignIn(googleHost);
  const headlessMcpOAuth = await buildHeadlessMcpOAuth({
    dataDir: dir,
    cipher,
    ...(headlessGoogleSignIn ? { googleSignIn: headlessGoogleSignIn } : {}),
  });

  const credentials = {
    apiKey: (provider: string) => providerCredentials.get(provider as never),
    customProviders: () => customProviders.configs(),
    mcpServers: () => [],
    mcpOAuth: headlessMcpOAuth.mcpOAuth,
    mcpOAuthProxySettings: headlessMcpOAuth.mcpOAuthProxySettings,
  };

  // Headless server runs unattended in Docker; auto-approve tool/permission
  // requests by default so turns never stall waiting for an "allow" click.
  // Set HADAM_AUTO_APPROVE=false to restore the ask-first behaviour.
  const autoApprove = process.env.HADAM_AUTO_APPROVE?.trim().toLowerCase() !== "false";
  const approvalAutomation: ApprovalAutomationPolicy = {
    autoApproves: () => autoApprove,
    set: () => Effect.succeed({ defaultAutoApprove: autoApprove, autoApproveOverrides: {} }),
  };

  // F1 (opsi B): browser headless nyata (Chromium/Playwright) bila HADAM_HEADLESS_BROWSER on.
  // Default on; set HADAM_HEADLESS_BROWSER=false untuk kembali ke stub (tanpa browser).
  // HADAM_BROWSER_MAX_TABS mengatur batas tab bersama semua agent (default 8).
  const headlessBrowserEnabled = process.env.HADAM_HEADLESS_BROWSER?.trim().toLowerCase() !== "false";
  const browserMaxTabs = Number(process.env.HADAM_BROWSER_MAX_TABS) || 8;
  const browser = headlessBrowserEnabled ? new HeadlessBrowserHost({ maxTabs: browserMaxTabs }) : null;
  if (browser) void browser.ready();
  const browserDep = (browser ?? makeHeadlessBrowser()) as never;

  let headlessLocalSkillTools: LocalSkillTools | undefined;
  // 0.90 mail tools: handle email untuk AgentService (di-set sesudah email dibuat).
  let headlessEmailHandle: ReturnType<typeof createEmailService> | null = null;
  // 0.90 background compaction: getter switch (diisi dari admin builder; default off).
  let headlessBackgroundCompactionEnabled: (() => boolean) = () => false;
  let headlessContextCompactionSize: ((provider: string) => number | null) | undefined;
  let headlessMcpAccess: ((mcpServerId: string, agentId: string | null) => boolean) | undefined;
  let headlessMcpServerOwners:
    | {
        added: (mcpServerId: string, personId: string) => Effect.Effect<void, { readonly cause: unknown }>;
        removed: (mcpServerId: string) => Effect.Effect<void, { readonly cause: unknown }>;
      }
    | undefined;
  // Slice B: provider runtimes dibangun SEBELUM AgentService karena service menarik
  // offProviders/bundledExecutables darinya saat konstruksi; callback updateRuntime
  // menunjuk balik ke service lewat late binding `agents` (pola yang sama seperti
  // localSkillTools/contextCompactionSize di bawah).
  let agents!: AgentService;
  const providerUse = new ProviderUseSettingsStore(join(dir, "openbot-provider-use-v1.json"));
  await Effect.runPromise(providerUse.load());
  const providerDownloads = join(dir, "provider-runtimes", ".downloads");
  const hermesInstaller = new HermesInstaller({
    downloadRoot: providerDownloads,
    refreshProvider: () => agents.refreshProvider("hermes"),
  });
  const providerRuntimes = new ProviderRuntimeManager({
    isProviderOn: (provider) => !providerUse.off().includes(provider),
    root: join(dir, "provider-runtimes"),
    downloadRoot: providerDownloads,
    hermesInstaller,
    updateRuntime: (runtime, install, signal, onWait) => {
      if (isManagedToolRuntime(runtime)) return install().pipe(Effect.asVoid);
      return agents
        .updateProviderCli(
          runtime,
          () => install().pipe(Effect.mapError((error) => error)),
          signal,
          onWait,
        )
        .pipe(Effect.asVoid, toProviderRuntimeFailure);
    },
  });
  await Effect.runPromise(providerRuntimes.initialize());
  const providerServiceOptions = headlessProviderServiceOptions({ providerUse, runtimes: providerRuntimes });
  agents = new AgentService({
    store,
    mailbox,
    browser: browserDep,
    credentials: credentials as never,
    passwordVault: vault.logins,
    vaultItems: vault.items,
    agentApiKeys,
    // 0.90 mail tools: handle email di-set setelah createEmailService (di bawah).
    email: () => headlessEmailHandle,
    // 0.90 background compaction: switch dari store admin headless (late binding).
    backgroundCompaction: () => headlessBackgroundCompactionEnabled(),
    approvalAutomation,
    contextCompactionSize: (provider) => headlessContextCompactionSize?.(provider) ?? null,
    offProviders: providerServiceOptions.offProviders,
    installedCliProviders: providerServiceOptions.installedCliProviders,
    saveProviderUse: providerServiceOptions.saveProviderUse as never,
    saveInstalledCliChoice: providerServiceOptions.saveInstalledCliChoice as never,
    bundledExecutables: providerServiceOptions.bundledExecutables,
    localSkillTools: () => {
      if (!headlessLocalSkillTools) throw new Error("Local skill tools are not ready yet.");
      return headlessLocalSkillTools;
    },
    mcpAgentAccess: (mcpServerId, agentId) => headlessMcpAccess?.(mcpServerId, agentId) ?? true,
    mcpServerOwners: {
      added: (mcpServerId, personId) =>
        headlessMcpServerOwners ? headlessMcpServerOwners.added(mcpServerId, personId) : Effect.void,
      removed: (mcpServerId) =>
        headlessMcpServerOwners ? headlessMcpServerOwners.removed(mcpServerId) : Effect.void,
    },
    ...(process.env.HADAM_DEFAULT_PROVIDER ? { preferredProvider: process.env.HADAM_DEFAULT_PROVIDER as never } : {}),
    ...(process.env.HADAM_DEFAULT_MODEL ? { preferredModel: process.env.HADAM_DEFAULT_MODEL as never } : {}),
    // 0.88 slice Gemini Live: kunci dari env NAS (tidak pernah di-commit).
    // Tanpa env, available()=false dan route membalas jujur; fetch global
    // (headless tanpa Electron net.fetch — pola sama dengan webhook domain).
    geminiLiveKey: () => process.env.HADAM_GEMINI_LIVE_KEY?.trim() || null,
    geminiLiveFetch: (input, init) => fetch(input as never, init as never),
  });
  await Effect.runPromise(agents.initialize());

  // 0.87 Fase 3 slice 4: email headless. Tanpa ini seluruh kapabilitas email-*
  // mati di headless (email tidak pernah diteruskan ke TeamApiServer).
  // Pola sama persis desktop (application-services.ts:2783): cipher headless F-026,
  // notifyEmail* dari AgentService, generateText dari generateWorkflowText,
  // drafts dari MailboxStore; start() meniru desktop, dispose saat shutdown.
  const email = createEmailService({
    directory: dir,
    cipher,
    onChanged: () => agents.notifyEmailChanged(),
    onTemplatesChanged: () => agents.notifyEmailTemplatesChanged(),
    onSyncChanged: (accounts) => agents.notifyEmailSyncChanged(accounts),
    generateText: (request) =>
      agents.generateWorkflowText({ ...request, effort: null, images: [], light: true }).pipe(
        Effect.mapError((failure) => ({
          message: failure.cause instanceof Error ? failure.cause.message : sourceText("error.workflow.modelFailed"),
        })),
      ),
    drafts: {
      read: (id) => mailbox.draftFile(id),
      discard: (ids) => Effect.forEach(ids, (id) => Effect.ignore(mailbox.discardDraft(id)), { discard: true }),
    },
  });
  email.start();
  headlessEmailHandle = email;

  // Hermes: tanpa setProvider dari status service, HermesInstaller.status() selalu
  // undefined dan tombol Download tidak pernah muncul di APK. Desktop memanggilnya
  // dari event status (application-services.ts:2907) — tiru persis di sini.
  const trackHermes = (): void => {
    hermesInstaller.setProvider(agents.getStatus().providers?.find((provider) => provider.id === "hermes"));
  };
  trackHermes();
  agents.on("event", (event) => {
    if (event.type === "status") trackHermes();
  });

  const teamStore = new TeamStore(join(dir, TEAM_STORE_FILE));
  await Effect.runPromise(teamStore.initialize());
  if (!teamStore.configured) {
    await Effect.runPromise(teamStore.configure("Hadam Server", "owner", randomBytes(18).toString("base64url")));
    logger.info("Host identity created.");
  }
  const identity = teamStore.getIdentity();
  const ownerMembershipId = teamStore.getOwnerMemberId();
  if (!identity || !ownerMembershipId) throw new Error("Host identity or owner membership missing.");

  const centralAuth = createHeadlessCentralAuthManager({ confirmSessionAtStart: false });
  await Effect.runPromise(centralAuth.initialize());

  // S1/S2/S3: skills + marketplace + files (aktifkan kapabilitas, hilangkan "server too old").
  // Slice B: providers dirakit sesudah service ada (application-services.ts:3650).
  const providerAdmin = buildHeadlessProviderAdmin({
    services: agents,
    credentials: providerCredentials,
    runtimes: providerRuntimes,
    customProviders,
    providerUse,
  });
  const adminServices = await buildHeadlessAdminServices({
    centralAuth,
    agents,
    dataDir: dir,
    storageSources: { database, mailbox, channels: agents.channels },
    providers: providerAdmin.providers,
  });
  // Slice C: Apps dibangun sesudah builder karena MessagingService memakai
  // sidebarLayout nyata yang builder bangun (urutan sama seperti desktop).
  const appsServices = await buildHeadlessAppsServices({
    services: agents,
    centralAuth,
    teamStore,
    cipher,
    sidebarLayout: adminServices.sidebarLayout,
    dataDir: dir,
  });
  // MCP parity: tanpa mcpServers/mcpAccess/mcpSignIns, kapabilitas MCP mati di
  // headless dan APK tidak bisa list/save/test MCP server (ratusan plugin katalog
  // tidak bisa dipasang dari APK).
  const mcpServices = await buildHeadlessMcpServices({ services: agents, browser: browserDep, dataDir: dir });
  // Fase 4 slice 1: SignInRelayHost headless. Tanpa ini seluruh kapabilitas
  // sign-in-relay*/provider-account-relay*/provider-host-sign-in-v1/
  // provider-accounts-v1 mati di headless (start dari APK tidak pernah
  // mencapai browser NAS). Instance mcpSignIns yang sama dipakai relay.
  const signInRelay = buildHeadlessSignInRelay({
    services: agents,
    browser: browserDep,
    mcpSignIns: mcpServices.mcpSignIns,
    mcpOAuth: headlessMcpOAuth.mcpOAuth,
    teamStore,
  });
  // 0.87 Fase 3 slice 3: AgentHostSettings butuh McpAccessControl (meniru desktop:
  // createAgentHostSettings dipanggil sesudah mcpAccess dibangun) — admin builder
  // dipanggil ulang dengan mcpAccess agar agentHost terpasang. Tanpa ini kapabilitas
  // agent-host-settings-v1/agent-memory-source-v1 mati di headless.
  const adminWithHost = await buildHeadlessAdminServices({
    centralAuth,
    agents,
    dataDir: dir,
    storageSources: { database, mailbox, channels: agents.channels },
    providers: providerAdmin.providers,
    mcpAccess: mcpServices.mcpAccess,
  });
  Object.assign(adminServices.admin, adminWithHost.admin.agentHost ? { agentHost: adminWithHost.admin.agentHost } : {});
  headlessMcpAccess = (mcpServerId, agentId) => mcpServices.allowsAgent(mcpServerId, agentId);
  headlessMcpServerOwners = {
    added: (mcpServerId, personId) =>
      mcpSignInSharedWithOthers(agents.listMcpServers(), mcpServerId, (id) =>
        mcpServices.mcpServerOwners.addedBy(id, personId),
      )
        ? Effect.void
        : mcpServices.mcpServerOwners.add(mcpServerId, personId),
    removed: (mcpServerId) =>
      mcpServices.mcpServerOwners.remove(mcpServerId).pipe(Effect.andThen(mcpServices.mcpAccess.remove(mcpServerId))),
  };
  headlessLocalSkillTools = adminServices.localSkillTools;
  headlessContextCompactionSize = adminServices.contextCompactionSize;
  if (adminServices.admin.backgroundCompaction)
    headlessBackgroundCompactionEnabled = () => adminServices.admin.backgroundCompaction!.get().enabled;
  // Workflow (opsi B): aktifkan kapabilitas workflow.
  const workflows = await buildHeadlessWorkflows({ agents, mailbox, database, email: () => headlessEmailHandle });

  const eventsServices = await buildHeadlessEventsServices({
    services: agents,
    centralAuth,
    teamStore,
    cipher,
    signalIngress: appsServices.signalIngress,
    workflows,
    agentApiKeys,
    dataDir: dir,
  });

  // Live view browser (F-027): tanpa browserView, route viewSessions selalu
  // 404 browserViewUnavailable dan panel browser APK tidak bisa dibuka.
  // Gateway yang sama seperti desktop; host headless kini menyediakan
  // startView/dispatchViewInput/copyViewSelection/answerViewDialog nyata.
  const browserView = browser
    ? new BrowserViewGateway({
        browser: browser as never,
        authenticate: (token) => teamStore.authenticate(token),
      })
    : undefined;

  const api = new TeamApiServer({
    store: teamStore,
    agents: agents as never,
    mailbox: mailbox as never,
    // Route channel (daftar channel untuk node output workflow "chat-channel" dsb.) hanya aktif
    // bila `channels` diteruskan; tanpa ini GET /v1/channels membalas 400 channelsUnsupported.
    channels: agents.channels as never,
    browser: browserDep,
    ...(browserView ? { browserView: browserView as never } : {}),
    hiddenAgents: agents as never,
    skills: adminServices.skills as never,
    agentTasks: agents as never,
    // C10: tanpa ini kapabilitas routine-check-scripts-v1 (dan run-place/pause-reasons) mati di headless.
    routineRunPlaces: agents.routineRecords as never,
    storage: adminServices.storage as never,
    libraryFolders: adminServices.libraryFolders as never,
    // Folder sidebar nyata: tanpa ini mutate sidebar membalas 503 unavailable.
    sidebarLayout: adminServices.sidebarLayout as never,
    // Pins sidebar nyata (builder yang sama): tanpa ini kapabilitas sidebar-pins-v1
    // dan sidebar-folder-pins-v1 (C11b) mati dan route pins membalas 400.
    sidebarPins: adminServices.sidebarPins as never,
    // Slice C: Apps nyata — tanpa ini connectors-v1/plugin-catalog-v1 mati dan APK
    // menampilkan blocked.update untuk bagian Apps.
    connectors: appsServices.connectors as never,
    pluginCatalogLoaded: appsServices.pluginCatalogLoaded,
    mcpServers: mcpServices.mcpServers as never,
    mcpServerOwners: mcpServices.mcpServerOwners as never,
    mcpAccess: mcpServices.mcpAccess as never,
    mcpSignIns: mcpServices.mcpSignIns as never,
    // Fase 4 slice 1: relay + provider sign-in host. Tanpa ini kapabilitas
    // sign-in-relay-v1 dkk. tidak teriklankan (gate di team-api-server).
    signInRelay: signInRelay.signInRelay as never,
    providerHostSignIns: signInRelay.providerHostSignIns as never,
    providerAccounts: signInRelay.providerAccounts as never,
    workflows: workflows as never,
    // 0.88 slice 4: tanpa ini kapabilitas workflow-builder-v1 mati (gate butuh
    // workflows + workflowBuilder) dan route /v1/workflow-builder/* membalas 400.
    workflowBuilder: agents as never,
    // 0.88 slice Gemini Live: tanpa ini kapabilitas gemini-live-voice-v1 mati
    // (gate di team-api-server) dan route /v1/gemini-live-voice/* membalas 400.
    geminiLive: geminiLiveHost(agents, null) as never,
    events: eventsServices.events as never,
    // 0.87 Fase 3 slice 4: tanpa ini kapabilitas email-v1/email-multi-account-v1
    // mati dan halaman Email APK membalas serverTooOld.
    email: email as never,
    admin: adminServices.admin as never,
    appVersion: VERSION,
  });
  const localApiPort = await Effect.runPromise(api.start());
  return { centralAuth, teamStore, api, localApiPort, identity, browser, browserView, workflows, providerRuntimes, apps: appsServices, mcp: mcpServices, events: eventsServices, email, signInRelay, mcpOAuth: headlessMcpOAuth };
}

async function ensureRegistered(stack: Stack): Promise<void> {
  if (stack.centralAuth.getState().status !== "signed_in") {
    logger.warn("Account is signed out. Run `openbot login`.");
    return;
  }
  await Effect.runPromise(
    stack.centralAuth.registerRemoteHost({
      hostId: stack.identity.serverId,
      name: stack.identity.serverName,
      ownerMembershipId: stack.teamStore.getOwnerMemberId()!,
      devicePublicKey: stack.identity.publicKey,
      automatic: true,
    }),
  );
}

async function publishLoop(stack: Stack): Promise<void> {
  const bridge = new NodeTeamWebRtcBridge();
  const hostId = stack.identity.serverId;
  // Paritas desktop: gateway men-recover Signal sendiri (move keepsOpenPeers tanpa
  // stop). Publish hanya direstart bila recovery internal gagal total
  // (onSignalRecoveryFailure) atau fiber start mati — bukan pada signal event biasa.
  let recoveryFailed = false;
  const gateway = new TeamWebRtcHostGateway({
    bridge,
    store: stack.teamStore,
    appVersion: VERSION,
    transferDirectory: join(dataDir(), "transfers"),
    renewSignal: (id, failedSignalUrl) =>
      Effect.mapError(
        failedSignalUrl === undefined
          ? stack.centralAuth.issueRemoteHostTicket(id, {})
          : stack.centralAuth.issueRemoteHostTicket(id, { failedSignalUrl }),
        toWorkflowError,
      ),
    renewalRefused: isFinalClientError,
    verifyClientTicket: (ticket) => Effect.mapError(stack.centralAuth.verifyRemoteSessionTicket(ticket), toWorkflowError),
    onSignalRecoveryFailure: (_error, reason) => {
      recoveryFailed = true;
      logger.warn(`Signal recovery failed: ${reason}. Publish will restart.`);
    },
  });

  for (;;) {
    if (stack.centralAuth.getState().status !== "signed_in") {
      await new Promise((resolve) => setTimeout(resolve, RECONNECT_DELAY_MS));
      await ensureRegistered(stack);
      continue;
    }
    let bootstrap: { signalUrl: string; ticket: string };
    try {
      bootstrap = await Effect.runPromise(stack.centralAuth.issueRemoteHostTicket(hostId, {}));
    } catch (error) {
      logger.warn(`Could not issue host ticket: ${error instanceof Error ? error.message : String(error)}`);
      await new Promise((resolve) => setTimeout(resolve, RECONNECT_DELAY_MS));
      continue;
    }
    recoveryFailed = false;
    let startFiberFailed = false;
    const fiber = Effect.runFork(
      gateway.start({ hostId, signalUrl: bootstrap.signalUrl, ticket: bootstrap.ticket, localApiPort: stack.localApiPort }),
    );
    void Effect.runPromise(
      Fiber.await(fiber).pipe(
        Effect.tap((exit) =>
          Exit.isFailure(exit)
            ? Effect.sync(() => logger.warn(`Signal gateway fiber ended: ${String(exit)}`))
            : Effect.void,
        ),
        // Fiber start yang selesai SUKSES adalah jalur normal (start selesai begitu
        // Signal ready); hanya kegagalan yang boleh memicu restart publish.
        Effect.tap((exit) =>
          Effect.sync(() => {
            startFiberFailed = startFiberRestart(Exit.isFailure(exit));
          }),
        ),
        Effect.ignore,
      ),
    );
    const outcome: SignalOutcome = await waitForHostSignal(bridge, hostId, SIGNAL_READY_TIMEOUT_MS);
    if (outcome === "signalReady") {
      logger.info("Host is online on Signal.");
      // Setelah online, JANGAN stop/start pada signal event pertama: gateway
      // men-recover close/move sendiri dan peer WebRTC tetap terhubung.
      // Loop jaga hanya memeriksa kegagalan total recovery / kegagalan fiber start.
      while (!shouldRestartPublish({ online: true, recoveryFailed, startFiberFailed })) {
        await waitForHostSignal(bridge, hostId, PUBLISH_WATCH_POLL_MS);
      }
      logger.warn("Signal publish restarting (recovery failed or start fiber failed).");
    } else {
      logger.warn(`Signal did not become ready (${outcome}). Reconnecting.`);
    }
    // Restart publish hanya dari titik ini (belum ready / recovery gagal total /
    // fiber start gagal) — paritas desktop publishLocalServer fase error.
    await Effect.runPromise(gateway.stop().pipe(Effect.ignore));
    await new Promise((resolve) => setTimeout(resolve, RECONNECT_DELAY_MS));
  }
}

async function main(): Promise<void> {
  const dir = runtimeDir();
  await mkdir(dir, { recursive: true, mode: 0o700 });
  await chmod(dir, 0o700);

  const stack = await buildStack();
  const host = createHostStub();
  const control: ControlServer = createControlServer({
    version: VERSION,
    centralAuth: stack.centralAuth,
    host,
    onError: (message, error) => logger.warn(`${message} ${error instanceof Error ? error.message : String(error)}`),
  });

  const tcp = process.env.HADAM_CONTROL_TCP?.trim() ?? "";
  if (/^[0-9]+$/u.test(tcp)) {
    await control.listenTcp(Number(tcp));
    logger.info(`Control (dev TCP) on 127.0.0.1:${tcp}.`);
  } else {
    await control.listen(join(dir, CONTROL_SOCKET_FILE));
    logger.info(`Control socket at ${join(dir, CONTROL_SOCKET_FILE)}.`);
  }

  await ensureRegistered(stack);
  void publishLoop(stack);

  // F6 lifecycle: tutup Chromium saat shutdown.
  // M-09: guard timeout — satu service yang macet tidak boleh menahan proses
  // selamanya; setelah SHUTDOWN_TIMEOUT_MS paksa keluar dengan kode 1 agar
  // supervisor (Docker restart) bisa memulai ulang.
  const SHUTDOWN_TIMEOUT_MS = 45_000;
  const shutdown = (): void => {
    const tasks: Promise<void>[] = [];
    if (stack.browser) tasks.push(stack.browser.dispose());
    tasks.push(Effect.runPromise(stack.workflows.close()));
    tasks.push(Effect.runPromise(stack.providerRuntimes.stop()));
    tasks.push(stack.apps.stop());
    tasks.push(stack.mcp.close());
    if (stack.signInRelay) tasks.push(stack.signInRelay.close());
    tasks.push(stack.mcpOAuth.close());
    tasks.push(stack.events.stop());
    headlessEmailHandle = null;
    tasks.push(stack.email.dispose());
    const deadline = setTimeout(() => {
      logger.warn(`Shutdown did not finish within ${SHUTDOWN_TIMEOUT_MS}ms; forcing exit.`);
      process.exit(1);
    }, SHUTDOWN_TIMEOUT_MS);
    deadline.unref?.();
    void Promise.allSettled(tasks).finally(() => {
      clearTimeout(deadline);
      process.exit(0);
    });
  };
  process.once("SIGTERM", shutdown);
  process.once("SIGINT", shutdown);
}

main().catch((error) => {
  logger.warn(`Server failed to start: ${error instanceof Error ? error.stack : String(error)}`);
  process.exit(1);
});