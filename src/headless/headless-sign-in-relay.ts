// Headless sign-in relay (Fase 4 slice 1): meniru konstruksi desktop di
// application-services.ts — McpOAuthStore + McpOAuthProxySettingsFile +
// redirect loopback + McpOAuth + ProviderHostSignIns + ProviderAccountsHost
// + SignInRelayHost — dari AgentService/browser headless yang sudah ada.
// Urutan dua fase meniru desktop: McpOAuth dibangun SEBELUM AgentService
// (masuk `credentials.mcpOAuth`/`mcpOAuthProxySettings`), relay host
// dibangun sesudahnya karena butuh McpHostSignIns + TeamStore.
// Tanpa ini kapabilitas sign-in-relay-v1/sign-in-relay-deep-link-v1/
// provider-sign-in-relay-v2/provider-account-*-relay*/provider-host-sign-in-v1/
// provider-accounts-v1 mati di headless: sign-in yang dimulai dari APK harus
// dijalankan di browser NAS lalu hasilnya direlay balik ke klien.
// Google Workspace broker (upstream cd9e8a60a) kini terpasang di slice
// berikutnya: googleSignIn diteruskan ke McpOAuth dari server-main
// (centralAuth + teamStore), sehingga 6 MCP server Google memakai client_id
// OpenBot dan token exchange lewat broker Signal.
import { join } from "node:path";
import { createOpenBotLogger } from "@openbot/logging";
import { translateFor } from "@openbot/i18n";
import { Effect } from "effect";
import type { AgentService } from "../backend/agent-service";
import type { GoogleSignIn } from "../backend/google-mcp-sign-in";
import { McpOAuth } from "../backend/mcp-oauth-provider";
import type { BrowserHost } from "../backend/browser-host";
import { MCP_OAUTH_REDIRECT_URL } from "../main/deep-link-router";
import type { McpHostSignIns } from "../main/mcp-host-sign-ins";
import { startMcpOAuthRedirectServer, MCP_OAUTH_REDIRECT_PORT } from "../main/mcp-oauth-redirect-server";
import { McpOAuthProxySettingsFile } from "../main/mcp-oauth-proxy-store";
import { McpOAuthStore } from "../main/mcp-oauth-store";
import { ProviderAccountsHost } from "../main/provider-accounts-host";
import { ProviderHostSignIns } from "../main/provider-host-sign-ins";
import type { SecretCipher } from "../main/provider-credential-store";
import { agentPrintedLink, SignInRelayHost } from "../main/sign-in-relay-host";
import type { TeamStore } from "../main/team-store";

const logger = createOpenBotLogger("headless-sign-in-relay");

const MCP_OAUTH_FILE = "openbot-mcp-oauth-v1.json";
const MCP_OAUTH_PROXY_FILE = "openbot-mcp-oauth-proxy-v1.json";

export interface HeadlessMcpOAuth {
  mcpOAuth: McpOAuth;
  mcpOAuthProxySettings: McpOAuthProxySettingsFile;
  close: () => Promise<void>;
}

export async function buildHeadlessMcpOAuth(deps: {
  dataDir: string;
  cipher: SecretCipher;
  /** Override port untuk e2e (hindari bentrok port lokal). */
  redirectPort?: number;
  /** Google Workspace broker (cd9e8a60a): diinject dari server-main. */
  googleSignIn?: GoogleSignIn;
}): Promise<HeadlessMcpOAuth> {
  const { dataDir, cipher, redirectPort, googleSignIn } = deps;

  const mcpOAuthStore = new McpOAuthStore(join(dataDir, MCP_OAUTH_FILE), cipher);
  const mcpOAuthLoadError = await Effect.runPromise(mcpOAuthStore.load());
  if (mcpOAuthLoadError)
    logger.warn(`OpenBot could not read the MCP sign-in file (${mcpOAuthLoadError.name}). It was left unchanged.`);

  const mcpOAuthProxySettings = new McpOAuthProxySettingsFile(join(dataDir, MCP_OAUTH_PROXY_FILE), cipher);
  const mcpOAuthProxyLoadError = await Effect.runPromise(mcpOAuthProxySettings.load());
  if (mcpOAuthProxyLoadError)
    logger.warn(
      `OpenBot could not read the MCP sign-in proxy file (${mcpOAuthProxyLoadError.name}). A new port is used.`,
    );

  // NAS tidak punya browser OS untuk membuka URL. Jalur relay memakai
  // `openPage` dari HostSignInPages (URL halaman sign-in) dan jalur lokal
  // tanpa opener tidak pernah dipanggil dari APK; no-op + log agar tidak
  // hilang diam-diam.
  const openExternal = (url: string): Promise<void> => {
    logger.warn(`Headless MCP sign-in has no browser to open: ${url}`);
    return Promise.resolve();
  };

  let mcpOAuthAuthority: McpOAuth | null = null;
  const translate = translateFor("en");
  const language = { locale: "en" as const, translate };

  let redirectServer: Awaited<ReturnType<typeof startMcpOAuthRedirectServer>> | null = null;
  try {
    redirectServer = await startMcpOAuthRedirectServer({
      language,
      preferredPort: redirectPort ?? MCP_OAUTH_REDIRECT_PORT,
      deliver: (state, code) => mcpOAuthAuthority?.receiveAuthorizationCode(state, code) ?? false,
      relayRefusal: (state) => {
        mcpOAuthAuthority?.refuseAuthorization(state);
      },
    });
  } catch (error) {
    logger.warn(
      "OpenBot could not listen for MCP sign-ins on this machine, so the openbot:// link is used instead. Servers that refuse it cannot be signed in to:",
      error instanceof Error ? error.stack : String(error),
    );
    redirectServer = null;
  }

  const mcpOAuth = new McpOAuth({
    storage: mcpOAuthStore,
    openExternal,
    redirectUrl: redirectServer?.redirectUrl ?? MCP_OAUTH_REDIRECT_URL,
    logger: createOpenBotLogger("mcp-oauth"),
    ...(googleSignIn ? { googleSignIn } : {}),
  });
  mcpOAuthAuthority = mcpOAuth;

  return {
    mcpOAuth,
    mcpOAuthProxySettings,
    close: async () => {
      await Promise.allSettled([
        Effect.runPromise(mcpOAuth.close()).catch(() => undefined),
        redirectServer?.close().catch(() => undefined) ?? Promise.resolve(),
      ]);
    },
  };
}

export interface HeadlessSignInRelayDependencies {
  services: AgentService;
  browser: BrowserHost;
  /** Instance yang sama dengan buildHeadlessMcpServices (desktop berbagi satu). */
  mcpSignIns: McpHostSignIns;
  mcpOAuth: McpOAuth;
  teamStore: TeamStore;
}

export interface HeadlessSignInRelay {
  signInRelay: SignInRelayHost;
  providerHostSignIns: ProviderHostSignIns;
  providerAccounts: ProviderAccountsHost;
  close: () => Promise<void>;
}

export function buildHeadlessSignInRelay(deps: HeadlessSignInRelayDependencies): HeadlessSignInRelay {
  const { services, browser, mcpSignIns, mcpOAuth, teamStore } = deps;

  const providerSignIns = new ProviderHostSignIns({ service: services, browser });
  const providerAccountsHost = new ProviderAccountsHost({ service: services, browser });

  const signInRelayHost = new SignInRelayHost({
    mcp: mcpSignIns,
    providers: providerSignIns,
    accounts: providerAccountsHost,
    receiveMcpGrant: (state, code) => mcpOAuth.receiveAuthorizationCode(state, code),
    receiveMcpRefusal: (state) => mcpOAuth.refuseAuthorization(state),
    cancelMcpSignInPage: (state) => mcpOAuth.cancelSignInPage(state),
    printedLink: (agentId, url) =>
      agentPrintedLink(
        services.searchConversationMessages(url, agentId, undefined, 20).results.map(({ message }) => message),
        url,
        Date.now(),
      ),
    // Headless tidak punya localServerChild: semua sesi yang lewat Team API
    // di NAS adalah sesi host lokal. Verifikasi cukup sesi owner tersimpan.
    atHost: (sessionId) => teamStore.isStoredOwnerSession(sessionId),
  });

  return {
    signInRelay: signInRelayHost,
    providerHostSignIns: providerSignIns,
    providerAccounts: providerAccountsHost,
    close: async () => {
      await Promise.allSettled([
        Effect.runPromise(providerSignIns.close()).catch(() => undefined),
        Effect.runPromise(providerAccountsHost.close()).catch(() => undefined),
      ]);
    },
  };
}
