// F1 (opsi B): HeadlessBrowserHost — implementasi AgentBrowserHost via Playwright/Chromium.
// F1 scope: open, list_tabs, status, snapshot, close_tab + event onChanged/onControlChanged/
// onDocumentChanged. Tool lain (click/type/dst) menyusul di F2; untuk sekarang balas
// success:false dengan catatan agar tak crash.
//
// Playwright di-install global di image (PLAYWRIGHT_GLOBAL). ESM tak pakai NODE_PATH,
// jadi createRequire menemukan modul global. Tipe Playwright sengaja longgar (any):
// spike/host tak mengimpor tipe Playwright saat typecheck lokal.
import { createRequire } from "node:module";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { Effect } from "effect";
import type { BrowserControlState, BrowserSnapshot, BrowserTab } from "@openbot/contracts/ipc";
import type { AgentBrowserHost } from "../backend/agent/turn-lifecycle";
import type { BrowserDynamicToolHooks } from "../backend/browser-tool-actions";
import { BrowserOperationError, browserFailure } from "../backend/browser-effects";
import { parseBrowserToolCall } from "../backend/browser-tools";
import type { DynamicToolCallParams, DynamicToolResult } from "../backend/protocol";

const globalRoot = process.env.PLAYWRIGHT_GLOBAL?.trim() || "/usr/local/lib/node_modules";
const require = createRequire(join(globalRoot, "noop.cjs"));
const { chromium } = require("playwright") as { chromium: any };

const DEFAULT_MAX_TABS = 2;
const DEFAULT_VIEWPORT = { width: 1280, height: 800 };
const SNAPSHOT_TEXT_LIMIT = 20_000;

interface HeadlessTab {
  id: string;
  page: any;
  ownerThreadId: string | null;
  ownerAgentId: string | null;
  revision: number;
}

export interface HeadlessBrowserOptions {
  maxTabs?: number;
  viewport?: { width: number; height: number };
}

function textResult(value: unknown): DynamicToolResult {
  return { success: true, contentItems: [{ type: "inputText", text: JSON.stringify(value) }] };
}

function failResult(error: unknown): DynamicToolResult {
  return {
    success: false,
    contentItems: [{ type: "inputText", text: error instanceof Error ? error.message : String(error) }],
  };
}

const CHROME_ARGS = ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"];

export class HeadlessBrowserHost implements AgentBrowserHost {
  readonly #maxTabs: number;
  readonly #viewport: { width: number; height: number };
  readonly #tabs = new Map<string, HeadlessTab>();
  readonly #changeListeners = new Set<(tabs: BrowserTab[], activeTabId: string | null) => void>();
  readonly #controlListeners = new Set<(state: BrowserControlState) => void>();
  readonly #documentListeners = new Set<(tabId: string, documentIds: ReadonlySet<string>) => void>();
  #browser: any = null;
  #context: any = null;
  #activeTabId: string | null = null;

  constructor(options: HeadlessBrowserOptions = {}) {
    this.#maxTabs = Math.max(1, options.maxTabs ?? DEFAULT_MAX_TABS);
    this.#viewport = options.viewport ?? DEFAULT_VIEWPORT;
  }

  async #ensureContext(): Promise<any> {
    if (this.#context) return this.#context;
    this.#browser = await chromium.launch({ headless: true, args: CHROME_ARGS });
    this.#context = await this.#browser.newContext({ viewport: this.#viewport });
    return this.#context;
  }

  #emitChange(): void {
    const tabs = this.listTabs();
    const active = this.#activeTabId;
    for (const listener of this.#changeListeners) listener(tabs, active);
  }

  #emitControl(): void {
    const state = this.getControlState();
    for (const listener of this.#controlListeners) listener(state);
  }

  listTabs(): BrowserTab[] {
    return [...this.#tabs.values()].map((tab) => {
      let title = "";
      let url = "";
      let loading = false;
      try {
        title = tab.page.url() ? tab.page.title() : "";
        url = tab.page.url();
        loading = tab.page.isClosed() ? false : Boolean((tab.page as any)._loadState);
      } catch {
        // page may be closing
      }
      return {
        id: tab.id,
        title,
        url,
        loading,
        ownerThreadId: tab.ownerThreadId,
        ownerAgentId: tab.ownerAgentId,
        canGoBack: false,
        canGoForward: false,
      } as BrowserTab;
    });
  }

  getControlState(): BrowserControlState {
    return { sessions: [] };
  }

  getDisplayState(): { tabs: BrowserTab[]; activeTabId: string | null } {
    return { tabs: this.listTabs(), activeTabId: this.#activeTabId };
  }

  toolCanUseTab(_params: DynamicToolCallParams, tabId: string): boolean {
    return this.#tabs.has(tabId);
  }

  beginTakeover(_tabId: string): Effect.Effect<boolean, BrowserOperationError> {
    return Effect.succeed(false);
  }

  endTakeover(_tabId: string, _completed?: boolean): void {}

  userControlTabFor(_params: DynamicToolCallParams): string | null {
    return null;
  }

  awaitUserControlRelease(_tabId: string): Effect.Effect<void> {
    return Effect.void;
  }

  resolveUploadTarget(
    _params: DynamicToolCallParams,
  ): Effect.Effect<{ inputId: string; documentId: string }, BrowserOperationError> {
    return Effect.fail(browserFailure(new Error("File upload is not available in headless browser (F1).")));
  }

  onChanged(listener: (tabs: BrowserTab[], activeTabId: string | null) => void): () => void {
    this.#changeListeners.add(listener);
    return () => this.#changeListeners.delete(listener);
  }

  onControlChanged(listener: (state: BrowserControlState) => void): () => void {
    this.#controlListeners.add(listener);
    return () => this.#controlListeners.delete(listener);
  }

  onDocumentChanged(listener: (tabId: string, documentIds: ReadonlySet<string>) => void): () => void {
    this.#documentListeners.add(listener);
    return () => this.#documentListeners.delete(listener);
  }

  clearControls(): void {}

  endControl(_threadId: string, _turnId: string): void {}

  shareTab(_tabId: string, _target: { agentId: string; threadId: string }): void {}

  unshareThread(_threadId: string): void {}

  agentTab(tabId: string, _agentId: string): { title: string; url: string } | null {
    const tab = this.#tabs.get(tabId);
    if (!tab) return null;
    try {
      return { title: tab.page.title(), url: tab.page.url() };
    } catch {
      return null;
    }
  }

  close(tabId: string): Effect.Effect<void, BrowserOperationError> {
    return Effect.tryPromise({
      try: async () => {
        const tab = this.#tabs.get(tabId);
        if (tab) {
          await tab.page.close().catch(() => undefined);
          this.#tabs.delete(tabId);
          if (this.#activeTabId === tabId) this.#activeTabId = this.#tabs.keys().next().value ?? null;
          this.#emitChange();
        }
      },
      catch: browserFailure,
    });
  }

  clearAgentSession(agentId: string): Effect.Effect<void, BrowserOperationError> {
    return Effect.tryPromise({
      try: async () => {
        for (const [id, tab] of [...this.#tabs.entries()]) {
          if (tab.ownerAgentId === agentId) {
            await tab.page.close().catch(() => undefined);
            this.#tabs.delete(id);
          }
        }
        if (this.#activeTabId && !this.#tabs.has(this.#activeTabId))
          this.#activeTabId = this.#tabs.keys().next().value ?? null;
        this.#emitChange();
      },
      catch: browserFailure,
    });
  }

  releaseIdleTabs(runningThreadIds: ReadonlySet<string>): Effect.Effect<void> {
    return Effect.sync(() => {
      for (const [id, tab] of [...this.#tabs.entries()]) {
        if (tab.ownerThreadId && !runningThreadIds.has(tab.ownerThreadId) && this.#tabs.size > 1) {
          void tab.page.close().catch(() => undefined);
          this.#tabs.delete(id);
        }
      }
      this.#emitChange();
    });
  }

  #buildSnapshot(tab: HeadlessTab): BrowserSnapshot {
    const elements: BrowserSnapshot["elements"] = [];
    const accessibility = tab.page.accessibility;
    const root = accessibility ? accessibility.snapshot({ interestingOnly: true }) : null;
    const flatten = (node: any): void => {
      if (!node) return;
      const ref = `e${elements.length + 1}`;
      const states: string[] = [];
      if (node.disabled) states.push("disabled");
      if (node.checked) states.push("checked");
      if (node.expanded) states.push("expanded");
      if (node.selected) states.push("selected");
      if (node.focused) states.push("focused");
      elements.push({
        ref,
        role: typeof node.role === "string" ? node.role : null,
        name: typeof node.name === "string" ? node.name : "",
        description: "",
        tag: typeof node.role === "string" ? node.role : "node",
        value: node.value !== undefined && node.value !== null ? String(node.value) : null,
        states,
        disabled: Boolean(node.disabled),
        bounds: null,
        frame: null,
      });
      for (const child of node.children ?? []) flatten(child);
    };
    flatten(root);

    let text = "";
    try {
      text = tab.page.evaluate(() => document.body?.innerText ?? "");
    } catch {
      text = "";
    }
    const truncated = text.length > SNAPSHOT_TEXT_LIMIT;
    if (truncated) text = text.slice(0, SNAPSHOT_TEXT_LIMIT);

    let title = "";
    let url = "";
    try {
      title = tab.page.title();
      url = tab.page.url();
    } catch {
      // ignore
    }
    return {
      tabId: tab.id,
      revision: tab.revision,
      title,
      url,
      loading: false,
      viewport: {
        mode: "custom",
        width: this.#viewport.width,
        height: this.#viewport.height,
        deviceScaleFactor: 1,
        preset: null,
      },
      text,
      elements,
      truncated,
      focus: null,
      diagnostics: [],
      actions: [],
    };
  }

  async #openTab(
    url: string,
    ownerThreadId: string | null,
    ownerAgentId: string | null,
  ): Promise<HeadlessTab> {
    if (this.#tabs.size >= this.#maxTabs) {
      const oldest = this.#tabs.keys().next().value as string | undefined;
      if (oldest) {
        await this.#tabs.get(oldest)?.page.close().catch(() => undefined);
        this.#tabs.delete(oldest);
      }
    }
    const context = await this.#ensureContext();
    const page = await context.newPage();
    await page.goto(url, { waitUntil: "load", timeout: 30_000 }).catch(() => undefined);
    const tab: HeadlessTab = {
      id: randomUUID(),
      page,
      ownerThreadId,
      ownerAgentId,
      revision: 0,
    };
    this.#tabs.set(tab.id, tab);
    this.#activeTabId = tab.id;
    this.#emitChange();
    return tab;
  }

  handleDynamicTool(
    params: DynamicToolCallParams,
    _hooks?: BrowserDynamicToolHooks,
  ): Effect.Effect<DynamicToolResult, BrowserOperationError> {
    return Effect.gen({ self: this }, function* () {
      const self = this;
      const call = yield* Effect.try({
        try: () => parseBrowserToolCall(params.tool, params.arguments),
        catch: browserFailure,
      });
      const args = call.args as Record<string, unknown>;
      switch (call.tool) {
        case "open": {
          const tab = yield* Effect.tryPromise({
            try: () => self.#openTab(String(args.url), params.threadId, params.ownerAgentId ?? null),
            catch: browserFailure,
          });
          const snapshot = self.#buildSnapshot(tab);
          return textResult(snapshot);
        }
        case "list_tabs":
          return textResult({ tabs: self.listTabs(), activeTabId: self.#activeTabId });
        case "status":
          return textResult({ tabs: self.listTabs(), control: self.getControlState() });
        case "close_tab": {
          const tabId = String(args.tabId);
          yield* self.close(tabId);
          return textResult({ tabId, closed: true });
        }
        case "snapshot": {
          const tab = self.#tabs.get(String(args.tabId));
          if (!tab) return failResult(new Error("Browser tab not found."));
          tab.revision += 1;
          return textResult(self.#buildSnapshot(tab));
        }
        default:
          return failResult(
            new Error(`The "${call.tool}" browser tool is not available yet in headless mode (F1).`),
          );
      }
    });
  }

  async dispose(): Promise<void> {
    for (const listener of this.#changeListeners) this.#changeListeners.delete(listener);
    for (const listener of this.#controlListeners) this.#controlListeners.delete(listener);
    for (const listener of this.#documentListeners) this.#documentListeners.delete(listener);
    await this.#context?.close?.().catch(() => undefined);
    await this.#browser?.close?.().catch(() => undefined);
    this.#context = null;
    this.#browser = null;
    this.#tabs.clear();
  }
}