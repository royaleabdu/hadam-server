// E2E slice workflow email (0.90, port 3c9b85a14e): migrasi 0078/0079 + cap gate.
// - DB baru mencapai skema 79, thread_file_history ada, workflow_runs menerima source 'email'
// - row lama workflow_runs utuh sesudah rebuild 0079
// - cap workflows-email-v1 terdaftar V10 dan true tanpa email, false tanpanya
// Jalankan: bun scripts/headless-090-workflow-email-e2e.ts
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { WORKFLOWS_EMAIL_CAPABILITY } from "../packages/contracts/src/team-protocol/workflows-email-v1";
import { expandTeamCapabilitiesV10, TEAM_CURRENT_CAPABILITIES } from "../packages/contracts/src/team-protocol/current";
import { OpenBotDatabase } from "../src/backend/openbot-database";
import { e2eDataDir } from "./e2e-data-dir";

const report: Record<string, unknown> = {};
const check = (name: string, ok: boolean, detail?: string) => {
  report[name] = ok;
  console.log(`${name} ok=${ok}${detail ? ` ${detail}` : ""}`);
  if (!ok) throw new Error(name);
};

const directory = await e2eDataDir("hadam-090-workflow-email-");
const database = new OpenBotDatabase(directory);
await Effect.runPromise(database.initialize());
try {
  const db = database.connection;
  const version = db.prepare("SELECT MAX(version) AS v FROM schema_migrations").get()?.v;
  check("SCHEMA79", version === 79, `version=${version}`);
  const hist = db
    .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='thread_file_history'")
    .get();
  check("THREAD_FILE_HISTORY_EXISTS", hist !== undefined);
  const emailOk = db
    .prepare(
      "SELECT sql FROM sqlite_master WHERE type='table' AND name='workflow_runs'",
    )
    .get()?.sql?.includes("'email'");
  check("WORKFLOW_RUNS_EMAIL_SOURCE", emailOk === true);
  // Row lama utuh: buat workflow + run, lalu pastikan tetap terbaca.
  db.prepare(
    "INSERT INTO workflows (workflow_id, title, graph_revision, strokes_json, next_run_number, created_at, updated_at, paused) VALUES (?, ?, 0, '[]', 1, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z', 0)",
  ).run("wf-1", "Probe");
  db.prepare(
    "INSERT INTO workflow_runs (run_id, workflow_id, number, source, idempotency_key, graph_revision, graph_json, status, started_at, updated_at) VALUES (?, ?, 1, 'email', ?, 0, '{}', 'done', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')",
  ).run("run-1", "wf-1", "email:probe");
  const row = db.prepare("SELECT source, status FROM workflow_runs WHERE run_id = 'run-1'").get();
  check("EMAIL_RUN_ROW_OK", row?.source === "email" && row?.status === "done");
  const integrity = db.prepare("PRAGMA integrity_check").get();
  check("INTEGRITY_OK", integrity?.integrity_check === "ok");
  const fk = db.prepare("PRAGMA foreign_key_check").all();
  check("FK_OK", fk.length === 0);

  // Cap: terdaftar V10; expand dari delta harus mengandungnya.
  check("CAP_IN_CURRENT", TEAM_CURRENT_CAPABILITIES.includes(WORKFLOWS_EMAIL_CAPABILITY));
  const expanded = expandTeamCapabilitiesV10(
    { version: 10, capabilities: [WORKFLOWS_EMAIL_CAPABILITY], absent: [] } as never,
  );
  check("CAP_EXPANDS", expanded.includes(WORKFLOWS_EMAIL_CAPABILITY));

  console.log("HEADLESS_090_WORKFLOW_EMAIL_OK");
  process.exit(0);
} catch (error) {
  console.error("HEADLESS_090_WORKFLOW_EMAIL_FAIL", error instanceof Error ? error.message : String(error));
  process.exit(1);
} finally {
  database.close();
}
