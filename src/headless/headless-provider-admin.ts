// Headless provider admin (Slice B): rakit opsi `admin.providers` untuk TeamApiServer
// dari AgentService + credential store + runtime manager yang sudah ada di headless.
// Tanpa ini semua kapabilitas providers-* / custom-provider-* mati di headless
// (gate `admin.providers !== undefined` di team-api-server) sehingga APK tidak pernah
// membuka halaman kelola/download/sign-in provider. Kontrak persis desktop
// (application-services.ts) — di sini manager dibangun server-main karena AgentService
// menarik offProviders/bundledExecutables darinya saat konstruksi.
import { isManagedRuntimeProvider } from "@openbot/contracts/agent-providers";
import { Effect } from "effect";
import { pasteCodeLoginSupported } from "../backend/agent/cli-code-login";
import { AgentLifecycleFailed, type AgentService } from "../backend/agent-service";
import type { ProviderCredentialStore } from "../main/provider-credential-store";
import type { CustomProviderStore } from "../main/custom-provider-store";
import type { ProviderRuntimeManager } from "../main/provider-runtime-manager";
import type { ProviderUseSettingsStore } from "../main/provider-use-settings-store";
import { createCustomProviderChanges, type CustomProviderChanges } from "../main/custom-provider-changes";

export interface HeadlessProviderAdminDependencies {
  services: AgentService;
  credentials: ProviderCredentialStore;
  runtimes: ProviderRuntimeManager;
  customProviders: CustomProviderStore;
  providerUse: ProviderUseSettingsStore;
}

/** Hasil buildHeadlessProviderAdmin — bentuk admin.providers untuk TeamApiServer. */
export interface HeadlessProviderAdmin {
  providers: {
    service: AgentService;
    credentials: ProviderCredentialStore;
    runtimes: ProviderRuntimeManager;
    customProviders: CustomProviderChanges;
    pasteSignIn: boolean;
  };
}

type LifecycleError = InstanceType<typeof AgentLifecycleFailed>;

/** Opsi yang ditarik AgentService dari providerUse + runtimes (application-services.ts). */
export function headlessProviderServiceOptions(deps: {
  providerUse: ProviderUseSettingsStore;
  runtimes: ProviderRuntimeManager;
}): {
  offProviders: ReturnType<ProviderUseSettingsStore["off"]>;
  installedCliProviders: ReturnType<ProviderUseSettingsStore["installed"]>;
  saveProviderUse: (
    provider: Parameters<AgentService["setProviderOn"]>[0],
    on: boolean,
  ) => Effect.Effect<void, LifecycleError>;
  saveInstalledCliChoice: (
    provider: Parameters<AgentService["setProviderOn"]>[0],
    installed: boolean,
  ) => Effect.Effect<void, LifecycleError>;
  bundledExecutables: ReturnType<ProviderRuntimeManager["bundledExecutables"]>;
} {
  const { providerUse, runtimes } = deps;
  return {
    offProviders: providerUse.off(),
    installedCliProviders: providerUse.installed(),
    saveProviderUse: (provider, on) =>
      providerUse.set(provider, on).pipe(
        Effect.tap(() => runtimes.providerUseChanged()),
        Effect.mapError((error) => new AgentLifecycleFailed({ operation: "saveProviderUse", cause: (error as { cause?: unknown }).cause ?? error })),
      ),
    saveInstalledCliChoice: (provider, installed) =>
      isManagedRuntimeProvider(provider)
        ? providerUse.setInstalled(provider, installed).pipe(
            Effect.mapError((error) => new AgentLifecycleFailed({ operation: "saveInstalledCliChoice", cause: (error as { cause?: unknown }).cause ?? error })),
          )
        : Effect.void,
    bundledExecutables: runtimes.bundledExecutables(),
  };
}

export function buildHeadlessProviderAdmin(deps: HeadlessProviderAdminDependencies): HeadlessProviderAdmin {
  const customProviders = createCustomProviderChanges({
    service: deps.services,
    customProviders: deps.customProviders,
    providerRuntimes: deps.runtimes,
  });
  return {
    providers: {
      service: deps.services,
      credentials: deps.credentials,
      runtimes: deps.runtimes,
      customProviders,
      pasteSignIn: pasteCodeLoginSupported(),
    },
  };
}
