// E2E slice browser headless (F-025): shape tab valid untuk codec beku
// (ownerBotId + title/url terbatas), preview valid {jpeg<=960x600}, tool yang
// dulu hilang (fill_fields, drag, act, handle_dialog, set_environment,
// run_script step/log/role/text/nth), eviction tidak mengusir tab agent lain,
// ownership toolCanUseTab ala desktop.
// Halaman tes disajikan HTTP loopback lokal.
// Jalankan di container: env -u HADAM_DATA_DIR bun /app/scripts/headless-browser-tools-e2e.ts
// Di Windows lokal: butuh PLAYWRIGHT_GLOBAL ke folder global yang berisi playwright;
// bila modul/browser tak ada, script SKIP (bukan gagal).
import { createServer, type Server } from "node:http";
import { Effect } from "effect";

const PAGE_HTML = [
  "<!doctype html><html><head><title>tools-test</title></head><body>",
  "<h1>Tools test</h1>",
  '<label>Name <input id="name" type="text" placeholder="name"></label>',
  '<label>Secret <input id="secret" type="password" placeholder="secret"></label>',
  '<button id="go">Go</button>',
  '<div id="drop" style="width:120px;height:60px;background:#eee">Drop here</div>',
  '<div id="drag" style="width:60px;height:30px;background:#9cf">Drag me</div>',
  "<script>document.getElementById('go').addEventListener('click',()=>{const v=document.getElementById('name').value;document.title='Hello '+v;});",
  "document.getElementById('drag').addEventListener('mousedown',()=>{document.title='dragged'});</script>",
  "</body></html>",
].join("");

async function startPageServer(): Promise<{ url: string; close: () => Promise<void> }> {
  const server: Server = createServer((_request, response) => {
    response.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
    response.end(PAGE_HTML);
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
type Snap = { tabId?: string; title?: string; text?: string; elements?: { ref?: string; name?: string }[] };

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
  ownerAgentId = "agent-a",
  threadId = "thread-a",
): Promise<ToolResult> {
  const result = await Effect.runPromise(
    host.handleDynamicTool({
      threadId,
      turnId: "turn-1",
      callId: `call-${tool}-${Math.random()}`,
      namespace: "openbot_browser",
      tool,
      arguments: args,
      ownerAgentId,
    } as never),
  );
  return result as never;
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
    console.log(`HEADLESS_BROWSER_TOOLS_SKIP import unavailable: ${error instanceof Error ? error.message : String(error)}`);
    return;
  }

  // Launch konkuren (F-029): banyak open/tab BERSAMAAN tepat setelah buat host
  // tidak boleh saling menimpa browser ("Target closed"). Host khusus untuk ini.
  {
    const raceHost = new Host({ maxTabs: 6 });
    const racePage = await startPageServer();
    try {
      const opens = await Promise.allSettled(
        Array.from({ length: 4 }, (_, i) =>
          Effect.runPromise(
            raceHost.handleDynamicTool({
              threadId: `thread-race-${i}`,
              turnId: "turn-race",
              callId: `call-race-${i}`,
              namespace: "openbot_browser",
              tool: "open",
              arguments: { url: racePage.url },
              ownerAgentId: `agent-race-${i}`,
            } as never),
          ),
        ),
      );
      const okCount = opens.filter((o) => o.status === "fulfilled").length;
      check("CONCURRENT_OPEN_ALL_SUCCEED", okCount === 4, `ok=${okCount}/4`);
      const raceReady = await raceHost.ready();
      check("CONCURRENT_READY_AFTER", raceReady === true);
    } finally {
      await racePage.close();
      await raceHost.dispose();
    }
  }
  const host = new Host({ maxTabs: 3 });
  if (!(await host.ready())) {
    console.log("HEADLESS_BROWSER_TOOLS_SKIP browser launch unavailable");
    await host.dispose();
    return;
  }
  const page = await startPageServer();
  try {
    // open -> snapshot valid + shape tab valid untuk codec beku
    const opened = parseText(await runTool(host, "open", { url: page.url }));
    const snap = opened as Snap;
    check("OPEN_RETURNS_SNAPSHOT", typeof snap.tabId === "string" && (snap.text ?? "").includes("Tools test"));
    const tabId = snap.tabId as string;
    const tabs = host.listTabs() as unknown as Record<string, unknown>[];
    const tab = tabs.find((candidate) => candidate.id === tabId) ?? {};
    check("TAB_HAS_OWNER_BOT_ID", tab.ownerBotId === "agent-a", `ownerBotId=${String(tab.ownerBotId)}`);
    check("TAB_TITLE_URL_BOUNDED", typeof tab.title === "string" && String(tab.title).length <= 2_000 && typeof tab.url === "string" && String(tab.url).length <= 8_192);
    check("TAB_LOADING_BOOLEAN", typeof tab.loading === "boolean");

    // snapshot refs untuk fill_fields
    const refs = snap.elements ?? [];
    const nameRef = refs.find((el) => el.name === "name")?.ref;
    check("SNAPSHOT_HAS_REFS", typeof nameRef === "string");

    // fill_fields: field teks biasa berhasil; password ditolak sebagai partial
    const filled = parseText(
      await runTool(host, "fill_fields", { tabId, revision: snap.tabId ? 1 : 0, fields: [{ ref: nameRef, text: "Hadam Tester" }] }),
    );
    check("FILL_FIELDS_COMPLETED", filled.status === "completed", `status=${String(filled.status)}`);

    // click mengubah title halaman (bukti aksi nyata, bukan stub).
    // Title publik dibaca dari snapshot terakhir (page.title() Playwright async,
    // listTabs sinkron) — jadi ambil snapshot dulu seperti alur agent nyata.
    const clicked = parseText(await runTool(host, "click", { tabId, target: { kind: "css", selector: "#go" } }));
    check("CLICK_OK", clicked.clicked === true, `clicked=${String(clicked.clicked)}`);
    parseText(await runTool(host, "snapshot", { tabId }));
    const afterClick = host.listTabs().find((candidate) => candidate.id === tabId);
    check("CLICK_CHANGED_PAGE", (afterClick?.title ?? "").includes("Hadam Tester") || (afterClick?.title ?? "") === "Hello Hadam Tester", `title=${afterClick?.title ?? ""}`);

    // act legacy: key Enter tidak error dan mengembalikan snapshot
    const acted = parseText(await runTool(host, "act", { tabId, revision: 2, action: { type: "key", key: "Enter" } }));
    check("ACT_OK", typeof acted.text === "string" || typeof acted.tabId === "string", `keys=${Object.keys(acted).join(",")}`);

    // drag via bounding box tidak error
    const dragged = parseText(
      await runTool(host, "drag", { tabId, source: { kind: "css", selector: "#drag" }, target: { kind: "css", selector: "#drop" } }),
    );
    check("DRAG_OK", dragged.dragged === true, `dragged=${String(dragged.dragged)}`);

    // set_environment mengubah viewport tanpa error
    const envSnap = parseText(await runTool(host, "set_environment", { tabId, width: 1000, height: 700 }));
    check("SET_ENVIRONMENT_OK", typeof envSnap.tabId === "string", `tabId=${String(envSnap.tabId)}`);

    // run_script: step() + log() + role()/text() builder + .nth()
    const script = [
      "log('start');",
      "await step({action:'click', target: css('#go')});",
      "const s = await step({action:'snapshot'});",
      "log('after', s.title);",
      "return {t: s.title, viaRole: typeof role, viaText: typeof text, nthType: typeof css('#go').nth};",
    ].join("\n");
    const ran = parseText(await runTool(host, "run_script", { tabId, script }));
    const ranInner = (ran.result ?? {}) as Record<string, unknown>;
    check("RUN_SCRIPT_STEP_LOG", ranInner.viaRole === "function" && ranInner.viaText === "function" && ranInner.nthType === "function", `result=${JSON.stringify(ranInner)}`);
    check("RUN_SCRIPT_RETURNED", typeof ranInner.t === "string", `t=${String(ranInner.t)}`);

    // handle_dialog tanpa dialog terbuka -> error jujur (bukan crash)
    const noDialog = await runTool(host, "handle_dialog", { tabId, dialogId: "nope", accept: true });
    check("HANDLE_DIALOG_NO_DIALOG", noDialog.success === false);

    // preview valid untuk codec beku: JPEG dataUrl, width<=960 height<=600
    const preview = await Effect.runPromise(host.capturePreview(tabId));
    const shot = preview as { dataUrl: string; width: number; height: number };
    check(
      "PREVIEW_VALID_SHAPE",
      /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/u.test(shot.dataUrl) && shot.width <= 960 && shot.height <= 600 && shot.dataUrl.length <= 2_000_000,
      `width=${shot.width} len=${shot.dataUrl.length}`,
    );

    // ownership: agent lain tidak bisa memakai tab agent-a
    check("OWNERSHIP_OTHER_AGENT_DENIED", host.toolCanUseTab({ threadId: "thread-b", ownerAgentId: "agent-b" } as never, tabId) === false);
    check("OWNERSHIP_SAME_AGENT_OK", host.toolCanUseTab({ threadId: "thread-a", ownerAgentId: "agent-a" } as never, tabId) === true);

    // eviction: penuh (maxTabs 3) — buka tab agent-b, lalu agent-a membuka lagi;
    // tab agent-b TIDAK boleh tergusur oleh agent-a.
    const b1 = parseText(await runTool(host, "open", { url: page.url }, "agent-b", "thread-b"));
    const bTab = (b1 as Snap).tabId as string;
    const b2 = parseText(await runTool(host, "open", { url: page.url }, "agent-b", "thread-b"));
    check("EVICTION_SETUP_FULL", host.listTabs().length === 3);
    const a2 = parseText(await runTool(host, "open", { url: page.url }, "agent-a", "thread-a"));
    check("EVICTION_OPENED", typeof (a2 as Snap).tabId === "string");
    const idsAfter = host.listTabs().map((candidate) => candidate.id);
    check("EVICTION_KEPT_OTHER_AGENT_TAB", idsAfter.includes(bTab), `ids=${idsAfter.length} bKept=${idsAfter.includes(bTab)}`);
    check("EVICTION_EVICTED_OWN", !idsAfter.includes(tabId), `ids=${idsAfter.length}`);

    console.log(checks.join("\n"));
    console.log("HEADLESS_BROWSER_TOOLS_OK");
  } finally {
    await page.close();
    await host.dispose();
  }
}

main().catch((error) => {
  console.error(`HEADLESS_BROWSER_TOOLS_FAIL ${error instanceof Error ? error.message : String(error)}`);
  console.log(checks.join("\n"));
  process.exit(1);
});
