// E2E slice login headless (F-026): importSignIn nyata (cookie cocok-host +
// storage origin-persis, keduanya ditolak bila tak cocok), prepareSecret +
// submit mengisi field password tanpa secret lewat argumen tool, dan vault
// lokal (VaultService/VaultStore headless) menyimpan login yang bisa di-list
// lewat passwordVault.loginsFor untuk origin yang cocok.
// Halaman tes disajikan HTTP loopback lokal.
// Jalankan di container: env -u HADAM_DATA_DIR bun /app/scripts/headless-browser-login-e2e.ts
// Di Windows lokal: butuh PLAYWRIGHT_GLOBAL; bila tak ada, script SKIP (bukan gagal).
import { createServer, type Server } from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";

const PAGE_HTML = [
  "<!doctype html><html><head><title>login-test</title></head><body>",
  "<h1>Login test</h1>",
  '<form id="login">',
  '<label>User <input id="user" type="text" autocomplete="username"></label>',
  '<label>Pass <input id="pass" type="password" autocomplete="current-password"></label>',
  '<button id="go" type="submit">Sign in</button>',
  "</form>",
  '<div id="who">anonymous</div>',
  "<script>document.getElementById('login').addEventListener('submit',(e)=>{e.preventDefault();document.getElementById('who').textContent='user=' + document.getElementById('user').value;});",
  "try{document.getElementById('who').textContent='ls:'+(localStorage.getItem('session-token')||'none');}catch{}</script>",
  "</body></html>",
].join("");

async function startPageServer(): Promise<{ url: string; origin: string; close: () => Promise<void> }> {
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
  const origin = `http://127.0.0.1:${address.port}`;
  return {
    url: `${origin}/`,
    origin,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

const checks: string[] = [];
function check(name: string, ok: boolean, detail = ""): void {
  checks.push(`${name} ok=${ok}${detail ? ` ${detail}` : ""}`);
  if (!ok) throw new Error(`${name} FAILED ${detail}`);
}

type Snap = { tabId?: string; text?: string; elements?: { ref?: string; name?: string }[] };
function parseText(result: { contentItems: { type: string; text?: string }[] }): Record<string, unknown> {
  const item = result.contentItems[0];
  if (item?.type !== "inputText" || typeof item.text !== "string") return {};
  try {
    return JSON.parse(item.text) as Record<string, unknown>;
  } catch {
    return {};
  }
}

async function main(): Promise<void> {
  let Host: typeof import("../src/headless/headless-browser-host").HeadlessBrowserHost;
  try {
    Host = (await import("../src/headless/headless-browser-host")).HeadlessBrowserHost;
  } catch (error) {
    console.log(`HEADLESS_BROWSER_LOGIN_SKIP import unavailable: ${error instanceof Error ? error.message : String(error)}`);
    return;
  }
  const host = new Host({ maxTabs: 3 });
  if (!(await host.ready())) {
    console.log("HEADLESS_BROWSER_LOGIN_SKIP browser launch unavailable");
    await host.dispose();
    return;
  }
  const page = await startPageServer();
  try {
    const opened = parseText(
      (await Effect.runPromise(
        host.handleDynamicTool({
          threadId: "thread-a",
          turnId: "turn-1",
          callId: "call-open",
          namespace: "openbot_browser",
          tool: "open",
          arguments: { url: page.url },
          ownerAgentId: "agent-a",
        } as never),
      )) as never,
    ) as Snap;
    const tabId = opened.tabId as string;
    check("OPEN_OK", typeof tabId === "string");

    // --- importSignIn: cookie domain cocok + storage origin persis -> terpasang
    const hostName = new URL(page.origin).hostname;
    const imported = await Effect.runPromise(
      host.importSignIn(tabId, [
        {
          name: "session",
          value: "abc123",
          domain: hostName,
          path: "/",
          secure: false,
          httpOnly: false,
          sameSite: "lax",
          expirationDate: null,
        },
        {
          // domain tak terkait halaman -> harus DITOLAK (tidak dihitung)
          name: "evil",
          value: "nope",
          domain: "example.com",
          path: "/",
          secure: true,
          httpOnly: true,
          sameSite: "lax",
          expirationDate: null,
        },
      ], { origin: page.origin, entries: [{ name: "session-token", value: "tok-1" }] }),
    );
    check("IMPORT_COOKIE_FITTING_INSTALLED", imported.cookies === 1, `cookies=${imported.cookies}`);
    check("IMPORT_STORAGE_INSTALLED", imported.storage === 1, `storage=${imported.storage}`);

    // storage origin LAIN -> ditolak (0)
    const wrongOrigin = await Effect.runPromise(
      host.importSignIn(tabId, [], { origin: "https://contoh.invalid", entries: [{ name: "x", value: "y" }] }),
    );
    check("IMPORT_STORAGE_WRONG_ORIGIN_REJECTED", wrongOrigin.storage === 0, `storage=${wrongOrigin.storage}`);

    // --- prepareSecret + submit: password terisi TANPA secret di argumen tool
    const snap = parseText(
      (await Effect.runPromise(
        host.handleDynamicTool({
          threadId: "thread-a",
          turnId: "turn-1",
          callId: "call-snap",
          namespace: "openbot_browser",
          tool: "snapshot",
          arguments: { tabId },
          ownerAgentId: "agent-a",
        } as never),
      )) as never,
    ) as Snap;
    // Nama elemen input bisa kosong (label adalah teks di luar input) — ambil ref
    // dari data-hadam-ref lewat evaluate berdasarkan id elemen yang stabil.
    const passRef = await Effect.runPromise(
      host.handleDynamicTool({
        threadId: "thread-a",
        turnId: "turn-1",
        callId: "call-find",
        namespace: "openbot_browser",
        tool: "evaluate",
        arguments: { tabId, expression: "document.getElementById('pass')?.getAttribute('data-hadam-ref') ?? null" },
        ownerAgentId: "agent-a",
      } as never),
    ).then((r) => parseText(r as never).value as string | null);
    check("SNAPSHOT_HAS_PASSWORD_REF", typeof passRef === "string" && passRef.length > 0, `ref=${String(passRef)}`);

    const prepared = await Effect.runPromise(
      host.prepareSecret({
        threadId: "thread-a",
        turnId: "turn-1",
        callId: "call-secret",
        namespace: "openbot_browser",
        tool: "submit_secret",
        arguments: {
          tabId,
          method: "password",
          targets: [{ kind: "ref", ref: passRef, revision: 1 }],
          submission: "enter",
        },
        ownerAgentId: "agent-a",
      } as never),
    );
    check("PREPARE_SECRET_OK", prepared.request.origin === page.origin, `origin=${prepared.request.origin}`);
    check("PREPARE_SECRET_VAULT_FILLABLE", prepared.vaultFillable === true, `vaultFillable=${prepared.vaultFillable}`);
    check("PREPARE_SECRET_NO_CODE", prepared.withCode === false);

    const submitted = await Effect.runPromise(prepared.submit("s3cr3t-value", true));
    check("SUBMIT_OK", submitted === "submitted", `submitted=${submitted}`);
    const passValue = await Effect.runPromise(
      host.handleDynamicTool({
        threadId: "thread-a",
        turnId: "turn-1",
        callId: "call-eval",
        namespace: "openbot_browser",
        tool: "evaluate",
        arguments: { tabId, expression: "document.getElementById('pass').value" },
        ownerAgentId: "agent-a",
      } as never),
    ).then((r) => parseText(r as never));
    check("PASSWORD_FIELD_FILLED", passValue.value === "s3cr3t-value", `value=${String(passValue.value)}`);

    // --- Vault lokal headless: simpan login, list untuk origin cocok
    const { VaultService } = await import("../src/main/vault-service");
    const { VaultStore } = await import("../src/main/vault-store");
    const { createHeadlessSecretStorage } = await import("../src/headless/secret-storage");
    const dir = mkdtempSync(join(tmpdir(), "hadam-vault-e2e-"));
    const cipher = createHeadlessSecretStorage({ keyPath: join(dir, "secret-storage.key") }).cipher(() => "unavailable");
    check("CIPHER_CAN_PERSIST", cipher.canPersist() === true);
    const vault = new VaultService({ store: new VaultStore(join(dir, "openbot-vault-v1.json"), cipher), canPersist: cipher.canPersist });
    const status = await Effect.runPromise(vault.load());
    check("VAULT_READY", status === "ready", `status=${status}`);
    let vaultSaveError = "";
    try {
      await Effect.runPromise(
        vault.save({
          kind: "login",
          id: null,
          website: page.origin,
          username: "tester@example.test",
          notes: "",
          password: "vault-secret-1",
        } as never),
      );
    } catch (error) {
      vaultSaveError = error instanceof Error ? error.message : String(error);
      console.error(`[e2e] vault.save gagal: ${vaultSaveError}`);
    }
    check("VAULT_SAVE_OK", vaultSaveError === "", vaultSaveError);
    const listed = await Effect.runPromise(vault.logins.loginsFor(page.origin, "agent-a"));
    check("VAULT_LOGIN_LISTED_FOR_ORIGIN", Array.isArray(listed) && listed.length === 1, `count=${listed?.length ?? "null"}`);
    const secret = listed?.[0] ? await Effect.runPromise(vault.logins.secretFor(listed[0].id, page.origin, "password", "agent-a")) : null;
    check("VAULT_SECRET_MATCHES", secret === "vault-secret-1");
    const otherOrigin = await Effect.runPromise(vault.logins.loginsFor("https://lain.invalid", "agent-a"));
    check("VAULT_OTHER_ORIGIN_EMPTY", Array.isArray(otherOrigin) && otherOrigin.length === 0, `count=${otherOrigin?.length ?? "null"}`);

    console.log(checks.join("\n"));
    console.log("HEADLESS_BROWSER_LOGIN_OK");
  } finally {
    await page.close();
    await host.dispose();
  }
}

main().catch((error) => {
  console.error(`HEADLESS_BROWSER_LOGIN_FAIL ${error instanceof Error ? error.message : String(error)}`);
  console.log(checks.join("\n"));
  process.exit(1);
});
