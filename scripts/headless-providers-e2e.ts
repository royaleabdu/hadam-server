// Regresi headless Slice B (providers admin): TeamApiServer headless harus memasang
// admin.providers dari buildHeadlessProviderAdmin (jalur produksi yang sama dengan
// server-main), agar kapabilitas providers-* / custom-provider-* aktif dan APK bisa
// membuka halaman kelola/download/sign-in provider. Tanpa wiring ini gerbang
// kapabilitas (admin?.providers) = false dan halaman provider tidak pernah muncul —
// e2e lama tidak menguji jalur ini sama sekali.
// Jalankan: bun scripts/headless-providers-e2e.ts
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { Effect } from "effect";
import { OpenBotDatabase } from "../src/backend/openbot-database";
import { AgentStore } from "../src/backend/agent-store";
import { MailboxStore } from "../src/backend/mailbox-store";
import { AgentService, AgentLifecycleFailed } from "../src/backend/agent-service";
import { TeamStore, TEAM_STORE_FILE } from "../src/main/team-store";
import { TeamApiServer } from "../src/main/team-api-server";
import { createHeadlessCentralAuthManager } from "../src/headless/account-access";
import { buildHeadlessAdminServices } from "../src/headless/headless-admin-services";
import { buildHeadlessProviderAdmin, headlessProviderServiceOptions } from "../src/headless/headless-provider-admin";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { CustomProviderStore } from "../src/main/custom-provider-store";
import { ProviderCredentialStore } from "../src/main/provider-credential-store";
import { ProviderRuntimeManager } from "../src/main/provider-runtime-manager";
import { ProviderUseSettingsStore } from "../src/main/provider-use-settings-store";
import { HermesInstaller } from "../src/main/hermes-installer";
import { toProviderRuntimeFailure } from "../src/main/provider-runtime-effects";
import { isManagedToolRuntime } from "@openbot/contracts/agent-providers";
import { createHeadlessSecretStorage } from "../src/headless/secret-storage";
import { PROVIDERS_ADMIN_CAPABILITY } from "@openbot/contracts/team-protocol/providers-v1";
import { PROVIDERS_RUNTIMES_V2_CAPABILITY } from "@openbot/contracts/team-protocol/providers-v2";
import { PROVIDERS_V8_CAPABILITY, PROVIDERS_V8_ROUTES } from "@openbot/contracts/team-protocol/providers-v8";
import { PROVIDER_USE_CAPABILITY } from "@openbot/contracts/team-protocol/provider-use-v1";
import { CUSTOM_PROVIDER_EDIT_CAPABILITY, CUSTOM_PROVIDER_EDIT_ROUTES } from "@openbot/contracts/team-protocol/custom-provider-edit-v1";
import { e2eDataDir } from "./e2e-data-dir";

function makeStub(): unknown {
  const fn = (): unknown => makeStub();
  return new Proxy(fn, {
    get: () => makeStub(),
    apply: () => makeStub(),
    construct: () => makeStub() as object,
  });
}

async function main(): Promise<void> {
  const dir = await e2eDataDir("hadam-providers-");
  const database = new OpenBotDatabase(dir, undefined);
  const store = new AgentStore(dir, join(dir, "OpenBot"), database);
  await Effect.runPromise(store.initialize());
  const mailbox = new MailboxStore(dir, store.sharedRoot, store.database);
  await Effect.runPromise(mailbox.initialize());

  // Tiru urutan server-main Slice B: providerUse -> HermesInstaller ->
  // ProviderRuntimeManager -> AgentService (late binding) -> buildHeadlessProviderAdmin.
  const cipher = createHeadlessSecretStorage({ keyPath: join(dir, "secret-storage-key") }).cipher(() => "e2e");
  const customProviders = new CustomProviderStore({ path: join(dir, "openbot-custom-providers-v1.json"), cipher });
  await Effect.runPromise(customProviders.load());
  const providerCredentials = new ProviderCredentialStore(join(dir, "provider-credentials.json"), cipher);
  await Effect.runPromise(providerCredentials.load());

  const providerUse = new ProviderUseSettingsStore(join(dir, "openbot-provider-use-v1.json"));
  await Effect.runPromise(providerUse.load());
  const providerDownloads = join(dir, "provider-runtimes", ".downloads");

  let agentsRef!: AgentService;
  const hermesInstaller = new HermesInstaller({
    downloadRoot: providerDownloads,
    refreshProvider: () => agentsRef.refreshProvider("hermes"),
    // Paksa linux di e2e: installer hanya didukung darwin/linux — di Windows lokal
    // status() selalu undefined dan asersi Download tidak bisa dibuktikan. Target
    // produksi headless adalah Linux (container NAS), jadi linux adalah platform uji yang benar.
    platform: "linux",
  });
  const providerRuntimes = new ProviderRuntimeManager({
    isProviderOn: (provider) => !providerUse.off().includes(provider),
    root: join(dir, "provider-runtimes"),
    downloadRoot: providerDownloads,
    hermesInstaller,
    updateRuntime: (runtime, install, signal, onWait) => {
      if (isManagedToolRuntime(runtime)) return install().pipe(Effect.asVoid);
      return agentsRef
        .updateProviderCli(
          runtime,
          () => install().pipe(Effect.mapError((error) => new AgentLifecycleFailed({ operation: "updateProviderCli.install", cause: (error as { cause?: unknown }).cause ?? error }))),
          signal,
          onWait,
        )
        .pipe(Effect.asVoid, toProviderRuntimeFailure);
    },
  });
  await Effect.runPromise(providerRuntimes.initialize());
  const providerServiceOptions = headlessProviderServiceOptions({ providerUse, runtimes: providerRuntimes });

  const agents = new AgentService({
    store,
    mailbox,
    browser: makeStub() as never,
    offProviders: providerServiceOptions.offProviders,
    installedCliProviders: providerServiceOptions.installedCliProviders,
    saveProviderUse: providerServiceOptions.saveProviderUse as never,
    saveInstalledCliChoice: providerServiceOptions.saveInstalledCliChoice as never,
    bundledExecutables: providerServiceOptions.bundledExecutables,
  });
  agentsRef = agents;
  await Effect.runPromise(agents.initialize());
  // Tiru server-main Slice B+: tanpa ini status Hermes undefined (tombol Download hilang).
  const trackHermes = (): void => {
    hermesInstaller.setProvider(agents.getStatus().providers?.find((provider) => provider.id === "hermes"));
  };
  trackHermes();
  agents.on("event", (event) => {
    if (event.type === "status") trackHermes();
  });

  const teamStore = new TeamStore(join(dir, TEAM_STORE_FILE));
  await Effect.runPromise(teamStore.initialize());
  let sessionToken = "";
  if (!teamStore.configured) {
    const password = randomBytes(24).toString("base64url");
    await Effect.runPromise(teamStore.configure("Hadam Server", "owner", password));
    const session = await runCauseEffect(teamStore.login("owner", password)).catch(() => undefined);
    sessionToken = session?.sessionToken ?? "";
    console.log(`LOGIN ${sessionToken ? "ok" : "skip"}`);
  }

  const centralAuth = createHeadlessCentralAuthManager({ confirmSessionAtStart: false });
  await Effect.runPromise(centralAuth.initialize());
  // Provider dari BUILDER produksi (bukan konstruksi manual): hijau di sini berarti
  // terpasang pada jalur server-main — regresi Slice B bila wiring-nya hilang.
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

  // Tiru wiring server-main.ts Slice B: admin.providers dari builder.
  const api = new TeamApiServer({
    store: teamStore,
    agents: agents as never,
    mailbox: mailbox as never,
    channels: agents.channels as never,
    browser: makeStub() as never,
    hiddenAgents: agents as never,
    skills: adminServices.skills as never,
    agentTasks: agents as never,
    routineRunPlaces: agents.routineRecords as never,
    storage: adminServices.storage as never,
    libraryFolders: adminServices.libraryFolders as never,
    sidebarLayout: adminServices.sidebarLayout as never,
    sidebarPins: adminServices.sidebarPins as never,
    workflows: undefined as never,
    admin: adminServices.admin as never,
    appVersion: "0.0.0-test",
  });
  const port = await Effect.runPromise(api.start());
  console.log(`API_PORT ${port}`);

  const clientCaps = [
    PROVIDERS_ADMIN_CAPABILITY,
    PROVIDERS_RUNTIMES_V2_CAPABILITY,
    PROVIDERS_V8_CAPABILITY,
    PROVIDER_USE_CAPABILITY,
    CUSTOM_PROVIDER_EDIT_CAPABILITY,
  ].join(",");
  const headers: Record<string, string> = {
    Authorization: `Bearer ${sessionToken}`,
    // providers-* adalah kapabilitas V9/V10: tanpa header protokol server membalas 426.
    "OpenBot-Protocol-Version": "10",
    "OpenBot-App-Version": "0.0.0",
    "OpenBot-Capabilities": clientCaps,
  };
  const post = async (path: string, body: unknown = {}) => {
    const response = await fetch(`http://127.0.0.1:${port}${path}`, {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return { status: response.status, text: await response.text() };
  };

  // Kapabilitas providers harus teriklankan: providers-admin/provider-use dan
  // custom-provider-* adalah V9 (muncul di polling protokol 9, bagian baseline V10).
  // V10 tidak mengirim ulang daftar V9, jadi string V9 tidak ada di body V10 —
  // memeriksa string V9 di body V10 selalu false sekalipun gate-nya hidup.
  const compat9 = await fetch(`http://127.0.0.1:${port}/v1/compatibility`, {
    headers: { "OpenBot-Protocol-Version": "9" },
  });
  const compat9Body = await compat9.text();
  const capV9Ok =
    compat9Body.includes(PROVIDERS_ADMIN_CAPABILITY) &&
    compat9Body.includes(PROVIDER_USE_CAPABILITY) &&
    compat9Body.includes(CUSTOM_PROVIDER_EDIT_CAPABILITY);
  console.log(`CAP_PROVIDERS_V9 ok=${capV9Ok}`);

  // runtimes/status 200 dengan snapshot nyata (bukan 400 providersUnsupported).
  // Hermes harus berstatus not-downloaded: itulah yang memunculkan tombol Download
  // di APK. Tanpa hermesInstaller.setProvider dari status service (Slice B+),
  // status Hermes selalu undefined dan tombol tidak pernah muncul. Route V8 dipakai
  // karena wire V1 hanya memuat empat provider tetap (tanpa installer providers).
  const runtimes = await post(PROVIDERS_V8_ROUTES.runtimesStatus);
  const runtimesOk = runtimes.status === 200;
  console.log(`RUNTIMES_STATUS status=${runtimes.status} ok=${runtimesOk}`);
  const hermesShown = runtimes.text.includes("hermes") && runtimes.text.includes("not-downloaded");
  console.log(`HERMES_DOWNLOADABLE ok=${hermesShown}`);

  // custom list 200 (kosong sah — belum ada custom provider yang disimpan e2e).
  const custom = await post(CUSTOM_PROVIDER_EDIT_ROUTES.customList);
  const customOk = custom.status === 200;
  console.log(`CUSTOM_LIST status=${custom.status} ok=${customOk}`);

  const ok = capV9Ok && runtimesOk && hermesShown && customOk;
  console.log(ok ? "HEADLESS_PROVIDERS_OK" : "HEADLESS_PROVIDERS_UNEXPECTED");

  await Effect.runPromise(api.stop()).catch(() => undefined);
  await Effect.runPromise(providerRuntimes.stop()).catch(() => undefined);
  await Effect.runPromise(agents.stop()).catch(() => undefined);
  process.exit(ok ? 0 : 1);
}

main().catch((error) => {
  console.error("HEADLESS_PROVIDERS_FAIL", error);
  process.exit(1);
});
