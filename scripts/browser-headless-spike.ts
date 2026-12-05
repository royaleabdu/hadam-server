// F0 spike (opsi B): buktikan Chromium headless + Playwright jalan di container.
// Jalankan: bun scripts/browser-headless-spike.ts
// Target: goto -> snapshot aksesibilitas -> click -> verifikasi perubahan.
// Sukses mencetak "BROWSER_SPIKE_OK" dan exit 0; gagal apa pun -> exit non-zero.
import { createRequire } from "node:module";
import { join } from "node:path";

const globalRoot = process.env.PLAYWRIGHT_GLOBAL?.trim() || "/usr/local/lib/node_modules";
// ESM tak pakai NODE_PATH; createRequire menemukan modul global via path anchor.
// Tipe sengaja longgar (any): spike tak mengimpor tipe Playwright saat typecheck lokal.
const require = createRequire(join(globalRoot, "noop.cjs"));
const { chromium } = require("playwright") as { chromium: any };

function log(step: string, detail?: unknown): void {
  if (detail === undefined) console.log(`[spike] ${step}`);
  else console.log(`[spike] ${step}: ${JSON.stringify(detail)}`);
}

async function main(): Promise<void> {
  log("launch");
  const browser = await chromium.launch({
    headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"],
  });
  try {
    const context = await browser.newContext();
    const page = await context.newPage();

    // Data URL lokal (tanpa jaringan) agar spike deterministik.
    const html = `<!doctype html><html><body>
      <h1 id="title">Hello Hadam</h1>
      <button id="btn" onclick="document.getElementById('title').textContent='Clicked'">Click me</button>
    </body></html>`;
    log("goto");
    await page.goto(`data:text/html,${encodeURIComponent(html)}`, { waitUntil: "load" });

    const titleBefore = await page.locator("#title").textContent();
    log("titleBefore", titleBefore);
    if (titleBefore !== "Hello Hadam") throw new Error(`unexpected title before: ${titleBefore}`);

    // Snapshot aksesibilitas (yang akan dipakai model untuk memahami halaman).
    log("snapshot");
    const snapshot = await page.accessibility.snapshot();
    if (!snapshot) throw new Error("accessibility snapshot is null");
    log("snapshotRoot", { role: (snapshot as { role?: string }).role });

    log("click");
    await page.locator("#btn").click();

    const titleAfter = await page.locator("#title").textContent();
    log("titleAfter", titleAfter);
    if (titleAfter !== "Clicked") throw new Error(`click did not change title: ${titleAfter}`);

    // Tab kedua (bukti multi-tab, default 2).
    log("secondTab");
    const page2 = await context.newPage();
    await page2.goto(`data:text/html,<h1>Tab2</h1>`, { waitUntil: "load" });
    const t2 = await page2.locator("h1").textContent();
    log("tab2Title", t2);
    if (t2 !== "Tab2") throw new Error(`unexpected tab2 title: ${t2}`);

    await context.close();
    console.log("BROWSER_SPIKE_OK");
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error("BROWSER_SPIKE_FAIL", error);
  process.exit(1);
});