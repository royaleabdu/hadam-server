// F1/F2 (opsi B): HeadlessBrowserHost — implementasi AgentBrowserHost via Playwright/Chromium.
// F1: open, list_tabs, status, snapshot, close_tab + event.
// F2: navigate, click, type, press, hover, scroll, select_option, set_checked, wait_for,
//     evaluate, run_script (subset), screenshot.
// Snapshot berbasis DOM (bukan accessibility) agar selalu ada teks + elemen dengan ref
// yang bisa dipakai aksi (data-hadam-ref). Playwright global (PLAYWRIGHT_GLOBAL); tipe
// longgar (any) agar typecheck lokal tak butuh modul Playwright.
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
const CHROME_ARGS = ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"];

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

  listTabs(): BrowserTab[] {
    return [...this.#tabs.values()].map((tab) => {
      let title = "";
      let url = "";
      try {
        url = tab.page.url();
        title = url ? tab.page.title() : "";
      } catch {
        // page closing
      }
      return {
        id: tab.id,
        title,
        url,
        loading: false,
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
    return Effect.fail(browserFailure(new Error("File upload is not available in headless browser (F2).")));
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

  async #collectElements(tab: HeadlessTab): Promise<any[]> {
    // Ambil elemen via API locator Playwright (andal), bukan page.evaluate string.
    const SELECTOR =
      'a,button,input,textarea,select,summary,[role="button"],[role="link"],[role="textbox"],' +
      '[role="checkbox"],[role="radio"],[role="menuitem"],[role="option"],[role="tab"],[tabindex],' +
      "h1,h2,h3,h4,h5,h6";
    const elements: any[] = [];
    try {
      const locator = tab.page.locator(SELECTOR);
      const rawCount = await locator.count();
      const count = Math.min(rawCount, 150);
      if (process.env.HADAM_BROWSER_DEBUG === "true")
        console.error(`[browser-debug] selector count=${rawCount} (capped ${count})`);
      for (let i = 0; i < count; i += 1) {
        try {
          const el = locator.nth(i);
          let box: any = null;
          try {
            box = await el.boundingBox();
          } catch {
            box = null;
          }
          const ref = `e${elements.length + 1}`;
          await el.setAttribute("data-hadam-ref", ref).catch(() => undefined);
          const roleAttr = await el.getAttribute("role").catch(() => null);
          const role = roleAttr || "node";
          let name =
            (await el.getAttribute("aria-label").catch(() => null)) ||
            (await el.getAttribute("placeholder").catch(() => null)) ||
            "";
          if (!name) name = ((await el.textContent().catch(() => "")) || "").trim().slice(0, 300);
          let value: string | null = null;
          // M-14: jangan pernah kirim nilai input password ke snapshot/model.
          // (inputValue pada input type=password mengembalikan teks asli.)
          const inputType = (await el.getAttribute("type").catch(() => null))?.toLowerCase() ?? null;
          if (inputType !== "password") {
            try {
              value = await el.inputValue();
            } catch {
              value = null;
            }
          }
          const disabled = (await el.getAttribute("disabled").catch(() => null)) !== null;
          const checked = (await el.getAttribute("checked").catch(() => null)) !== null;
          const states: string[] = [];
          if (disabled) states.push("disabled");
          if (checked) states.push("checked");
          elements.push({
            ref,
            role,
            name: name.slice(0, 300),
            description: "",
            tag: "node",
            value,
            states,
            disabled,
            bounds: box
              ? { x: Math.round(box.x), y: Math.round(box.y), width: Math.round(box.width), height: Math.round(box.height) }
              : null,
            frame: null,
          });
        } catch (error) {
          if (process.env.HADAM_BROWSER_DEBUG === "true")
            console.error(`[browser-debug] element ${i} failed: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
      if (process.env.HADAM_BROWSER_DEBUG === "true")
        console.error(`[browser-debug] collected elements=${elements.length}`);
    } catch {
      // elements best-effort
    }
    return elements;
  }

  async #buildSnapshot(tab: HeadlessTab): Promise<BrowserSnapshot> {
    // Settle: tunggu jaringan tenang + jeda singkat agar SPA selesai render.
    try {
      await tab.page.waitForLoadState("networkidle", { timeout: 5_000 });
    } catch {
      // ignore
    }
    await tab.page.waitForTimeout(400).catch(() => undefined);
    let text = "";
    // Teks via evaluate string sederhana (terbukti andal di runtime bun).
    try {
      const got = await tab.page.evaluate("document.body ? document.body.innerText : ''");
      if (typeof got === "string") text = got;
    } catch {
      // page may be navigating
    }
    const elements = await this.#collectElements(tab);
    const truncated = text.length > SNAPSHOT_TEXT_LIMIT;
    if (truncated) text = text.slice(0, SNAPSHOT_TEXT_LIMIT);
    let title = "";
    let url = "";
    try {
      title = await tab.page.title();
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

  #locator(tab: HeadlessTab, target: any): any {
    if (!target || typeof target !== "object") return tab.page.locator("body");
    const nth = typeof target.nth === "number" ? target.nth : 0;
    let locator: any;
    switch (target.kind) {
      case "ref":
        locator = tab.page.locator(`[data-hadam-ref="${String(target.ref).replace(/"/g, '\\"')}"]`);
        break;
      case "css":
        locator = tab.page.locator(String(target.selector));
        break;
      case "role":
        locator = tab.page.getByRole(String(target.role), {
          ...(target.name ? { name: String(target.name) } : {}),
          ...(target.exact ? { exact: true } : {}),
        });
        break;
      case "text":
        locator = tab.page.getByText(String(target.text), { ...(target.exact ? { exact: true } : {}) });
        break;
      default:
        locator = tab.page.locator("body");
    }
    return nth > 0 ? locator.nth(nth) : locator.first();
  }

  async #openTab(url: string, ownerThreadId: string | null, ownerAgentId: string | null): Promise<HeadlessTab> {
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
    const tab: HeadlessTab = { id: randomUUID(), page, ownerThreadId, ownerAgentId, revision: 0 };
    this.#tabs.set(tab.id, tab);
    this.#activeTabId = tab.id;
    this.#emitChange();
    return tab;
  }

  async #runScript(tab: HeadlessTab, source: string, timeoutMs: number): Promise<unknown> {
    const helpers: Record<string, (a: any, b?: any, c?: any) => Promise<any>> = {
      navigate: async (url: any) => {
        await tab.page.goto(String(url), { waitUntil: "load", timeout: timeoutMs });
        return undefined;
      },
      click: async (target: any, options?: any) => {
        const loc = this.#locator(tab, target);
        if (options?.button) await loc.click({ button: options.button });
        else await loc.click();
        return undefined;
      },
      type: async (target: any, text: any) => {
        const loc = target ? this.#locator(tab, target) : tab.page;
        await loc.type(String(text));
        return undefined;
      },
      press: async (key: any, target?: any) => {
        if (target) await this.#locator(tab, target).press(String(key));
        else await tab.page.keyboard.press(String(key));
        return undefined;
      },
      hover: async (target: any) => {
        await this.#locator(tab, target).hover();
        return undefined;
      },
      scroll: async (deltaY: any, target?: any) => {
        await (target ? this.#locator(tab, target) : tab.page).evaluate((el: any, dy: number) => {
          const node = el === document ? document.scrollingElement : el;
          if (node) node.scrollTop += dy;
        }, Number(deltaY) || 0);
        return undefined;
      },
      selectOption: async (target: any, values: any) => {
        await this.#locator(tab, target).selectOption(values);
        return undefined;
      },
      setChecked: async (target: any, checked: any) => {
        await this.#locator(tab, target).setChecked(Boolean(checked));
        return undefined;
      },
      waitFor: async (arg: any) => {
        if (typeof arg === "function") await tab.page.waitForFunction(arg, undefined, { timeout: timeoutMs });
        else await tab.page.getByText(String(arg)).first().waitFor({ timeout: timeoutMs });
        return undefined;
      },
      sleep: async (ms: any) => {
        await tab.page.waitForTimeout(Number(ms) || 0);
        return undefined;
      },
      evaluate: async (expr: any) =>
        typeof expr === "function" ? tab.page.evaluate(expr) : tab.page.evaluate(expr),
      snapshot: async () => this.#buildSnapshot(tab),
    };
    const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
    const fn = new AsyncFunction(
      ...Object.keys(helpers),
      `"use strict";\n${source}`,
    );
    return fn(...Object.values(helpers));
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
      const tabId = typeof args.tabId === "string" ? args.tabId : undefined;
      const tab = tabId ? self.#tabs.get(tabId) : undefined;
      const withSnapshot = args.snapshot === true;
      const buildSnapshot = (target: HeadlessTab): Effect.Effect<BrowserSnapshot, BrowserOperationError> =>
        Effect.tryPromise({ try: () => self.#buildSnapshot(target), catch: browserFailure });
      const snapshotOrStatus = (status: unknown): Effect.Effect<DynamicToolResult, BrowserOperationError> =>
        withSnapshot && tab
          ? Effect.map(buildSnapshot(tab), (snapshot) => textResult(snapshot))
          : Effect.succeed(textResult(status));

      switch (call.tool) {
        case "open": {
          const opened = yield* Effect.tryPromise({
            try: () => self.#openTab(String(args.url), params.threadId, params.ownerAgentId ?? null),
            catch: browserFailure,
          });
          return textResult(yield* buildSnapshot(opened));
        }
        case "list_tabs":
          return textResult({ tabs: self.listTabs(), activeTabId: self.#activeTabId });
        case "status":
          return textResult({ tabs: self.listTabs(), control: self.getControlState() });
        case "close_tab": {
          const id = String(args.tabId);
          yield* self.close(id);
          return textResult({ tabId: id, closed: true });
        }
        case "snapshot": {
          if (!tab) return failResult(new Error("Browser tab not found."));
          tab.revision += 1;
          return textResult(yield* buildSnapshot(tab));
        }
        case "navigate": {
          if (!tab) return failResult(new Error("Browser tab not found."));
          const direction = args.direction;
          yield* Effect.tryPromise({
            try: async () => {
              if (direction === "back") await tab.page.goBack({ timeout: 30_000 }).catch(() => undefined);
              else if (direction === "forward") await tab.page.goForward({ timeout: 30_000 }).catch(() => undefined);
              else if (direction === "reload") await tab.page.reload({ timeout: 30_000 }).catch(() => undefined);
              else if (typeof args.url === "string") await tab.page.goto(args.url, { waitUntil: "load", timeout: 30_000 });
            },
            catch: browserFailure,
          });
          tab.revision += 1;
          return textResult(yield* buildSnapshot(tab));
        }
        case "click": {
          if (!tab) return failResult(new Error("Browser tab not found."));
          yield* Effect.tryPromise({
            try: () => self.#locator(tab, args.target).click(),
            catch: browserFailure,
          });
          return yield* snapshotOrStatus({ tabId: tab.id, clicked: true });
        }
        case "type": {
          if (!tab) return failResult(new Error("Browser tab not found."));
          yield* Effect.tryPromise({
            try: async () => {
              const loc = args.target ? self.#locator(tab, args.target) : tab.page;
              if (args.mode === "append") await loc.type(String(args.text));
              else {
                await loc.fill?.(String(args.text));
                if (args.submit) await tab.page.keyboard.press("Enter");
              }
            },
            catch: browserFailure,
          });
          return yield* snapshotOrStatus({ tabId: tab.id, typed: true });
        }
        case "press": {
          if (!tab) return failResult(new Error("Browser tab not found."));
          yield* Effect.tryPromise({
            try: () =>
              args.target ? self.#locator(tab, args.target).press(String(args.key)) : tab.page.keyboard.press(String(args.key)),
            catch: browserFailure,
          });
          return yield* snapshotOrStatus({ tabId: tab.id, pressed: true });
        }
        case "hover": {
          if (!tab) return failResult(new Error("Browser tab not found."));
          yield* Effect.tryPromise({ try: () => self.#locator(tab, args.target).hover(), catch: browserFailure });
          return yield* snapshotOrStatus({ tabId: tab.id, hovered: true });
        }
        case "scroll": {
          if (!tab) return failResult(new Error("Browser tab not found."));
          yield* Effect.tryPromise({
            try: async () => {
              const dy = Number(args.deltaY) || 0;
              const dx = Number(args.deltaX) || 0;
              if (args.target) await self.#locator(tab, args.target).evaluate((el: any, p: any) => { el.scrollTop += p.dy; el.scrollLeft += p.dx; }, { dx, dy });
              else await tab.page.mouse.wheel(dx, dy);
            },
            catch: browserFailure,
          });
          return yield* snapshotOrStatus({ tabId: tab.id, scrolled: true });
        }
        case "select_option": {
          if (!tab) return failResult(new Error("Browser tab not found."));
          yield* Effect.tryPromise({
            try: () => self.#locator(tab, args.target).selectOption(args.values as string[]),
            catch: browserFailure,
          });
          return yield* snapshotOrStatus({ tabId: tab.id, selected: true });
        }
        case "set_checked": {
          if (!tab) return failResult(new Error("Browser tab not found."));
          yield* Effect.tryPromise({
            try: () => self.#locator(tab, args.target).setChecked(Boolean(args.checked)),
            catch: browserFailure,
          });
          return yield* snapshotOrStatus({ tabId: tab.id, checked: Boolean(args.checked) });
        }
        case "wait_for": {
          if (!tab) return failResult(new Error("Browser tab not found."));
          yield* Effect.tryPromise({
            try: async () => {
              if (typeof args.text === "string") await tab.page.getByText(args.text).first().waitFor({ timeout: 30_000 });
              else if (typeof args.url === "string") await tab.page.waitForURL(args.url, { timeout: 30_000 });
              else if (args.state === "domcontentloaded") await tab.page.waitForLoadState("domcontentloaded", { timeout: 30_000 });
              else await tab.page.waitForLoadState("load", { timeout: 30_000 });
            },
            catch: browserFailure,
          });
          tab.revision += 1;
          return textResult(yield* buildSnapshot(tab));
        }
        case "evaluate": {
          if (!tab) return failResult(new Error("Browser tab not found."));
          const value = yield* Effect.tryPromise({
            try: () =>
              args.awaitPromise
                ? tab.page.evaluate(new Function(`return (${String(args.expression)})`) as any)
                : tab.page.evaluate(String(args.expression)),
            catch: browserFailure,
          });
          return textResult({ value: value ?? null });
        }
        case "run_script": {
          if (!tab) return failResult(new Error("Browser tab not found."));
          const timeoutMs = typeof args.timeoutMs === "number" ? args.timeoutMs : 60_000;
          const result = yield* Effect.tryPromise({
            try: () => self.#runScript(tab, String(args.script), timeoutMs),
            catch: browserFailure,
          });
          const finalSnapshot = args.finalSnapshot ? yield* buildSnapshot(tab) : null;
          return textResult({ result: result ?? null, ...(finalSnapshot ? { snapshot: finalSnapshot } : {}) });
        }
        case "screenshot": {
          if (!tab) return failResult(new Error("Browser tab not found."));
          const buffer = (yield* Effect.tryPromise({
            try: () => (args.ref ? self.#locator(tab, { kind: "ref", ref: args.ref }).screenshot() : tab.page.screenshot()),
            catch: browserFailure,
          })) as Buffer;
          return { success: true, contentItems: [{ type: "inputImage", imageUrl: `data:image/png;base64,${buffer.toString("base64")}` }] };
        }
        default:
          return failResult(new Error(`The "${call.tool}" browser tool is not available in headless mode (F2).`));
      }
    });
  }

  // --- TeamApiBrowser surface (panel live view di app) ---
  // open/activate/navigate/loadUrl/reload/capturePreview/setVisible/isPrivate + no-op sisanya.
  open(
    url: string,
    ownerThreadId: string | null,
    ownerAgentId: string | null,
    _focus: boolean,
  ): Effect.Effect<BrowserTab, BrowserOperationError> {
    return Effect.gen({ self: this }, function* () {
      const tab = yield* Effect.tryPromise({
        try: () => this.#openTab(url, ownerThreadId, ownerAgentId),
        catch: browserFailure,
      });
      const found = this.listTabs().find((t) => t.id === tab.id);
      return found ?? ({ id: tab.id, title: "", url, loading: false, ownerThreadId, ownerAgentId } as BrowserTab);
    });
  }

  activate(tabId: string): Effect.Effect<void, BrowserOperationError> {
    return Effect.sync(() => {
      if (this.#tabs.has(tabId)) this.#activeTabId = tabId;
    });
  }

  navigate(tabId: string, direction: string): Effect.Effect<void, BrowserOperationError> {
    return Effect.tryPromise({
      try: async () => {
        const tab = this.#tabs.get(tabId);
        if (!tab) return;
        if (direction === "back") await tab.page.goBack({ timeout: 30_000 }).catch(() => undefined);
        else if (direction === "forward") await tab.page.goForward({ timeout: 30_000 }).catch(() => undefined);
      },
      catch: browserFailure,
    });
  }

  loadUrl(tabId: string, url: string): Effect.Effect<void, BrowserOperationError> {
    return Effect.tryPromise({
      try: async () => {
        const tab = this.#tabs.get(tabId);
        if (tab) await tab.page.goto(url, { waitUntil: "load", timeout: 30_000 }).catch(() => undefined);
      },
      catch: browserFailure,
    });
  }

  reload(tabId: string): Effect.Effect<void, BrowserOperationError> {
    return Effect.tryPromise({
      try: async () => {
        const tab = this.#tabs.get(tabId);
        if (tab) await tab.page.reload({ timeout: 30_000 }).catch(() => undefined);
      },
      catch: browserFailure,
    });
  }

  capturePreview(tabId: string): Effect.Effect<unknown, BrowserOperationError> {
    return Effect.succeed({ tabId, image: null });
  }

  setVisible(_input: { visible: boolean; bounds?: unknown }): Effect.Effect<void, BrowserOperationError> {
    return Effect.void;
  }

  isPrivate(_tabId: string): boolean {
    return false;
  }

  takeUserControl(_tabId: string, _holder: unknown): Effect.Effect<void, BrowserOperationError> {
    return Effect.void;
  }

  releaseUserControl(_tabId: string): void {}
  releaseUserControlHeldBy(_tabId: string): void {}
  releaseUserControlRefused(_tabId: string): void {}

  startTeach(_tabId: string, _holder: unknown): Effect.Effect<void, BrowserOperationError> {
    return Effect.void;
  }

  stopTeach(_tabId: string, _holder: unknown, _save: boolean): unknown[] {
    return [];
  }

  stop(tabId: string): Effect.Effect<void, BrowserOperationError> {
    return this.close(tabId);
  }

  answerPermission(_answer: unknown): Effect.Effect<void, BrowserOperationError> {
    return Effect.void;
  }

  importSignIn(_tabId: string, _cookies: unknown, _storage?: unknown): Effect.Effect<unknown, BrowserOperationError> {
    return Effect.succeed({ cookies: [] });
  }

  answerHttpSignIn(_answer: unknown): Effect.Effect<void, BrowserOperationError> {
    return Effect.void;
  }

  changeElementNotes(_change: unknown): Effect.Effect<void, BrowserOperationError> {
    return Effect.void;
  }

  takeElementNotes(_tabId: string): Effect.Effect<unknown, BrowserOperationError> {
    return Effect.succeed([]);
  }

  startView(..._args: unknown[]): Effect.Effect<unknown, BrowserOperationError> {
    return Effect.succeed(null);
  }

  dispatchViewInput(..._args: unknown[]): Effect.Effect<void, BrowserOperationError> {
    return Effect.void;
  }

  copyViewSelection(..._args: unknown[]): Effect.Effect<unknown, BrowserOperationError> {
    return Effect.succeed(null);
  }

  answerViewDialog(..._args: unknown[]): Effect.Effect<void, BrowserOperationError> {
    return Effect.void;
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