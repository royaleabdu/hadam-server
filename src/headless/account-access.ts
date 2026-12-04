import { join } from "node:path";
import { sourceText } from "@openbot/i18n/source";
import {
  CentralAuthManager,
  readCentralAuthApiUrl,
  readMobileConnectApiUrl,
} from "../main/central-auth-manager";
import type { CompanySignInBrowser } from "../main/company-sign-in-browser";
import { createHeadlessSecretStorage, SECRET_STORAGE_KEY_FILE } from "./secret-storage";

const CENTRAL_AUTH_FILE = "openbot-central-auth-v1.bin";

let secretStorage: ReturnType<typeof createHeadlessSecretStorage> | null = null;

function headlessSecretStorage(): ReturnType<typeof createHeadlessSecretStorage> {
  secretStorage ??= createHeadlessSecretStorage({
    keyPath: join(process.env.HADAM_DATA_DIR?.trim() || "/data", SECRET_STORAGE_KEY_FILE),
  });
  return secretStorage;
}

async function headlessFetch(input: string | URL | Request, init?: RequestInit): Promise<Response> {
  return fetch(input instanceof URL ? input.href : input, {
    ...init,
    credentials: "omit",
    cache: "no-store",
  });
}

export function headlessCentralAuthApiUrl(): string {
  return readCentralAuthApiUrl(process.env.OPENBOT_AUTH_API_URL, "https://api.openbot.run");
}

export function createHeadlessCentralAuthManager(options: {
  companySignInBrowser?: CompanySignInBrowser;
  confirmSessionAtStart: boolean;
}): CentralAuthManager {
  const apiUrl = headlessCentralAuthApiUrl();
  const storage = headlessSecretStorage();
  return new CentralAuthManager({
    apiUrl,
    mobileConnectApiUrl: readMobileConnectApiUrl(process.env.OPENBOT_MOBILE_AUTH_API_URL, apiUrl),
    storagePath: join(process.env.HADAM_DATA_DIR?.trim() || "/data", CENTRAL_AUTH_FILE),
    fetch: headlessFetch,
    ...storage.cipher(() => sourceText("error.app.macSecureStorageUnavailable")),
    keyringChanged: () => storage.madeKeyFile(),
    ...(options.companySignInBrowser ? { companySignInBrowser: options.companySignInBrowser } : {}),
    confirmSessionAtStart: options.confirmSessionAtStart,
  });
}

export const headlessSecretUnavailable = (): string => sourceText("error.app.macSecureStorageUnavailable");