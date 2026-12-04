import { chmod, mkdir } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { Effect } from "effect";
import { createOpenBotLogger } from "@openbot/logging";
import { createHeadlessCentralAuthManager } from "./account-access";
import { createControlServer } from "./control-server";
import { createHostStub } from "./host-stub";

const logger = createOpenBotLogger("headless-entry");
const CONTROL_SOCKET_FILE = "control.sock";
const VERSION = process.env.HADAM_VERSION?.trim() || "0.0.0";

function dataDir(): string {
  return process.env.HADAM_DATA_DIR?.trim() || "/data";
}

function runtimeDir(): string {
  const fromEnv = process.env.XDG_RUNTIME_DIR?.trim() ?? "";
  if (isAbsolute(fromEnv)) return fromEnv;
  return join(dataDir(), "run");
}

async function main(): Promise<void> {
  const centralAuth = createHeadlessCentralAuthManager({ confirmSessionAtStart: false });
  const host = createHostStub();
  const control = createControlServer({
    version: VERSION,
    centralAuth,
    host,
    onError: (message, error) => logger.warn(`${message} ${error instanceof Error ? error.message : String(error)}`),
  });

  await Effect.runPromise(centralAuth.initialize());

  const tcp = process.env.HADAM_CONTROL_TCP?.trim() ?? "";
  if (/^[0-9]+$/u.test(tcp)) {
    await control.listenTcp(Number(tcp));
    logger.info(`Hadam control (dev TCP) is listening on 127.0.0.1:${tcp}.`);
  } else {
    const dir = runtimeDir();
    await mkdir(dir, { recursive: true, mode: 0o700 });
    await chmod(dir, 0o700);
    const socketPath = join(dir, CONTROL_SOCKET_FILE);
    await control.listen(socketPath);
    logger.info(`Hadam control socket is listening at ${socketPath}.`);
  }

  await Effect.runPromise(host.start(false));
}

main().catch((error) => {
  logger.warn(`The headless server failed to start: ${error instanceof Error ? error.stack : String(error)}`);
  process.exit(1);
});