// E2E slice teks halaman besar (0.88, port 7cc1ce40a ke jalur Playwright):
// halaman dengan elemen sangat banyak harus tetap menghasilkan snapshot
// valid (teks terbaca) — daftar elemen yang tak selesai dalam anggaran
// waktu diganti catatan elementsNote, bukan kegagalan total.
// Jalankan: bun scripts/headless-088-browser-bigpage-e2e.ts
// (di container: env -u HADAM_DATA_DIR bun /app/scripts/headless-088-browser-bigpage-e2e.ts)
import { createServer, type Server } from "node:http";
import { Effect } from "effect";

const BIG_HTML = (() => {
  const buttons = Array.from({ length: 5000 }, (_, i) => `<button>item-${i}</button>`).join("");
  return `<!doctype html><html><head><title>bigpage</title></head><body><h1>Big page marker</h1>${buttons}<p>tail-marker</p></body></html>`;
})();

const SMALL_HTML =
  "<!doctype html><html><head><title>small</title></head><body><h1>Small</h1><button id=\"b\">Click me</button></body></html>";

async function startServer(html: string): Promise<{ url: string; close: () => Promise<void> }> {
  const server: Server = createServer((_req, res) => {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
    res.end(html);
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("no port");
  return { url: `http://127.0.0.1:${address.port}/`, close: () => new Promise<void>((r) => server.close(() => r())) };
}

type ToolResult = { success: boolean; contentItems: { type: string; text?: string }[] };
type Snap = {
  tabId?: string;
  text?: string;
  elements?: unknown[];
  elementsNote?: string;
};

function parseText(result: ToolResult): Snap {
  const item = result.contentItems[0];
  if (item?.type !== "inputText" || typeof item.text !== "string") return {};
  try {
    return JSON.parse(item.text) as Snap;
  } catch {
    return {};
  }
}

const checks: string[] = [];
function check(name: string, ok: boolean, detail = ""): void {
  checks.push(`${name} ok=${ok}${detail ? ` ${detail}` : ""}`);
  console.log(checks[checks.length - 1]);
  if (!ok) throw new Error(`${name} FAILED ${detail}`);
}

type Host = InstanceType<typeof import("../src/headless/headless-browser-host").HeadlessBrowserHost>;

async function openAndSnapshot(host: Host, url: string): Promise<Snap> {
  const opened = await Effect.runPromise(
    host.handleDynamicTool({
      threadId: "thread-big",
      turnId: "turn-big",
      callId: `call-open-${Math.random()}`,
      namespace: "openbot_browser",
      tool: "open",
      arguments: { url },
      ownerAgentId: "agent-big",
    } as never),
  );
  const snap = parseText(opened as never);
  if (typeof snap.tabId !== "string") return snap;
  const shot = await Effect.runPromise(
    host.handleDynamicTool({
      threadId: "thread-big",
      turnId: "turn-big",
      callId: `call-snap-${Math.random()}`,
      namespace: "openbot_browser",
      tool: "snapshot",
      arguments: { tabId: snap.tabId },
      ownerAgentId: "agent-big",
    } as never),
  );
  return parseText(shot as never);
}

async function main(): Promise<void> {
  const big = await startServer(BIG_HTML);
  const small = await startServer(SMALL_HTML);
  let host: Host | null = null;
  try {
    const mod = await import("../src/headless/headless-browser-host");
    host = new mod.HeadlessBrowserHost({}, {}, undefined, { maxTabs: 4 });
    await host.ready();

    const started = Date.now();
    const bigSnap = await openAndSnapshot(host, big.url);
    const elapsed = Date.now() - started;
    check("BIG_SNAPSHOT_HAS_TEXT", typeof bigSnap.text === "string" && bigSnap.text.includes("Big page marker"), `len=${bigSnap.text?.length}`);
    check("BIG_SNAPSHOT_FAST", elapsed < 20_000, `elapsed=${elapsed}ms`);
    check("BIG_ELEMENTS_BOUNDED", Array.isArray(bigSnap.elements) && bigSnap.elements!.length <= 150, `n=${bigSnap.elements?.length}`);

    const smallSnap = await openAndSnapshot(host, small.url);
    check("SMALL_HAS_ELEMENTS", Array.isArray(smallSnap.elements) && smallSnap.elements!.length > 0, `n=${smallSnap.elements?.length}`);
    check("SMALL_NO_NOTE", smallSnap.elementsNote === undefined, `note=${smallSnap.elementsNote}`);

    console.log("HEADLESS_088_BROWSER_BIGPAGE_OK");
    process.exit(0);
  } catch (error) {
    console.error("HEADLESS_088_BROWSER_BIGPAGE_FAIL", error instanceof Error ? error.message : String(error));
    process.exit(1);
  } finally {
    await host?.dispose().catch(() => undefined);
    await big.close();
    await small.close();
  }
}

main();
