// E2E slice live view headless (F-027): BrowserViewGateway terpasang di
// headless — createSession tidak lagi 404, handlesUpgrade cocok path stream,
// startView mengirim frame JPEG nyata, dispatchViewInput mengklik halaman,
// copyViewSelection membaca seleksi, closeMemberSession menutup sesi.
// Halaman tes disajikan HTTP loopback lokal.
// Jalankan di container: env -u HADAM_DATA_DIR bun /app/scripts/headless-browser-view-e2e.ts
// Di Windows lokal: butuh PLAYWRIGHT_GLOBAL; bila tak ada, script SKIP (bukan gagal).
import { createServer, type Server } from "node:http";
import { Effect } from "effect";

const PAGE_HTML = [
  "<!doctype html><html><head><title>view-test</title></head><body>",
  "<h1>View test</h1>",
  '<p id="sel">Select-me-text</p>',
  '<button id="go">Go</button>',
  "<script>document.getElementById('go').addEventListener('click',()=>{document.title='Clicked';});</script>",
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

const checks: string[] = [];
function check(name: string, ok: boolean, detail = ""): void {
  checks.push(`${name} ok=${ok}${detail ? ` ${detail}` : ""}`);
  if (!ok) throw new Error(`${name} FAILED ${detail}`);
}

type Snap = { tabId?: string; title?: string; text?: string };
function parseText(result: { contentItems: { type: string; text?: string }[] }): Record<string, unknown> {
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
): Promise<Record<string, unknown>> {
  const result = await Effect.runPromise(
    host.handleDynamicTool({
      threadId: "thread-a",
      turnId: "turn-1",
      callId: `call-${tool}`,
      namespace: "openbot_browser",
      tool,
      arguments: args,
      ownerAgentId: "agent-a",
    } as never),
  );
  return parseText(result as never);
}

async function main(): Promise<void> {
  let Host: typeof import("../src/headless/headless-browser-host").HeadlessBrowserHost;
  let Gateway: typeof import("../src/main/browser-view-gateway").BrowserViewGateway;
  try {
    Host = (await import("../src/headless/headless-browser-host")).HeadlessBrowserHost;
    Gateway = (await import("../src/main/browser-view-gateway")).BrowserViewGateway;
  } catch (error) {
    console.log(`HEADLESS_BROWSER_VIEW_SKIP import unavailable: ${error instanceof Error ? error.message : String(error)}`);
    return;
  }
  const host = new Host({ maxTabs: 3 });
  if (!(await host.ready())) {
    console.log("HEADLESS_BROWSER_VIEW_SKIP browser launch unavailable");
    await host.dispose();
    return;
  }
  const page = await startPageServer();
  const gateway = new Gateway({
    browser: host as never,
    authenticate: (token: string) => (token === "good-token" ? { id: "member-1" } : null),
  });
  try {
    const opened = (await runTool(host, "open", { url: page.url })) as Snap;
    const tabId = opened.tabId as string;
    check("OPEN_OK", typeof tabId === "string");

    // createSession: inilah yang sebelumnya 404 (browserView tidak terpasang)
    const session = gateway.createSession({ memberId: "member-1", teamSessionId: "sess-1", tabId });
    check("CREATE_SESSION_OK", typeof session.id === "string" && session.tabId === tabId, `id=${session.id} stream=${session.streamPath}`);
    check("HANDLES_UPGRADE_STREAM", gateway.handlesUpgrade(new URL(session.streamPath, "http://x.invalid")) === true);
    check("HANDLES_UPGRADE_OTHER_FALSE", gateway.handlesUpgrade(new URL("/v1/agents", "http://x.invalid")) === false);

    // startView mengirim frame JPEG nyata — dan frame itu HARUS lolos validator
    // klien yang sama (decodeBrowserViewFrame: sequence>=1, magic OBV1, dimensi>=1).
    const { encodeBrowserViewFrame, decodeBrowserViewFrame } = await import(
      "../packages/contracts/src/team-protocol/browser-view-v1"
    );
    const frames: { sequence: number; width: number; height: number; len: number }[] = [];
    const stop = await Effect.runPromise(
      host.startView(tabId, (frame) => {
        const encoded = encodeBrowserViewFrame(frame);
        const decoded = decodeBrowserViewFrame(encoded);
        frames.push({
          sequence: decoded.sequence,
          width: decoded.width,
          height: decoded.height,
          len: decoded.image.length,
        });
      }),
    );
    await new Promise((resolve) => setTimeout(resolve, 450));
    await Effect.runPromise(stop());
    check(
      "START_VIEW_FRAMES_VALID",
      frames.length >= 2 && frames[0].len > 1000 && frames[0].width > 0 && frames[0].sequence >= 1,
      `frames=${frames.length} seq0=${frames[0]?.sequence ?? 0} len=${frames[0]?.len ?? 0}`,
    );

    // dispatchViewInput: klik tombol #go mengubah title
    const goBox = await Effect.runPromise(
      host.handleDynamicTool({
        threadId: "thread-a",
        turnId: "turn-1",
        callId: "call-eval-box",
        namespace: "openbot_browser",
        tool: "evaluate",
        arguments: {
          tabId,
          expression: "(() => { const r = document.getElementById('go').getBoundingClientRect(); return {x: r.x + r.width/2, y: r.y + r.height/2}; })()",
        },
        ownerAgentId: "agent-a",
      } as never),
    ).then((r) => parseText(r as never).value as { x: number; y: number });
    await Effect.runPromise(
      host.dispatchViewInput(tabId, { type: "pointer", action: "down", x: goBox.x, y: goBox.y, button: "left" }),
    );
    await Effect.runPromise(
      host.dispatchViewInput(tabId, { type: "pointer", action: "up", x: goBox.x, y: goBox.y, button: "left" }),
    );
    const afterSnap = (await runTool(host, "snapshot", { tabId })) as Snap;
    check("DISPATCH_CLICK_CHANGED_PAGE", afterSnap.title === "Clicked", `title=${afterSnap.title ?? ""}`);

    // copyViewSelection membaca teks terpilih
    await Effect.runPromise(
      host.handleDynamicTool({
        threadId: "thread-a",
        turnId: "turn-1",
        callId: "call-select",
        namespace: "openbot_browser",
        tool: "evaluate",
        arguments: {
          tabId,
          expression: "(() => { const n = document.getElementById('sel').firstChild; const r = document.createRange(); r.selectNodeContents(document.getElementById('sel')); const s = window.getSelection(); s.removeAllRanges(); s.addRange(r); return s.toString(); })()",
        },
        ownerAgentId: "agent-a",
      } as never),
    );
    const copied = await Effect.runPromise(host.copyViewSelection(tabId, 4_096));
    check("COPY_SELECTION_OK", copied === "Select-me-text", `copied=${String(copied)}`);

    // answerViewDialog tanpa dialog -> gagal (bukan crash diam-diam)
    let dialogError = "";
    try {
      await Effect.runPromise(host.answerViewDialog(tabId, "nope", true));
    } catch (error) {
      dialogError = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
    }
    check("ANSWER_DIALOG_NO_DIALOG_ERROR", dialogError.length > 0, dialogError);

    // close sesi + stop gateway bersih
    const closed = await Effect.runPromise(gateway.closeMemberSession(session.id, "member-1"));
    check("CLOSE_MEMBER_SESSION", closed === true);
    await Effect.runPromise(gateway.stop());
    check("GATEWAY_STOP_OK", true);

    console.log(checks.join("\n"));
    console.log("HEADLESS_BROWSER_VIEW_OK");
  } finally {
    await page.close();
    await host.dispose();
  }
}

main().catch((error) => {
  console.error(`HEADLESS_BROWSER_VIEW_FAIL ${error instanceof Error ? error.message : String(error)}`);
  console.log(checks.join("\n"));
  process.exit(1);
});
