declare module "electron" {
  export const app: any;
  export const net: any;
  export const safeStorage: any;
  export const session: any;
  export const ipcMain: any;
  export const ipcRenderer: any;
  export const webContents: any;
  export const BrowserWindow: any;
  export const BaseWindow: any;
  export const WebContentsView: any;
  export const MessageChannelMain: any;
  export const MessagePortMain: any;
  export const utilityProcess: any;
  export const dialog: any;
  export const shell: any;
  export const Menu: any;
  export const MenuItem: any;
  export const Tray: any;
  export const nativeImage: any;
  export const nativeTheme: any;
  export const protocol: any;
  export const clipboard: any;
  export const globalShortcut: any;
  export const systemPreferences: any;
  export const screen: any;
  export const powerMonitor: any;
  export const crashReporter: any;
  export const TouchBar: any;
  export const Notification: any;
  export const powerSaveBlocker: any;
  export const autoUpdater: any;
  export const contentTracing: any;
  export const desktopCapturer: any;
  export const inAppPurchase: any;
  export type BrowserWindow = any;
  export type BrowserWindowConstructorOptions = any;
  export type WebContents = any;
  export type WebContentsView = any;
  export type BaseWindow = any;
  export type WebContentsConstructorOptions = any;
  export type MessagePortMain = any;
  export type UtilityProcess = any;
  export type IpcMain = any;
  export type IpcRenderer = any;
  export type IpcMainEvent = any;
  export type IpcMainInvokeEvent = any;
  export type Session = any;
  export type Cookie = any;
  export type CookieDetails = any;
  export type KeyboardEvent = any;
  export type Input = any;
  export type Rectangle = any;
  export type Point = any;
  export type Size = any;
  export type Display = any;
  export type MenuItemConstructorOptions = any;
  export type NotificationConstructorOptions = any;
  export type OpenDialogOptions = any;
  export type SaveDialogOptions = any;
  export type WebPreferences = any;
  export type LoadURLOptions = any;
  export type ProcessMemoryInfo = any;
  export type GetProcessMemoryInfoReturnValue = any;
  export type NativeImage = any;
  export type Event = any;
  export type AuthInfo = any;
  export type AuthenticationResponseDetails = any;
  export type WebContentsWillFrameNavigateEventParams = any;
  export type App = any;
}

declare namespace Electron {
  type NativeImage = any;
  type WebContents = any;
  type BrowserWindow = any;
  type WebContentsView = any;
  type BaseWindow = any;
  type Event = any;
  type AuthInfo = any;
  type AuthenticationResponseDetails = any;
  type WebContentsWillFrameNavigateEventParams = any;
  type Rectangle = any;
  type Point = any;
  type Size = any;
  type Display = any;
  type KeyboardEvent = any;
  type Input = any;
  type IpcMainEvent = any;
  type IpcMainInvokeEvent = any;
  type WebPreferences = any;
  type Cookie = any;
  type CookieDetails = any;
  type MenuItemConstructorOptions = any;
  type NotificationConstructorOptions = any;
  type OpenDialogOptions = any;
  type SaveDialogOptions = any;
  type LoadURLOptions = any;
  type ProcessMemoryInfo = any;
  type App = any;
}

declare namespace NodeJS {
  interface Process {
    resourcesPath: string;
    getSystemVersion(): string;
  }
}