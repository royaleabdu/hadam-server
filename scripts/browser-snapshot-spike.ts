// F3 spike: verifikasi deterministik HeadlessBrowserHost snapshot (teks + elemen + ref).
// Jalankan di container: bun /app/scripts/browser-snapshot-spike.ts [URL]
// Sukses mencetak "SNAPSHOT_SPIKE_OK" + ringkasan; gagal -> exit non-zero.
import { Effect } from "effect";
import { HeadlessBrowserHost } from "../src/headless/headless-browser-host";

const url = process.argv[2]?.trim() || "https://example.com";
const threadId = "spike-thread";
const turnId = "spike-turn";

function log(step: string, detail?: unknown): void {
  if (detail === undefined) console.log(`[snapshot-spike] ${step}`);
  else console.log(`[snapshot-spike] ${step}: ${JSON.stringify(detail)}`);
}

async function main(): Promise<void> {
  const host = new HeadlessBrowserHost({ maxTabs: 2 });
  try {
    log("open", url);
    const opened = await Effect.runPromise(
      host.handleDynamicTool({
        threadId,
        turnId,
        callId: "1",
        namespace: "openbot_browser",
        tool: "open",
        arguments: { url },
      } as any),
    );
    const openText = opened.contentItems[0]?.type === "inputText" ? JSON.parse(opened.contentItems[0].text) : null;
    const tabId = openText?.tabId;
    log("opened", { tabId, textLen: openText?.text?.length, elements: openText?.elements?.length });
    if (!tabId) throw new Error("open did not return a tabId");

    const snap = await Effect.runPromise(
      host.handleDynamicTool({
        threadId,
        turnId,
        callId: "2",
        namespace: "openbot_browser",
        tool: "snapshot",
        arguments: { tabId },
      } as any),
    );
    const data = snap.contentItems[0]?.type === "inputText" ? JSON.parse(snap.contentItems[0].text) : null;
    const textLen = typeof data?.text === "string" ? data.text.length : 0;
    const elementCount = Array.isArray(data?.elements) ? data.elements.length : 0;
    log("snapshot", { revision: data?.revision, textLen, elementCount, firstElements: data?.elements?.slice(0, 3) });
    if (textLen === 0) throw new Error("snapshot text is empty");
    if (elementCount === 0) throw new Error("snapshot elements is empty (F3 target)");

    console.log("SNAPSHOT_SPIKE_OK");
  } finally {
    await host.dispose();
  }
}

main().catch((error) => {
  console.error("SNAPSHOT_SPIKE_FAIL", error);
  process.exit(1);
});