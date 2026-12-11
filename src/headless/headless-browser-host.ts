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
import {
  browserSignInCookieFitsHost,
  type BrowserSignInCookie,
} from "@openbot/contracts/team-protocol/browser-sign-in-v1";
import { isBrowserSignInOrigin, type BrowserSignInStorage } from "@openbot/contracts/team-protocol/browser-sign-in-storage-v1";
import type { PreparedBrowserSecret } from "../backend/browser-host";
import type { AgentBrowserHost } from "../backend/agent/turn-lifecycle";
import type { BrowserDynamicToolHooks } from "../backend/browser-tool-actions";
import { BrowserOperationError, browserFailure } from "../backend/browser-effects";
import { parseBrowserToolCall } from "../backend/browser-tools";
import type { DynamicToolCallParams, DynamicToolResult } from "../backend/protocol";

const globalRoot = process.env.PLAYWRIGHT_GLOBAL?.trim() || "/usr/local/lib/node_modules";
const require = createRequire(join(globalRoot, "noop.cjs"));
const { chromium } = require("playwright") as { chromium: any };

const DEFAULT_MAX_TABS = 8;
// F-048: tab yatim (thread owner selesai, page mati, atau tab panel tanpa
// thread) tidak boleh mengunci kuota selamanya. Reaper berkala menutup tab
// yang idle melewati TTL ini; di bawah tekanan tab limit, #evictFor juga
// mengusir tab yatim milik agen lain (LRU) sebelum menolak open baru.
const IDLE_TAB_TTL_MS = 15 * 60_000;
const IDLE_TAB_SWEEP_MS = 60_000;
const DEFAULT_VIEWPORT = { width: 1280, height: 800 };
const SNAPSHOT_TEXT_LIMIT = 20_000;
// 0.88 slice teks halaman besar: pola yang sama dengan desktop (CDP "control
// budget") — bila daftar elemen tak selesai dalam anggaran waktu snapshot,
// kembalikan teks halaman + catatan, bukan menunggu script halaman selesai
// (dulu: snapshot gagal total di halaman sangat besar lalu agent reload → gagal lagi).
export const SNAPSHOT_ELEMENTS_INCOMPLETE_NOTE =
  "The page is too large to list all of its elements in time, so this element list is incomplete. To use an element that is not in the list, use a css target, or read the part of the page that you need with evaluate.";
const SNAPSHOT_ELEMENTS_BUDGET_MS = 4_000;
const CHROME_ARGS = ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"];

// H-02: run_script menjalankan JavaScript agen di proses server (AsyncFunction)
// — permukaan berbahaya bila agen terinfeksi prompt. Default MATI; aktifkan
// hanya dengan env HADAM_BROWSER_RUN_SCRIPT=true (sadar risiko). Tool lain
// (termasuk evaluate di konteks halaman) tidak terpengaruh.
function runScriptEnabled(): boolean {
  return process.env.HADAM_BROWSER_RUN_SCRIPT?.trim().toLowerCase() === "true";
}

// Validator beku (provider-aware codec) memakai nama lama `ownerBotId` dan membatasi
// title/url. Shape publik tab headless HARUS memenuhi itu, kalau tidak route display
// throw "Invalid Team protocol v1 HTTP response" (teramati di log NAS 2026-12-09).
const TAB_TITLE_LIMIT = 2_000;
const TAB_URL_LIMIT = 8_192;
// Preview beku: dataUrl JPEG base64, width <= 960, height <= 600.
const PREVIEW_WIDTH = 960;
const PREVIEW_HEIGHT = 600;
const PREVIEW_QUALITY = 72;

interface HeadlessDialog {
  id: string;
  type: string;
  message: string;
  dialog: any;
}

interface HeadlessTab {
  id: string;
  page: any;
  ownerThreadId: string | null;
  ownerAgentId: string | null;
  revision: number;
  lastUsedAt: number;
  dialog: HeadlessDialog | null;
  lastTitle: string;
  lastUrl: string;
  /** Sesi privat Playwright; tab privat desktop memperoleh partisi tersendiri. */
  privateContext?: any;
}

export interface HeadlessBrowserOptions {
  maxTabs?: number;
  viewport?: { width: number; height: number };
  // F-048: TTL tab yatim untuk sweep berkala + eviction fallback. Default
  // produksi 15 menit (selaras desktop IDLE_TAB_SLEEP_MS); e2e men-inject
  // nilai kecil agar deterministik. TTL TIDAK berlaku untuk jalur eksplisit
  // releaseIdleTabs (argumen = bukti running-set dari DB).
  idleTabTtlMs?: number;
  idleSweepMs?: number;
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
  // F-048: reaper idle berkala (dipakai juga oleh releaseIdleTabs). Diatur di
  // constructor, dibersihkan di dispose().
  #idleSweep: ReturnType<typeof setInterval> | null = null;
  // F-048: thread yang sedang running, di-feed oleh releaseIdleTabs dari
  // MemoryHold (agent-service.readRunningTurnIds). null = belum pernah
  // di-feed (tidak diketahui) — tab ber-owner TIDAK dianggap yatim saat itu;
  // Set kosong = terbukti tidak ada thread running.
  #runningThreads: Set<string> | null = null;
  readonly #idleTabTtlMs: number;
  readonly #changeListeners = new Set<(tabs: BrowserTab[], activeTabId: string | null) => void>();
  readonly #controlListeners = new Set<(state: BrowserControlState) => void>();
  readonly #documentListeners = new Set<(tabId: string, documentIds: ReadonlySet<string>) => void>();
  #browser: any = null;
  #context: any = null;
  #activeTabId: string | null = null;

  constructor(options: HeadlessBrowserOptions = {}) {
    this.#maxTabs = Math.max(1, options.maxTabs ?? DEFAULT_MAX_TABS);
    this.#viewport = options.viewport ?? DEFAULT_VIEWPORT;
    this.#idleTabTtlMs = Math.max(0, options.idleTabTtlMs ?? IDLE_TAB_TTL_MS);
    // F-048: sweep idle berkala agar tab yatim tidak menumpuk sampai kuota
    // penuh. Timer di-unref supaya tidak menahan loop proses.
    this.#idleSweep = setInterval(() => {
      void this.#sweepIdleTabs().catch(() => undefined);
    }, Math.max(1, options.idleSweepMs ?? IDLE_TAB_SWEEP_MS));
    this.#idleSweep.unref();
  }

  // Satu launch bersama untuk semua caller. Tanpa penguncian ini, dua panggilan
  // bersamaan sama-sama melihat #context null, men-launch dua browser, lalu saling
  // menimpa — browser yang kalah ditutup saat masih dipakai ("Target page, context
  // or browser has been closed" di log NAS tepat setelah restart).
  #launching: Promise<any> | null = null;

  async #ensureContext(): Promise<any> {
    if (this.#context) return this.#context;
    this.#launching ??= (async () => {
      this.#browser = await chromium.launch({ headless: true, args: CHROME_ARGS });
      this.#context = await this.#browser.newContext({ viewport: this.#viewport });
      return this.#context;
    })().finally(() => {
      this.#launching = null;
    });
    return this.#launching;
  }

  #emitChange(): void {
    const tabs = this.listTabs();
    const active = this.#activeTabId;
    for (const listener of this.#changeListeners) listener(tabs, active);
  }

  listTabs(): BrowserTab[] {
    return [...this.#tabs.values()].map((tab) => this.#publicTab(tab));
  }

  // Shape publik harus lolos validator beku: ownerBotId (bukan hanya ownerAgentId),
  // title/url terbatas, loading boolean. Field tambahan (ownerAgentId, canGoBack, ...)
  // aman: codec memproyeksikan ke kunci yang dikenal.
  #publicTab(tab: HeadlessTab): BrowserTab {
    // page.title() di Playwright itu async — memanggilnya sinkron di sini selalu
    // mengembalikan Promise (bukan string) sehingga title jatuh ke "New tab".
    // Pakai title/url terakhir yang tercatat saat snapshot/open/navigation.
    let url = tab.lastUrl;
    try {
      const current = tab.page.url();
      if (typeof current === "string" && current.length > 0) url = current;
    } catch {
      // page closing — pakai nilai terakhir yang diketahui
    }
    const title = tab.lastTitle.length > 0 ? tab.lastTitle : "New tab";
    return {
      id: tab.id,
      title: title.slice(0, TAB_TITLE_LIMIT),
      url: typeof url === "string" ? url.slice(0, TAB_URL_LIMIT) : "",
      loading: false,
      ownerThreadId: tab.ownerThreadId,
      ownerAgentId: tab.ownerAgentId,
      // Nama lama di wire beku; tanpa ini GET /v1/browser/display selalu 500.
      ownerBotId: tab.ownerAgentId,
      canGoBack: false,
      canGoForward: false,
    } as BrowserTab & { ownerBotId: string | null };
  }

  getControlState(): BrowserControlState {
    return { sessions: [] };
  }

  getDisplayState(): { tabs: BrowserTab[]; activeTabId: string | null } {
    return { tabs: this.listTabs(), activeTabId: this.#activeTabId };
  }

  // Pola desktop BrowserHost.#canUseToolTab: cocokkan thread dulu, lalu agent.
  // Versi lama hanya `has(tabId)` — bot lain bisa memakai tab siapa pun dan tab-nya
  // bisa tergusur diam-diam; itu sebab utama model menyerah ke curl.
  toolCanUseTab(params: DynamicToolCallParams, tabId: string): boolean {
    const tab = this.#tabs.get(tabId);
    if (!tab) return false;
    const ownerAgentId = params.ownerAgentId ?? null;
    if (tab.ownerThreadId !== null && tab.ownerThreadId === params.threadId)
      return tab.ownerAgentId === null || tab.ownerAgentId === ownerAgentId;
    if (tab.ownerAgentId === null) return true;
    if (tab.ownerAgentId !== ownerAgentId) return false;
    return true;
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

  agentTab(tabId: string, agentId: string): { title: string; url: string } | null {
    const tab = this.#tabs.get(tabId);
    if (!tab) return null;
    if (tab.ownerAgentId !== null && tab.ownerAgentId !== agentId) return null;
    let url = tab.lastUrl;
    try {
      const current = tab.page.url();
      if (typeof current === "string" && current.length > 0) url = current;
    } catch {
      return null;
    }
    return { title: tab.lastTitle, url };
  }

  close(tabId: string): Effect.Effect<void, BrowserOperationError> {
    return Effect.tryPromise({
      try: async () => {
        const tab = this.#tabs.get(tabId);
        if (tab) {
          await tab.page.close().catch(() => undefined);
          const privateContext = tab.privateContext;
          this.#tabs.delete(tabId);
          if (this.#activeTabId === tabId) this.#activeTabId = this.#tabs.keys().next().value ?? null;
          this.#emitChange();
          // Konteks privat hanya dipakai tab ini; tutup setelah tab terakhir
          // dalam konteks itu pergi (semantik partisi desktop).
          if (privateContext && ![...this.#tabs.values()].some((entry) => entry.privateContext === privateContext))
            await privateContext.close().catch(() => undefined);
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
    return Effect.tryPromise({
      try: async () => {
        // F-048: running-set dari DB (readRunningTurnIds) adalah bukti kuat
        // sebuah thread sedang tidak berjalan — tab miliknya boleh ditutup
        // langsung TANPA syarat TTL (perilaku lama jalur ini, kini juga
        // mencakup tab tanpa owner thread). Sweep berkala di constructor
        // menangani kasus umum tanpa tekanan memori dengan syarat TTL.
        this.#runningThreads = new Set(runningThreadIds);
        this.#pruneClosedPages();
        for (const tab of [...this.#tabs.values()]) {
          if (this.#tabs.size <= 1) break;
          const orphan =
            tab.ownerThreadId === null || !runningThreadIds.has(tab.ownerThreadId);
          if (orphan) await this.#forgetTab(tab.id);
        }
      },
      catch: browserFailure,
    }) as Effect.Effect<void>;
  }

  // F-048: tab yatim untuk SWEEP BERKALA = page sudah mati, atau thread
  // owner-nya jelas tidak running (running set diketahui dari
  // releaseIdleTabs) dan sudah idle melewati TTL, atau tab tanpa owner
  // thread yang sudah idle melewati TTL. Tab baru-baru dipakai tidak
  // pernah yatim di jalur ini.
  #isOrphan(tab: HeadlessTab, now: number): boolean {
    if (this.#pageClosed(tab)) return true;
    if (now - tab.lastUsedAt < this.#idleTabTtlMs) return false;
    if (tab.ownerThreadId !== null) return this.#runningThreads !== null && !this.#runningThreads.has(tab.ownerThreadId);
    return true;
  }

  #pageClosed(tab: HeadlessTab): boolean {
    try {
      return typeof tab.page.isClosed === "function" && tab.page.isClosed();
    } catch {
      return true;
    }
  }

  // Hapus satu tab dari registry + page + konteks privat bila terakhir.
  // Dipakai reaper, eviction, dan listener page close — idempoten.
  async #forgetTab(tabId: string): Promise<void> {
    const tab = this.#tabs.get(tabId);
    if (!tab) return;
    this.#tabs.delete(tabId);
    if (this.#activeTabId === tabId) this.#activeTabId = this.#tabs.keys().next().value ?? null;
    await tab.page.close().catch(() => undefined);
    const privateContext = tab.privateContext;
    if (privateContext && ![...this.#tabs.values()].some((entry) => entry.privateContext === privateContext))
      await privateContext.close().catch(() => undefined);
    this.#emitChange();
  }

  // Buang tab yang page-nya sudah mati (window.close/crash) dari registry.
  // Dipanggil sebelum quota check agar zombie tidak menghabiskan slot.
  #pruneClosedPages(): void {
    let removed = false;
    for (const [id, tab] of [...this.#tabs.entries()]) {
      if (this.#pageClosed(tab)) {
        this.#tabs.delete(id);
        if (this.#activeTabId === id) this.#activeTabId = this.#tabs.keys().next().value ?? null;
        removed = true;
      }
    }
    if (removed) this.#emitChange();
  }

  // Reaper berkala: tutup tab yatim yang idle melewati TTL instance.
  // Menyisakan minimal 1 tab agar panel tidak kosong mendadak.
  async #sweepIdleTabs(): Promise<void> {
    this.#pruneClosedPages();
    const now = Date.now();
    for (const tab of [...this.#tabs.values()]) {
      if (this.#tabs.size <= 1) break;
      if (this.#isOrphan(tab, now)) await this.#forgetTab(tab.id);
    }
  }

  async #collectElements(tab: HeadlessTab): Promise<any[]> {
    // Ambil elemen via SATU page.evaluate terstruktur (DOM API asli).
    //
    // Perbaikan: versi locator (.boundingBox/.getAttribute/.inputValue/...)
    // mengasumsikan method locator Playwright yang TIDAK ADA di build container
    // (playwright 1.49.1): `el.setAttribute(...)` throw sinkron sebelum `.catch()`
    // sempat menempel, sehingga SETIAP elemen terbuang di catch per-elemen dan
    // snapshot selalu 0 elemen (teks tetap terbaca). evaluate terstruktur
    // memakai API DOM yang nyata di halaman; masking password dilakukan di sini.
    const SELECTOR =
      'a,button,input,textarea,select,summary,[role="button"],[role="link"],[role="textbox"],' +
      '[role="checkbox"],[role="radio"],[role="menuitem"],[role="option"],[role="tab"],[tabindex],' +
      "h1,h2,h3,h4,h5,h6";
    try {
      const collected = (await tab.page.evaluate(
        `(() => {
          const selector = ${JSON.stringify(SELECTOR)};
          const nodes = Array.from(document.querySelectorAll(selector)).slice(0, 150);
          return nodes.map((el, index) => {
            const ref = "e" + (index + 1);
            try { el.setAttribute("data-hadam-ref", ref); } catch {}
            const role = el.getAttribute("role") || "node";
            let name = el.getAttribute("aria-label") || el.getAttribute("placeholder") || "";
            if (!name) name = (el.textContent || "").trim().slice(0, 300);
            // M-14: JANGAN PERNAH kirim nilai input bertipe password ke snapshot/model.
            const type = (el.getAttribute("type") || "").toLowerCase();
            let value = null;
            if (type !== "password") {
              try { value = typeof el.value === "string" ? el.value : null; } catch { value = null; }
            }
            const disabled = el.hasAttribute("disabled");
            const checked = el.hasAttribute("checked");
            const states = [];
            if (disabled) states.push("disabled");
            if (checked) states.push("checked");
            let bounds = null;
            try {
              const rect = el.getBoundingClientRect();
              if (rect && (rect.width > 0 || rect.height > 0)) {
                bounds = { x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width), height: Math.round(rect.height) };
              }
            } catch {}
            return { ref, role, name: (name || "").slice(0, 300), description: "", tag: "node", value, states, disabled, bounds, frame: null };
          });
        })()`,
      )) as any[];
      const elements = Array.isArray(collected) ? collected : [];
      if (process.env.HADAM_BROWSER_DEBUG === "true")
        console.error(`[browser-debug] collected elements=${elements.length}`);
      return elements;
    } catch (error) {
      if (process.env.HADAM_BROWSER_DEBUG === "true")
        console.error(`[browser-debug] collectElements failed: ${error instanceof Error ? error.message : String(error)}`);
      return [];
    }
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
    // Anggaran elemen: halaman sangat besar (mis. chat panjang) membuat
    // querySelectorAll+serialization tak selesai sebelum evaluate timeout —
    // di desktop itu membuat seluruh snapshot gagal. Di sini: lewati elemen,
    // kembalikan teks + catatan incomplete (field baru 0.88), jangan gagal.
    let elements: Awaited<ReturnType<typeof this.#collectElements>> = [];
    let elementsNote: string | undefined;
    const collectPromise = this.#collectElements(tab);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const outcome = await Promise.race([
      collectPromise.then((value) => ({ kind: "done" as const, value })),
      new Promise<{ kind: "timeout" }>((resolve) => {
        timer = setTimeout(() => resolve({ kind: "timeout" }), SNAPSHOT_ELEMENTS_BUDGET_MS);
        timer.unref?.();
      }),
    ]);
    if (timer) clearTimeout(timer);
    if (outcome.kind === "done") elements = outcome.value;
    else {
      elementsNote = SNAPSHOT_ELEMENTS_INCOMPLETE_NOTE;
      collectPromise.catch(() => undefined);
    }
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
    tab.lastTitle = title;
    tab.lastUrl = url;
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
      ...(elementsNote === undefined ? {} : { elementsNote }),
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

  async #openTab(
    url: string,
    ownerThreadId: string | null,
    ownerAgentId: string | null,
    privateContext?: any,
  ): Promise<HeadlessTab> {
    // F-048: page mati (window.close/crash) jangan menghabiskan kuota.
    this.#pruneClosedPages();
    if (this.#tabs.size >= this.#maxTabs) await this.#evictFor(ownerAgentId);
    const context = privateContext ?? (await this.#ensureContext());
    const page = await context.newPage();
    const tab: HeadlessTab = {
      id: randomUUID(),
      page,
      ownerThreadId,
      ownerAgentId,
      revision: 0,
      lastUsedAt: Date.now(),
      dialog: null,
      lastTitle: "",
      lastUrl: url,
      ...(privateContext ? { privateContext } : {}),
    };
    // F-048: page yang ditutup situs (window.close) atau crash harus keluar
    // dari registry segera — dulu zombie-nya menghabiskan kuota selamanya.
    page.on("close", () => {
      void this.#forgetTab(tab.id).catch(() => undefined);
    });
    // Dialog halaman (alert/confirm/prompt): tangkap agar handle_dialog bisa menjawab.
    // Tanpa handler, Playwright auto-dismiss — situs kehilangan state-nya.
    page.on("dialog", (dialog: any) => {
      tab.dialog = {
        id: randomUUID(),
        type: String(dialog.type() ?? "alert"),
        message: String(dialog.message() ?? ""),
        dialog,
      };
    });
    this.#tabs.set(tab.id, tab);
    this.#activeTabId = tab.id;
    await page.goto(url, { waitUntil: "load", timeout: 30_000 }).catch(() => undefined);
    tab.lastUsedAt = Date.now();
    this.#emitChange();
    return tab;
  }

  // Eviction (F-048): urutan korban = tab agen sendiri/tab tanpa owner
  // (paling idle) -> tab YATIM agen lain (thread owner terbukti tidak
  // running melalui running-set DB + idle melewati TTL, atau page mati).
  // Dulu langkah kedua tidak ada: tab yatim agen lain yang menumpuk sampai
  // 8 membuat setiap open agen lain ditolak meski tidak ada yang aktif.
  // Tab yang baru-baru dipakai tidak pernah jadi korban langkah kedua, dan
  // tab ber-owner tidak dianggap yatim bila running-set belum diketahui.
  // Bila semua tab aktif, barulah gagal dengan pesan jelas.
  async #evictFor(ownerAgentId: string | null): Promise<void> {
    this.#pruneClosedPages();
    const now = Date.now();
    const byIdle = (a: HeadlessTab, b: HeadlessTab) => a.lastUsedAt - b.lastUsedAt;
    const all = [...this.#tabs.values()];
    const own = all.filter((tab) => tab.ownerAgentId === ownerAgentId || tab.ownerAgentId === null).sort(byIdle);
    const orphanOther = all
      .filter(
        (tab) =>
          tab.ownerAgentId !== ownerAgentId &&
          tab.ownerAgentId !== null &&
          this.#isOrphan(tab, now),
      )
      .sort(byIdle);
    const victim = own[0] ?? orphanOther[0];
    if (!victim)
      throw new Error(
        `Browser is at its tab limit (${this.#maxTabs}) and every tab is in use by a running agent. Close a tab with close_tab first, or open fewer pages at once.`,
      );
    await this.#forgetTab(victim.id);
  }

  #touch(tab: HeadlessTab): void {
    tab.lastUsedAt = Date.now();
  }

  // Self-check startup: launch context sekali supaya log langsung menunjukkan
  // "browser siap" atau alasan Chromium gagal, bukan kegagalan diam-diam saat tool dipanggil.
  async ready(): Promise<boolean> {
    try {
      await this.#ensureContext();
      console.error(`[browser] headless Chromium siap (maxTabs=${this.#maxTabs})`);
      return true;
    } catch (error) {
      console.error(
        `[browser] headless Chromium GAGAL start: ${error instanceof Error ? error.message : String(error)} — tool browser akan gagal sampai ini diperbaiki`,
      );
      return false;
    }
  }

  // Target untuk run_script: objek {kind,...} seperti skema tool, plus .nth(i).
  // Deskripsi tool menjanjikan role()/text()/css() dan .nth() — dulu tidak disediakan,
  // jadi script yang mengikuti dokumentasi selalu gagal di panggilan pertama.
  #scriptTarget(kind: string, fields: Record<string, unknown>): any {
    // Builder awal membawa METHOD nth(i); hasil .nth(i) adalah objek polos dengan
    // field nth ANGKA (yang dibaca #locator). Keduanya tidak boleh satu objek:
    // method yang menimpa field angka membuat locator selalu jatuh ke 0.
    const target: Record<string, unknown> = { kind, ...fields };
    (target as any).nth = (i: number) => ({ kind, ...fields, nth: i });
    return target;
  }

  async #runScript(tab: HeadlessTab, source: string, timeoutMs: number): Promise<{ result: unknown; log: string[] }> {
    const log: string[] = [];
    const helpers: Record<string, (a: any, b?: any, c?: any) => Promise<any>> = {
      log: async (...values: any[]) => {
        if (log.length < 100)
          log.push(
            values
              .map((value) => {
                try {
                  return typeof value === "string" ? value : JSON.stringify(value) ?? String(value);
                } catch {
                  return String(value);
                }
              })
              .join(" ")
              .slice(0, 8_000),
          );
        return undefined;
      },
      // role/text/css SINKRON mengembalikan objek target (bukan Promise) agar
      // `text('Delete').nth(1)` dari dokumentasi bekerja tanpa await perantara.
      role: ((roleName: any, name?: any) =>
        this.#scriptTarget("role", { role: String(roleName), ...(name !== undefined ? { name: String(name) } : {}) })) as any,
      text: ((textValue: any) => this.#scriptTarget("text", { text: String(textValue) })) as any,
      css: ((selector: any) => this.#scriptTarget("css", { selector: String(selector) })) as any,
      // step({action, ...fields}) ala dokumentasi: teruskan ke implementasi tool yang sama.
      step: async (input: any) => {
        if (!input || typeof input !== "object" || typeof input.action !== "string")
          throw new Error("step() needs {action, ...fields}.");
        const { action, ...fields } = input;
        return this.#runStepAction(tab, String(action), fields, timeoutMs);
      },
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
    const fn = new AsyncFunction(...Object.keys(helpers), `"use strict";\n${source}`);
    const result = await fn(...Object.values(helpers));
    return { result: result ?? null, log };
  }

  // Satu langkah script (snake_case seperti step action) — dipakai helper step().
  async #runStepAction(tab: HeadlessTab, action: string, fields: Record<string, unknown>, timeoutMs: number): Promise<unknown> {
    switch (action) {
      case "navigate": {
        if (fields.direction === "back") await tab.page.goBack({ timeout: timeoutMs }).catch(() => undefined);
        else if (fields.direction === "forward") await tab.page.goForward({ timeout: timeoutMs }).catch(() => undefined);
        else if (fields.direction === "reload") await tab.page.reload({ timeout: timeoutMs }).catch(() => undefined);
        else if (typeof fields.url === "string") await tab.page.goto(fields.url, { waitUntil: "load", timeout: timeoutMs });
        return undefined;
      }
      case "click":
        await this.#locator(tab, fields.target).click();
        return undefined;
      case "type": {
        const loc = fields.target ? this.#locator(tab, fields.target) : tab.page;
        if (fields.mode === "append") await loc.type(String(fields.text ?? ""));
        else await loc.fill?.(String(fields.text ?? ""));
        if (fields.submit) await tab.page.keyboard.press("Enter");
        return undefined;
      }
      case "press":
        if (fields.target) await this.#locator(tab, fields.target).press(String(fields.key ?? ""));
        else await tab.page.keyboard.press(String(fields.key ?? ""));
        return undefined;
      case "hover":
        await this.#locator(tab, fields.target).hover();
        return undefined;
      case "scroll":
        if (fields.target)
          await this.#locator(tab, fields.target).evaluate(
            (el: any, p: any) => {
              el.scrollTop += p.dy;
              el.scrollLeft += p.dx;
            },
            { dx: Number(fields.deltaX) || 0, dy: Number(fields.deltaY) || 0 },
          );
        else await tab.page.mouse.wheel(Number(fields.deltaX) || 0, Number(fields.deltaY) || 0);
        return undefined;
      case "select_option":
        await this.#locator(tab, fields.target).selectOption(fields.values as string[]);
        return undefined;
      case "set_checked":
        await this.#locator(tab, fields.target).setChecked(Boolean(fields.checked));
        return undefined;
      case "wait_for": {
        if (typeof fields.text === "string") await tab.page.getByText(fields.text).first().waitFor({ timeout: timeoutMs });
        else if (typeof fields.url === "string") await tab.page.waitForURL(fields.url, { timeout: timeoutMs });
        else if (fields.state === "domcontentloaded") await tab.page.waitForLoadState("domcontentloaded", { timeout: timeoutMs });
        else await tab.page.waitForLoadState("load", { timeout: timeoutMs });
        return undefined;
      }
      case "evaluate":
        return typeof fields.expression === "function"
          ? tab.page.evaluate(fields.expression)
          : tab.page.evaluate(String(fields.expression ?? ""));
      case "snapshot":
        tab.revision += 1;
        return this.#buildSnapshot(tab);
      case "sleep":
        await tab.page.waitForTimeout(Number(fields.ms) || 0);
        return undefined;
      default:
        throw new Error(`Unknown script step action: ${action}`);
    }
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
      if (tab) self.#touch(tab);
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
          if (tab.dialog)
            return failResult(
              new Error(
                `A ${tab.dialog.type} dialog is open in this tab: ${JSON.stringify(tab.dialog.message)}. Answer it first with handle_dialog, dialogId ${tab.dialog.id}.`,
              ),
            );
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
          if (!runScriptEnabled())
            return failResult(
              new Error(
                "run_script is disabled on this server (HADAM_BROWSER_RUN_SCRIPT is not true). Use the other browser tools, or evaluate for page-context JavaScript.",
              ),
            );
          const timeoutMs = typeof args.timeoutMs === "number" ? args.timeoutMs : 60_000;
          const ran = yield* Effect.tryPromise({
            try: () => self.#runScript(tab, String(args.script), timeoutMs),
            catch: browserFailure,
          });
          const wantSnapshot = args.finalSnapshot !== false;
          const finalSnapshot = wantSnapshot ? yield* buildSnapshot(tab) : null;
          return textResult({
            result: ran.result,
            ...(ran.log.length > 0 ? { log: ran.log } : {}),
            ...(finalSnapshot ? { snapshot: finalSnapshot } : {}),
          });
        }
        case "fill_fields": {
          if (!tab) return failResult(new Error("Browser tab not found."));
          // Isi field biasa dari refs snapshot terakhir. Tolak field password/kartu:
          // itu jalur vault (fill_card/submit_secret), bukan fill teks biasa.
          const fields = Array.isArray(args.fields) ? args.fields : [];
          const confirmed: number[] = [];
          let failedIndex: number | null = null;
          yield* Effect.tryPromise({
            try: async () => {
              for (let i = 0; i < fields.length; i += 1) {
                const field = fields[i] as { ref?: unknown; text?: unknown };
                const ref = typeof field.ref === "string" ? field.ref : "";
                const loc = self.#locator(tab, { kind: "ref", ref });
                const type = await loc.evaluate((el: any) => String(el.getAttribute("type") || "").toLowerCase()).catch(() => "");
                if (type === "password") {
                  failedIndex = i;
                  throw new Error("fill_fields refuses password fields; use submit_secret or fill_card for secrets.");
                }
                await loc.fill(String(field.text ?? ""));
                confirmed.push(i);
              }
            },
            catch: browserFailure,
          });
          if (failedIndex !== null)
            return textResult({ status: "partial", confirmed, failedIndex, snapshot: yield* buildSnapshot(tab) });
          return textResult({ status: "completed", confirmed, failedIndex: null, snapshot: yield* buildSnapshot(tab) });
        }
        case "drag": {
          if (!tab) return failResult(new Error("Browser tab not found."));
          yield* Effect.tryPromise({
            try: async () => {
              const from = await self.#locator(tab, args.source).boundingBox().catch(() => null);
              const to = await self.#locator(tab, args.target).boundingBox().catch(() => null);
              if (!from || !to) throw new Error("drag target has no bounding box.");
              const fx = from.x + from.width / 2;
              const fy = from.y + from.height / 2;
              const tx = to.x + to.width / 2;
              const ty = to.y + to.height / 2;
              await tab.page.mouse.move(fx, fy);
              await tab.page.mouse.down();
              await tab.page.mouse.move(tx, ty, { steps: 12 });
              await tab.page.mouse.up();
            },
            catch: browserFailure,
          });
          return yield* snapshotOrStatus({ tabId: tab.id, dragged: true });
        }
        case "act": {
          if (!tab) return failResult(new Error("Browser tab not found."));
          const action = args.action as Record<string, unknown> | undefined;
          const actType = typeof action?.type === "string" ? action.type : "";
          yield* Effect.tryPromise({
            try: async () => {
              switch (actType) {
                case "click":
                  await self.#locator(tab, { kind: "ref", ref: String(action?.ref ?? "") }).click();
                  break;
                case "type": {
                  const loc = self.#locator(tab, { kind: "ref", ref: String(action?.ref ?? "") });
                  await loc.fill?.(String(action?.text ?? ""));
                  if (action?.submit) await tab.page.keyboard.press("Enter");
                  break;
                }
                case "key":
                  await tab.page.keyboard.press(String(action?.key ?? ""));
                  break;
                case "scroll":
                  await tab.page.mouse.wheel(0, Number(action?.deltaY) || 0);
                  break;
                case "back":
                  await tab.page.goBack({ timeout: 30_000 }).catch(() => undefined);
                  break;
                case "forward":
                  await tab.page.goForward({ timeout: 30_000 }).catch(() => undefined);
                  break;
                case "reload":
                  await tab.page.reload({ timeout: 30_000 }).catch(() => undefined);
                  break;
                default:
                  throw new Error(`Unknown legacy browser action: ${actType}`);
              }
            },
            catch: browserFailure,
          });
          tab.revision += 1;
          return textResult(yield* buildSnapshot(tab));
        }
        case "handle_dialog": {
          if (!tab) return failResult(new Error("Browser tab not found."));
          const dialog = tab.dialog;
          if (!dialog) return failResult(new Error("No dialog is open in this tab."));
          if (typeof args.dialogId === "string" && args.dialogId !== dialog.id)
            return failResult(new Error(`Dialog ${args.dialogId} is not the open dialog (${dialog.id}).`));
          yield* Effect.tryPromise({
            try: async () => {
              if (args.accept === true) await dialog.dialog.accept();
              else await dialog.dialog.dismiss();
            },
            catch: browserFailure,
          });
          const answered = args.accept === true ? "accepted" : "dismissed";
          tab.dialog = null;
          tab.revision += 1;
          return textResult({ answered, snapshot: yield* buildSnapshot(tab) });
        }
        case "set_environment": {
          if (!tab) return failResult(new Error("Browser tab not found."));
          yield* Effect.tryPromise({
            try: async () => {
              const width = typeof args.width === "number" ? args.width : undefined;
              const height = typeof args.height === "number" ? args.height : undefined;
              if (width !== undefined || height !== undefined) {
                const current = { width: self.#viewport.width, height: self.#viewport.height };
                await tab.page.setViewportSize({ width: width ?? current.width, height: height ?? current.height });
              }
              if (args.colorScheme === "light" || args.colorScheme === "dark" || args.colorScheme === "system")
                await tab.page.emulateMedia({ colorScheme: args.colorScheme === "system" ? "no-preference" : args.colorScheme }).catch(() => undefined);
              if (args.reducedMotion === true)
                await tab.page.emulateMedia({ reducedMotion: "reduce" }).catch(() => undefined);
            },
            catch: browserFailure,
          });
          tab.revision += 1;
          return textResult(yield* buildSnapshot(tab));
        }
        case "upload_files": {
          return failResult(
            new Error("File upload is not available in the headless browser. Share the file in chat/workspace instead."),
          );
        }
        case "fill_card": {
          return failResult(
            new Error("No saved card is available in the headless browser (no vault). Use request_takeover for a sign-in or payment page."),
          );
        }
        case "recording_start":
        case "recording_stop": {
          return failResult(new Error("Recording is not available in the headless browser. Use screenshot instead."));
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
      return found ?? this.#publicTab(tab);
    });
  }

  activate(tabId: string): Effect.Effect<void, BrowserOperationError> {
    return Effect.sync(() => {
      const tab = this.#tabs.get(tabId);
      if (tab) {
        this.#activeTabId = tabId;
        this.#touch(tab);
      }
    });
  }

  navigate(tabId: string, direction: string): Effect.Effect<void, BrowserOperationError> {
    return Effect.tryPromise({
      try: async () => {
        const tab = this.#tabs.get(tabId);
        if (!tab) return;
        this.#touch(tab);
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
        if (tab) {
          this.#touch(tab);
          await tab.page.goto(url, { waitUntil: "load", timeout: 30_000 }).catch(() => undefined);
        }
      },
      catch: browserFailure,
    });
  }

  reload(tabId: string): Effect.Effect<void, BrowserOperationError> {
    return Effect.tryPromise({
      try: async () => {
        const tab = this.#tabs.get(tabId);
        if (tab) {
          this.#touch(tab);
          await tab.page.reload({ timeout: 30_000 }).catch(() => undefined);
        }
      },
      catch: browserFailure,
    });
  }

  // Preview HARUS lolos validator beku: {dataUrl jpeg base64, width<=960, height<=600}.
  // Bentuk lama {tabId, image:null} selalu throw di codec (log NAS berulang).
  // Cara tanpa lib gambar: turunkan viewport sesaat ke ukuran preview, screenshot, pulihkan.
  capturePreview(tabId: string): Effect.Effect<{ dataUrl: string; width: number; height: number }, BrowserOperationError> {
    return Effect.tryPromise({
      try: async () => {
        const tab = this.#tabs.get(tabId);
        if (!tab) throw new Error(`Unknown browser tab: ${tabId}`);
        this.#touch(tab);
        const previous = { width: this.#viewport.width, height: this.#viewport.height };
        try {
          await tab.page.setViewportSize({ width: PREVIEW_WIDTH, height: PREVIEW_HEIGHT }).catch(() => undefined);
          const buffer = (await tab.page.screenshot({ type: "jpeg", quality: PREVIEW_QUALITY })) as Buffer;
          return {
            dataUrl: `data:image/jpeg;base64,${buffer.toString("base64")}`,
            width: PREVIEW_WIDTH,
            height: PREVIEW_HEIGHT,
          };
        } finally {
          await tab.page.setViewportSize(previous).catch(() => undefined);
        }
      },
      catch: browserFailure,
    });
  }

  setVisible(_input: { visible: boolean; bounds?: unknown }): Effect.Effect<void, BrowserOperationError> {
    return Effect.void;
  }

  // Tab privat meniru desktop: partisi/konten terisolasi per panggilan
  // openPrivate. Playwright memakai BrowserContext baru yang tidak berbagi
  // storage/cookie dengan konteks utama atau tab privat lain.
  openPrivate(url: string): Effect.Effect<BrowserTab, BrowserOperationError> {
    return Effect.tryPromise({
      try: async () => {
        const context = await this.#ensureContext();
        const browser = typeof context.browser === "function" ? context.browser() : this.#browser;
        if (!browser) throw new Error("Headless browser is not ready.");
        const privateContext = await browser.newContext({ viewport: this.#viewport });
        const tab = await this.#openTab(url, null, null, privateContext);
        return this.listTabs().find((entry) => entry.id === tab.id) ?? this.#publicTab(tab);
      },
      catch: browserFailure,
    });
  }

  isPrivate(tabId: string): boolean {
    return Boolean(this.#tabs.get(tabId)?.privateContext);
  }

  privateTab(tabId: string): string | null {
    const privateContext = this.#tabs.get(tabId)?.privateContext;
    if (!privateContext) return null;
    return [...this.#tabs.values()].findLast((tab) => tab.privateContext === privateContext)?.id ?? null;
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

  // Impor sesi nyata (F-026): user sign-in di komputernya sendiri, sesi dikirim
  // lewat Team API ke tab headless ini. Meniru desktop BrowserHost.importSignIn:
  // cookies hanya yang cocok host halaman (browserSignInCookieFitsHost), storage
  // HANYA bila origin persis sama dengan origin halaman. Reload setelah pasang.
  importSignIn(
    tabId: string,
    cookies: readonly BrowserSignInCookie[],
    storage: BrowserSignInStorage | null = null,
  ): Effect.Effect<{ cookies: number; storage: number }, BrowserOperationError> {
    const self = this;
    return Effect.tryPromise({
      try: async () => {
        const tab = self.#tabs.get(tabId);
        if (!tab) throw new Error(`Unknown browser tab: ${tabId}`);
        const pageUrl = tab.page.url() as string;
        let page: URL | null = null;
        try {
          page = new URL(pageUrl);
        } catch {
          page = null;
        }
        if (!page || (page.protocol !== "https:" && page.protocol !== "http:")) return { cookies: 0, storage: 0 };
        const context = await self.#ensureContext();
        const fitting = cookies.filter((cookie) => browserSignInCookieFitsHost(cookie.domain, page.hostname));
        let installed = 0;
        // Wire memakai nilai huruf kecil chrome-style ("lax"/"strict"/"no_restriction");
        // Playwright menuntut ("Lax"/"Strict"/"None"). Petakan eksplisit per cookie.
        const sameSiteFor = (value: BrowserSignInCookie["sameSite"]): "Lax" | "Strict" | "None" | undefined =>
          value === "lax" ? "Lax" : value === "strict" ? "Strict" : value === "no_restriction" ? "None" : undefined;
        for (const cookie of fitting) {
          try {
            const domain = cookie.domain.replace(/^\./u, "");
            await context.addCookies([
              {
                name: cookie.name,
                value: cookie.value,
                domain: cookie.domain.startsWith(".") ? cookie.domain : domain,
                path: cookie.path || "/",
                secure: cookie.secure,
                httpOnly: cookie.httpOnly,
                sameSite: sameSiteFor(cookie.sameSite),
                ...(cookie.expirationDate !== null ? { expires: cookie.expirationDate } : {}),
              },
            ]);
            installed += 1;
          } catch (error) {
            // satu cookie gagal tidak menggagalkan sisanya (sama seperti desktop),
            // tapi kegagalannya dicatat agar tidak diam-diam selalu 0 di headless.
            console.error(
              `[browser] importSignIn cookie ditolak (${cookie.name}@${cookie.domain}): ${error instanceof Error ? error.message : String(error)}`,
            );
          }
        }
        let stored = 0;
        if (storage && storage.entries.length > 0 && isBrowserSignInOrigin(storage.origin) && storage.origin === page.origin) {
          try {
            const set = await tab.page.evaluate(
              `((origin, entries) => { if (location.origin !== origin) return 0; let set = 0; for (const [name, value] of entries) { try { localStorage.setItem(name, value); set += 1; } catch {} } return set; })(${JSON.stringify(storage.origin)}, ${JSON.stringify(storage.entries.map((entry: { name: string; value: string }) => [entry.name, entry.value]))})`,
            );
            stored = typeof set === "number" ? set : 0;
          } catch {
            stored = 0;
          }
        }
        if (installed > 0 || stored > 0) {
          await tab.page.reload({ timeout: 30_000 }).catch(() => undefined);
          tab.lastUsedAt = Date.now();
          self.#emitChange();
        }
        return { cookies: installed, storage: stored };
      },
      catch: browserFailure,
    });
  }

  // submit_secret headless (F-026): validasi target seperti desktop, bangun
  // PreparedBrowserSecret. Secret TIDAK PERNAH datang dari argumen tool — ia
  // masuk lewat submit() dari kartu/vault (AttentionRegistry). vaultFillable
  // ditentukan dari tipe field sebenarnya di halaman.
  prepareSecret(params: DynamicToolCallParams): Effect.Effect<PreparedBrowserSecret, BrowserOperationError> {
    const self = this;
    return Effect.tryPromise({
      try: async () => {
        const call = parseBrowserToolCall("submit_secret", params.arguments);
        if (call.tool !== "submit_secret") throw new Error("Invalid secure authentication request.");
        const args = call.args;
        const tab = self.#tabs.get(args.tabId);
        if (!tab) throw new Error(`Unknown browser tab: ${args.tabId}`);
        let url: URL;
        try {
          url = new URL(tab.page.url());
        } catch {
          throw new Error("Secure authentication needs a web page.");
        }
        if (url.protocol !== "https:" && url.protocol !== "http:")
          throw new Error("Secure authentication needs a web page.");
        const digitFields = args.method === "password" && args.targets.length > 2;
        if ((args.method !== "password" || digitFields) && args.digits < 4)
          throw new Error("Invalid code length: digits must be at least 4.");
        if (
          (args.method === "password"
            ? digitFields && (!args.loginId || args.targets.length !== args.digits + 1)
            : args.targets.length !== 1 && args.targets.length !== args.digits) ||
          (args.submission === "click") !== Boolean(args.submitTarget)
        )
          throw new Error(
            args.submission === "click" && !args.submitTarget
              ? "Invalid authentication targets: submission=click needs submitTarget."
              : args.submission !== "click" && args.submitTarget
                ? "Invalid authentication targets: submitTarget is only for submission=click."
                : args.method === "password"
                  ? `Invalid authentication targets: method=password needs one field target, a password and its confirmation field, or, with loginId, the password field and then one code field or ${args.digits} digit field targets.`
                  : `Invalid authentication targets: use one field target for the whole code, or ${args.digits} digit field targets.`,
          );
        // Tipe field sebenarnya untuk vaultFillable + penolakan awal yang jujur.
        const kinds: { password: boolean; oneTimeCode: boolean }[] = [];
        for (const target of args.targets) {
          const loc = self.#locator(tab, target);
          const kind = await loc
            .evaluate((el: any) => {
              const type = String(el.getAttribute("type") || "").toLowerCase();
              const hay = `${el.getAttribute("autocomplete") || ""} ${el.getAttribute("name") || ""} ${el.getAttribute("id") || ""} ${el.getAttribute("aria-label") || ""} ${el.getAttribute("placeholder") || ""}`.toLowerCase();
              return {
                password: type === "password",
                oneTimeCode:
                  type === "password"
                    ? false
                    : hay.includes("one-time-code") ||
                      hay.includes("otp") ||
                      hay.includes("totp") ||
                      hay.includes("authenticator") ||
                      hay.includes("verification code"),
              };
            })
            .catch(() => ({ password: false, oneTimeCode: false }));
          kinds.push(kind);
        }
        const confirmation = args.method === "password" && args.targets.length === 2 && kinds[1]?.password === true;
        const withCode = args.method === "password" && args.targets.length > 1 && !confirmation;
        if (confirmation && !kinds[0]?.password)
          throw new Error("A password and its confirmation must both be password fields.");
        if (withCode && !args.loginId)
          throw new Error(
            "A password and its confirmation must both be password fields. A form that also asks for the authenticator code needs loginId.",
          );
        const codeFields = args.method === "password" ? args.targets.length - 1 : args.targets.length;
        const vaultFillable =
          args.method === "password"
            ? kinds.every((kind, index) => (index === 0 || confirmation ? kind.password : withCode ? kind.oneTimeCode : true))
            : kinds.every((kind) => kind.oneTimeCode);
        let cancelled = false;
        let submitted = false;
        return {
          request: { method: args.method, origin: url.origin, digits: args.method === "password" ? 6 : args.digits },
          agentScriptedOrigin: false,
          agentScriptTabs: [],
          vaultFillable,
          withCode,
          cancel: () => {
            cancelled = true;
          },
          submit: (secret: string, vault: boolean, code?: string) =>
            Effect.tryPromise({
              try: async () => {
                if (cancelled || submitted) throw new Error("This authentication request has expired.");
                const length = vault && codeFields === 1 ? "4,12" : String(args.digits);
                const digits = new RegExp(`^[0-9]{${length}}$`, "u");
                if (
                  (args.method !== "password" && !digits.test(secret)) ||
                  (withCode && (!vault || code === undefined || !digits.test(code)))
                )
                  throw new Error("The code does not have the expected number of digits.");
                const spread = (value: string, fields: number) => (fields === 1 ? [value] : [...value]);
                const filledCode = withCode ? code : undefined;
                const values =
                  args.method !== "password"
                    ? spread(secret, codeFields)
                    : confirmation
                      ? [secret, secret]
                      : [secret, ...(filledCode === undefined ? [] : spread(filledCode, codeFields))];
                submitted = true;
                for (let i = 0; i < values.length; i += 1) {
                  const loc = self.#locator(tab, args.targets[i] as never);
                  await loc.fill(values[i] as string);
                }
                if (args.submission === "click" && args.submitTarget)
                  await self.#locator(tab, args.submitTarget).click();
                else if (args.submission === "enter") await tab.page.keyboard.press("Enter");
                tab.revision += 1;
                tab.lastUsedAt = Date.now();
                return "submitted" as const;
              },
              catch: browserFailure,
            }),
        };
      },
      catch: browserFailure,
    });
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

  // --- Live view (F-027): panel browser APK/desktop membuka view session lewat
  // BrowserViewGateway (route-browser viewSessions). Tanpa startView/dispatch
  // yang nyata, route itu selalu 404 browserViewUnavailable di headless.
  // Frame memakai polling screenshot Playwright (cukup untuk panel preview);
  // input diteruskan ke mouse/keyboard Playwright apa adanya.

  startView(
    tabId: string,
    onFrame: (frame: { sequence: number; width: number; height: number; image: Uint8Array }) => void,
    onEnded?: (reason: string) => void,
    options: { viewport?: { width: number; height: number }; frameSize?: { width: number; height: number } } = {},
  ): Effect.Effect<() => Effect.Effect<void>, BrowserOperationError> {
    const self = this;
    return Effect.tryPromise({
      try: async () => {
        const tab = self.#tabs.get(tabId);
        if (!tab) throw new Error(`Unknown browser tab: ${tabId}`);
        const width = options.frameSize?.width ?? self.#viewport.width;
        const height = options.frameSize?.height ?? self.#viewport.height;
        // decodeBrowserViewFrame menolak sequence < 1 — frame pertama WAJIB mulai
        // dari 1, kalau tidak klien menutup dengan "Invalid browser view frame".
        let sequence = 1;
        let stopped = false;
        let timer: ReturnType<typeof setInterval> | null = null;
        let inFlight = false;
        const capture = async () => {
          if (stopped || inFlight) return;
          inFlight = true;
          try {
            const buffer = (await tab.page.screenshot({
              type: "jpeg",
              quality: 70,
              clip: { x: 0, y: 0, width, height },
            })) as Buffer;
            if (!stopped) onFrame({ sequence: sequence++, width, height, image: new Uint8Array(buffer) });
          } catch {
            // halaman sedang navigasi — frame berikutnya menyusul
          } finally {
            inFlight = false;
          }
        };
        void capture();
        timer = setInterval(() => void capture(), 150);
        const stop = () =>
          Effect.sync(() => {
            if (stopped) return;
            stopped = true;
            if (timer) clearInterval(timer);
            timer = null;
            onEnded?.("Browser view closed.");
          });
        return stop;
      },
      catch: browserFailure,
    });
  }

  dispatchViewInput(
    tabId: string,
    input: {
      type: string;
      action?: string;
      x?: number;
      y?: number;
      button?: string;
      deltaX?: number;
      deltaY?: number;
      key?: string;
      text?: string;
    },
  ): Effect.Effect<void, BrowserOperationError> {
    const self = this;
    return Effect.tryPromise({
      try: async () => {
        const tab = self.#tabs.get(tabId);
        if (!tab) throw new Error(`Unknown browser tab: ${tabId}`);
        if (input.type === "pointer") {
          const x = Number(input.x) || 0;
          const y = Number(input.y) || 0;
          const button = input.button === "middle" || input.button === "right" ? input.button : "left";
          if (input.action === "move") await tab.page.mouse.move(x, y);
          else if (input.action === "down") {
            await tab.page.mouse.move(x, y);
            await tab.page.mouse.down({ button });
          } else if (input.action === "up") await tab.page.mouse.up({ button });
          else if (input.action === "wheel")
            await tab.page.mouse.wheel(Number(input.deltaX) || 0, Number(input.deltaY) || 0);
        } else if (input.type === "key") {
          const key = String(input.key ?? "");
          if (input.action === "down" && key) await tab.page.keyboard.down(key);
          else if (input.action === "up" && key) await tab.page.keyboard.up(key);
          else if (input.action === "char" && input.text) await tab.page.keyboard.type(input.text);
          else if (key) await tab.page.keyboard.press(key);
        } else if (input.type === "paste") {
          if (input.text) await tab.page.keyboard.insertText(input.text);
        } else if (input.type === "cut") {
          await tab.page.keyboard.press("Control+x");
        }
        tab.lastUsedAt = Date.now();
      },
      catch: browserFailure,
    });
  }

  copyViewSelection(tabId: string, max: number): Effect.Effect<string | null, BrowserOperationError> {
    const self = this;
    return Effect.tryPromise({
      try: async () => {
        const tab = self.#tabs.get(tabId);
        if (!tab) throw new Error(`Unknown browser tab: ${tabId}`);
        const text = await tab.page.evaluate("(() => { const s = window.getSelection(); return s ? s.toString() : ''; })()");
        return typeof text === "string" && text.length > 0 ? text.slice(0, Math.max(0, max)) : null;
      },
      catch: browserFailure,
    });
  }

  answerViewDialog(tabId: string, id: string, accept: boolean): Effect.Effect<void, BrowserOperationError> {
    const self = this;
    return Effect.tryPromise({
      try: async () => {
        const tab = self.#tabs.get(tabId);
        if (!tab) throw new Error(`Unknown browser tab: ${tabId}`);
        const dialog = tab.dialog;
        if (!dialog) throw new Error("No dialog is open in this tab.");
        if (dialog.id !== id) throw new Error(`Dialog ${id} is not the open dialog (${dialog.id}).`);
        if (accept) await dialog.dialog.accept();
        else await dialog.dialog.dismiss();
        tab.dialog = null;
        tab.revision += 1;
      },
      catch: browserFailure,
    });
  }

  async dispose(): Promise<void> {
    if (this.#idleSweep) {
      clearInterval(this.#idleSweep);
      this.#idleSweep = null;
    }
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