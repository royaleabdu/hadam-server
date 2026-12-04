function makeProxy(name: string, invoke?: (...args: unknown[]) => unknown): unknown {
  const target = invoke ?? ((): unknown => makeProxy(`${name}()`));
  return new Proxy(target, {
    get(_target, property) {
      if (property === Symbol.toPrimitive) return () => "";
      if (property === "then") return undefined;
      return makeProxy(`${name}.${String(property)}`);
    },
    apply() {
      return makeProxy(`${name}()`);
    },
    construct() {
      return makeProxy(`new ${name}`);
    },
  });
}

export const app = makeProxy("app");
export const net = makeProxy("net");
export const safeStorage = makeProxy("safeStorage");
export const session = makeProxy("session");
export const ipcMain = makeProxy("ipcMain");
export const ipcRenderer = makeProxy("ipcRenderer");
export const webContents = makeProxy("webContents");
export const BrowserWindow = makeProxy("BrowserWindow");
export const BaseWindow = makeProxy("BaseWindow");
export const WebContentsView = makeProxy("WebContentsView");
export const MessageChannelMain = makeProxy("MessageChannelMain");
export const MessagePortMain = makeProxy("MessagePortMain");
export const utilityProcess = makeProxy("utilityProcess");
export const dialog = makeProxy("dialog");
export const shell = makeProxy("shell");
export const Menu = makeProxy("Menu");
export const MenuItem = makeProxy("MenuItem");
export const Tray = makeProxy("Tray");
export const nativeImage = makeProxy("nativeImage");
export const nativeTheme = makeProxy("nativeTheme");
export const protocol = makeProxy("protocol");
export const clipboard = makeProxy("clipboard");
export const globalShortcut = makeProxy("globalShortcut");
export const systemPreferences = makeProxy("systemPreferences");
export const screen = makeProxy("screen");
export const powerMonitor = makeProxy("powerMonitor");
export const crashReporter = makeProxy("crashReporter");
export const TouchBar = makeProxy("TouchBar");
export const Notification = makeProxy("Notification");
export const powerSaveBlocker = makeProxy("powerSaveBlocker");
export const autoUpdater = makeProxy("autoUpdater");
export const contentTracing = makeProxy("contentTracing");
export const desktopCapturer = makeProxy("desktopCapturer");
export const inAppPurchase = makeProxy("inAppPurchase");

export default makeProxy("electron");