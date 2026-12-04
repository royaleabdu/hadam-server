import { Effect } from "effect";
import { DatabaseCore } from "../src/backend/database/database-core";

async function main(): Promise<void> {
  const userDataPath = process.env.HADAM_DATA_DIR?.trim() || "/data";
  const core = new DatabaseCore({ userDataPath, checkIntegrity: null });
  await Effect.runPromise(core.initialize());
  const row = core.connection.prepare("SELECT count(*) AS n FROM sqlite_master WHERE type='table'").get() as { n: number };
  console.log(`DB_TABLES ${row.n}`);
  const agents = core.connection.prepare("SELECT count(*) AS n FROM projection_agents").get() as { n: number };
  console.log(`DB_AGENTS ${agents.n}`);
  core.close();
  console.log(row.n > 0 ? "DB_OPEN_OK" : "DB_OPEN_EMPTY");
  process.exit(row.n > 0 ? 0 : 1);
}

main().catch((error) => {
  console.error("DB_OPEN_FAIL", error);
  process.exit(1);
});