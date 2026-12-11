import type { BrowserTab } from "@openbot/contracts/ipc";
import { INPUT_LIMITS } from "@openbot/contracts/input-limits";
import { teamBrowserTabs } from "../src/main/team-api/route-browser";

const report: Record<string, unknown> = {};
const check = (name: string, ok: boolean, detail?: string) => {
  report[name] = ok;
  console.log(`${name} ok=${ok}${detail ? ` ${detail}` : ""}`);
  if (!ok) throw new Error(name);
};

const tab = (id: string, title: string, url: string): BrowserTab =>
  ({
    id,
    ownerBotId: "agent-a",
    ownerAgentId: "agent-a",
    title,
    url,
    loading: false,
    viewport: { mode: "window", width: 0, height: 0, deviceScaleFactor: 1, preset: null },
  }) as BrowserTab;

try {
  // Short tabs pass through untouched (same array reference).
  const short = [tab("t1", "Example", "https://example.com/")];
  check("SHORT_TABS_UNTOUCHED", teamBrowserTabs(short) === short);

  // Long title is cut on grapheme boundaries at the 2000-char limit.
  const longTitle = "x".repeat(5000);
  const fittedTitle = teamBrowserTabs([tab("t2", longTitle, "https://example.com/")])[0]!;
  check("LONG_TITLE_CUT", fittedTitle.title.length <= 2000, `len=${fittedTitle.title.length}`);
  check("LONG_TITLE_PREFIX", longTitle.startsWith(fittedTitle.title));

  // Emoji (surrogate pairs / grapheme clusters) are never split.
  const emojiTitle = "😀".repeat(3000);
  const fittedEmoji = teamBrowserTabs([tab("t3", emojiTitle, "https://example.com/")])[0]!;
  check("EMOJI_NOT_SPLIT", [...fittedEmoji.title].every((ch) => ch === "😀") && fittedEmoji.title.length <= 2000, `len=${fittedEmoji.title.length}`);

  // Long URL collapses to its origin.
  const longUrl = `https://example.com/${"a".repeat(INPUT_LIMITS.browserUrl)}`;
  const fittedUrl = teamBrowserTabs([tab("t4", "ok", longUrl)])[0]!;
  check("LONG_URL_TO_ORIGIN", fittedUrl.url === "https://example.com", `url=${fittedUrl.url}`);

  // Unparseable long URL becomes empty (never throws).
  const weird = teamBrowserTabs([tab("t5", "ok", "not a url ".repeat(1000))])[0]!;
  check("BAD_URL_EMPTY", weird.url === "", `url=${weird.url.slice(0, 20)}`);

  // Title exactly at the limit stays; one over is cut.
  const exact = "y".repeat(2000);
  check("EXACT_LIMIT_KEPT", teamBrowserTabs([tab("t6", exact, "https://example.com/")])[0]!.title === exact);
  const over = teamBrowserTabs([tab("t7", "z".repeat(2001), "https://example.com/")])[0]!;
  check("ONE_OVER_CUT", over.title.length === 2000);

  // Mixed list: only the long ones change.
  const mixed = teamBrowserTabs([tab("a", "short", "https://a.example/"), tab("b", longTitle, longUrl)]);
  check("MIXED_LIST", mixed[0]!.title === "short" && mixed[1]!.title.length <= 2000 && mixed[1]!.url === "https://example.com");

  console.log("HEADLESS_088_BROWSER_SLOT_OK");
  process.exit(0);
} catch (error) {
  console.error("HEADLESS_088_BROWSER_SLOT_FAIL", error instanceof Error ? error.message : String(error));
  process.exit(1);
}
