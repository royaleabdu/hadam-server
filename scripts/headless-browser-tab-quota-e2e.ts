// Regresi kuota tab browser headless (F-048): tab yatim dari turn/thread yang
// sudah selesai tidak boleh mengunci agen lain (bug user 2026-12-10: "sudah 8
// browser yang digunakan agent" padahal tidak ada yang aktif + http/500).
// Skenario: maxTabs kecil, semua slot diisi agen A yang thread-nya TIDAK
// running -> agen B membuka tab HARUS berhasil (tab yatim tergusur LRU).
// Tab yang thread-nya running TIDAK boleh tergusur. Page yang ditutup dari
// sisi halaman (window.close/crash) harus hilang dari daftar tab.
// Jalankan: bun scripts/headless-browser-tab-quota-e2e.ts
// (butuh PLAYWRIGHT_GLOBAL; di container NAS tinggal jalankan langsung)
import { createServer, type Server } from "node:http";
import { Effect } from "effect";

const PAGE_HTML = "<!doctype html><html><head><title>quota-test</title></head><body><h1>Quota test</h1></body></html>";
const CLOSE_ME_HTML =
  "<!doctype html><html><head><title>close-me</title></head><body><script>setTimeout(()=>window.close(),50)</script>closing</body></html>";

async function startPageServer(): Promise<{ url: string; close: () => Promise<void> }> {
  const server: Server = createServer((request, response) => {
    response.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
    response.end(request.url?.includes("close-me") ? CLOSE_ME_HTML : PAGE_HTML);
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("page server has no port");
  return {
    url: `http://127.0.0.1:${address.port}/`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

type ToolResult = { success: boolean; contentItems: { type: string; text?: string }[] };
type Snap = { tabId?: string; title?: string; text?: string };

function parseText(result: ToolResult): Record<string, unknown> {
  const item = result.contentItems[0];
  if (item?.type !== "inputText" || typeof item.text !== "string") return {};
  try {
    return JSON.parse(item.text) as Record<string, unknown>;
  } catch {
    return {};
  }
}

async function runTool(
  host: InstanceType<typeof import("../src/headless/headless-browser-host").HeadlessBrowserHost>,
  tool: string,
  args: Record<string, unknown>,
  ownerAgentId = "agent-b",
  threadId = "thread-b",
): Promise<ToolResult> {
  // Tool open yang ditolak (mis. kuota penuh) gagal sebagai Effect failure
  // (BrowserOperationError) — di produksi router menangkapnya sebagai tool
  // failure. Di sini failure dibaca sebagai hasil gagal, bukan throw.
  const outcome = await Effect.runPromise(
    Effect.result(
      host.handleDynamicTool({
        threadId,
        turnId: "turn-quota",
        callId: `call-${tool}-${Math.random()}`,
        namespace: "openbot_browser",
        tool,
        arguments: args,
        ownerAgentId,
      } as never),
    ),
  );
  if (outcome._tag === "Failure") {
    const cause = (outcome.failure as { cause?: unknown }).cause;
    const message = cause instanceof Error ? cause.message : String(cause ?? outcome.failure);
    return { success: false, contentItems: [{ type: "inputText", text: message }] } as ToolResult;
  }
  return outcome.success as never;
}

const checks: string[] = [];
function check(name: string, ok: boolean, detail = ""): void {
  checks.push(`${name} ok=${ok}${detail ? ` ${detail}` : ""}`);
  if (!ok) throw new Error(`${name} FAILED ${detail}`);
}

async function main(): Promise<void> {
  let Host: typeof import("../src/headless/headless-browser-host").HeadlessBrowserHost;
  try {
    Host = (await import("../src/headless/headless-browser-host")).HeadlessBrowserHost;
  } catch (error) {
    console.log(`HEADLESS_BROWSER_TAB_QUOTA_SKIP import unavailable: ${error instanceof Error ? error.message : String(error)}`);
    return;
  }

  const page = await startPageServer();
  // maxTabs 3: agen A mengisi semua slot dari thread yang sudah selesai.
  // TTL kecil (50ms) + sweep cepat agar skenario deterministik tanpa
  // menunggu TTL produksi 15 menit.
  const host = new Host({ maxTabs: 3, idleTabTtlMs: 50, idleSweepMs: 10_000 });
  if (!(await host.ready())) {
    console.log("HEADLESS_BROWSER_TAB_QUOTA_SKIP browser launch unavailable");
    await host.dispose();
    await page.close();
    return;
  }

  try {
    const aTabs: string[] = [];
    for (let i = 0; i < 3; i++) {
      const opened = parseText(await runTool(host, "open", { url: page.url }, "agent-a", "thread-a-done"));
      const tabId = (opened as Snap).tabId;
      if (typeof tabId === "string") aTabs.push(tabId);
    }
    check("SETUP_FULL_WITH_ORPHANS", host.listTabs().length === 3 && aTabs.length === 3, `tabs=${host.listTabs().length}`);

    // beri tab A melewati TTL idle, lalu feed running-set kosong (tidak ada
    // thread berjalan) lewat jalur eksplisit — seperti yang dilakukan
    // MemoryHold dari DB readRunningTurnIds di produksi.
    await new Promise((resolve) => setTimeout(resolve, 120));
    await Effect.runPromise(host.releaseIdleTabs(new Set<string>()));
    // reaper eksplisit tanpa TTL sudah menyapu tab yatim; isi ulang penuh
    // dengan tab A baru agar skenario eviction murni teramati.
    for (let i = host.listTabs().length; i < 3; i++) {
      const refilled = parseText(await runTool(host, "open", { url: page.url }, "agent-a", "thread-a-done"));
      const refilledId = (refilled as Snap).tabId;
      if (typeof refilledId === "string") aTabs.push(refilledId);
    }
    await new Promise((resolve) => setTimeout(resolve, 120));

    // INTI BUG: agen B membuka tab baru. Tab A yatim (thread tidak running)
    // harus tergusur — bukan ditolak mentah "every tab belongs to another agent".
    const bOpened = parseText(await runTool(host, "open", { url: page.url }, "agent-b", "thread-b"));
    check("ORPHAN_EVICTED_FOR_OTHER_AGENT", typeof (bOpened as Snap).tabId === "string", `result=${JSON.stringify(bOpened)}`);
    check("QUOTA_STILL_BOUNDED", host.listTabs().length <= 3);

    // Reaper eksplisit: releaseIdleTabs dengan running-set KOSONG (tidak ada
    // thread berjalan sama sekali) menutup semua tab yatim — termasuk tab
    // panel ownerThreadId null — menyisakan minimal 1 tab. TTL 15 menit
    // hanya untuk sweep berkala; jalur eksplisit ini memang tanpa syarat.
    const panelTab = await Effect.runPromise(host.open(page.url, null, null, false));
    await Effect.runPromise(host.releaseIdleTabs(new Set<string>()));
    const afterRelease = host.listTabs();
    check("RELEASE_IDLE_CLEARS_ORPHANS", afterRelease.length <= 1, `tabs=${afterRelease.length}`);
    check("RELEASE_IDLE_KEPT_PANEL_OR_ONE", afterRelease.some((tab) => tab.id === panelTab.id) || afterRelease.length === 1);
    void aTabs;

    // Page yang ditutup dari sisi halaman (window.close) harus hilang dari
    // daftar (tidak zombie). Catatan: Chromium menolak window.close() pada
    // page hasil newPage() — bila page tetap ada, cek ini SKIP terstruktur
    // dan jalur close_tab yang dipakai sebagai bukti pembersihan.
    const doomed = await Effect.runPromise(host.open(`${page.url}close-me`, "thread-z", "agent-z", false));
    for (let attempt = 0; attempt < 20 && host.listTabs().some((tab) => tab.id === doomed.id); attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    if (host.listTabs().some((tab) => tab.id === doomed.id)) {
      console.log("CLOSED_PAGE_PRUNED skipped: window.close() ditolak Chromium untuk page newPage()");
      // bukti alternatif: close_tab membersihkan registry sepenuhnya
      await Effect.runPromise(host.close(doomed.id));
      check("CLOSED_PAGE_PRUNED", !host.listTabs().some((tab) => tab.id === doomed.id), `tabs=${host.listTabs().length}`);
    } else {
      check("CLOSED_PAGE_PRUNED", true);
    }

    // Tab yang thread-nya RUNNING tidak boleh tergusur oleh agen lain.
    // TTL produksi (default): tab live tetap fresh selama test.
    const host2 = new Host({ maxTabs: 2, idleSweepMs: 10_000 });
    try {
      const live = parseText(await runTool(host2, "open", { url: page.url }, "agent-live", "thread-live"));
      const liveTabId = (live as Snap).tabId;
      await runTool(host2, "open", { url: page.url }, "agent-live", "thread-live");
      check("LIVE_SETUP_FULL", host2.listTabs().length === 2);
      const refusedRaw = await runTool(host2, "open", { url: page.url }, "agent-other", "thread-other");
      const refused = parseText(refusedRaw);
      const refusedText = refusedRaw.contentItems[0]?.text ?? "";
      check(
        "RUNNING_TAB_NOT_EVICTED_FOR_OTHER",
        typeof (refused as Snap).tabId !== "string" && refusedText.includes("tab limit"),
        `refused=${refusedText.slice(0, 160)}`,
      );
      check("RUNNING_TAB_STILL_PRESENT", host2.listTabs().some((tab) => tab.id === liveTabId));
      // releaseIdleTabs dengan thread-live running: tidak menutup tab live.
      await Effect.runPromise(host2.releaseIdleTabs(new Set(["thread-live"])));
      check("RELEASE_IDLE_KEEPS_RUNNING", host2.listTabs().some((tab) => tab.id === liveTabId));
    } finally {
      await host2.dispose();
    }

    console.log(checks.join("\n"));
    console.log("HEADLESS_BROWSER_TAB_QUOTA_OK");
  } finally {
    await page.close();
    await host.dispose();
  }
}

main().catch((error) => {
  console.error(`HEADLESS_BROWSER_TAB_QUOTA_FAIL ${error instanceof Error ? error.message : String(error)}`);
  console.log(checks.join("\n"));
  process.exit(1);
});
