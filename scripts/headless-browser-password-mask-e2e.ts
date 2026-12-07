// M-14 e2e: snapshot browser headless TIDAK BOLEH memuat nilai input password,
// tetapi input teks biasa tetap terbaca. Halaman tes disajikan HTTP loopback
// lokal (bukan data: URL — locator snapshot kosong pada dokumen data:).
// Jalankan di container: bun scripts/headless-browser-password-mask-e2e.ts
// (butuh Playwright/Chromium seperti spike browser; di Windows lokal akan SKIP bila modul tak ada)
import { createServer, type Server } from "node:http";
import { Effect } from "effect";

const PASSWORD_VALUE = "s3cr3t-do-not-leak";
const TEXT_VALUE = "visible-text-value";

const PAGE_HTML = [
  "<!doctype html><html><head><title>mask-test</title></head><body>",
  "<h1>Mask test</h1>",
  '<label>Username <input id="user" type="text" placeholder="user"></label>',
  '<label>Password <input id="pass" type="password" placeholder="password"></label>',
  '<button id="go">Continue</button>',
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

type Snap = { tabId?: string; text?: string; elements?: { ref?: string; value?: string | null; name?: string }[] };

function parseText(result: { contentItems: { type: string; text?: string }[] }): Snap {
  const item = result.contentItems[0];
  if (item?.type !== "inputText" || typeof item.text !== "string") return {};
  try { return JSON.parse(item.text) as Snap; } catch { return {}; }
}

async function runTool(host: InstanceType<typeof import("../src/headless/headless-browser-host").HeadlessBrowserHost>, tool: string, args: Record<string, unknown>): Promise<Snap> {
  const result = await Effect.runPromise(
    host.handleDynamicTool({
      threadId: "mask-thread",
      turnId: "mask-turn",
      callId: `call-${tool}`,
      namespace: "openbot_browser",
      tool,
      arguments: args,
    } as never),
  );
  return parseText(result as never);
}

async function main(): Promise<void> {
  let Host: typeof import("../src/headless/headless-browser-host").HeadlessBrowserHost;
  try {
    Host = (await import("../src/headless/headless-browser-host")).HeadlessBrowserHost;
  } catch (error) {
    console.log(`HEADLESS_BROWSER_PASSWORD_MASK_SKIP playwright unavailable: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(0);
  }
  const host = new Host({ maxTabs: 1 });
  const pageServer = await startPageServer();
  try {
    let opened: Snap;
    try {
      opened = await runTool(host, "open", { url: pageServer.url });
    } catch (error) {
      // Chromium hanya terinstall di image Docker; di host dev tanpa browser, SKIP (bukan FAIL).
      console.log(`HEADLESS_BROWSER_PASSWORD_MASK_SKIP browser launch unavailable: ${error instanceof Error ? error.message.slice(0, 200) : String(error)}`);
      process.exit(0);
    }
    const tabId = opened.tabId;
    if (!tabId) throw new Error("open did not return a tabId");

    // Isi kedua input lewat evaluate tool (script berjalan di halaman, bukan proses server).
    await runTool(host, "evaluate", {
      tabId,
      expression: `(() => { const u = document.getElementById('user'); const p = document.getElementById('pass'); if (u) u.value = ${JSON.stringify(TEXT_VALUE)}; if (p) p.value = ${JSON.stringify(PASSWORD_VALUE)}; return true; })()`,
    });

    const snap = await runTool(host, "snapshot", { tabId });
    const snapText = typeof snap.text === "string" ? snap.text : "";
    const elements = Array.isArray(snap.elements) ? snap.elements : [];
    const values = elements.map((e) => e.value).filter((v): v is string => typeof v === "string");
    const passwordLeaked = values.some((v) => v.includes(PASSWORD_VALUE)) || snapText.includes(PASSWORD_VALUE);
    const textVisible = values.some((v) => v.includes(TEXT_VALUE));
    console.log(`SNAP_TEXT_LEN ${snapText.length}`);
    console.log(`ELEMENTS ${elements.length}`);
    console.log(`PASSWORD_LEAKED ${passwordLeaked}`);
    console.log(`TEXT_VALUE_VISIBLE ${textVisible}`);

    const ok = !passwordLeaked && textVisible && elements.length > 0 && snapText.length > 0;
    console.log(ok ? "HEADLESS_BROWSER_PASSWORD_MASK_OK" : "HEADLESS_BROWSER_PASSWORD_MASK_UNEXPECTED");
    process.exit(ok ? 0 : 1);
  } finally {
    await pageServer.close().catch(() => undefined);
    await host.dispose();
  }
}

main().catch((error) => {
  console.error("HEADLESS_BROWSER_PASSWORD_MASK_FAIL", error);
  process.exit(1);
});
