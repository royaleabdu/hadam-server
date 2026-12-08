// Regresi headless C8 (0.86.1): satu delivery yang menunjuk pesan yang hilang
// tidak boleh mematahkan daftar agent/antrian. Skenario upstream: pesan hilang
// SETELAH load (baris pesan terhapus belakangan) — jalur read (listQueue,
// listActiveQueues, listRuntimeWork, senderAgentIdsForRecipient) melewatkan
// delivery itu dengan log warn-once, dan unresolvedAgentIds tetap melaporkannya
// tanpa memuat pesan. Di sini kerusakan disimulasikan dengan menghapus baris
// pesan dari proyeksi DB persis seperti kehilangan nyata di produksi.
// Jalankan: bun scripts/headless-mailbox-missing-e2e.ts
import { join } from "node:path";
import { Effect } from "effect";
import { OpenBotDatabase } from "../src/backend/openbot-database";
import { AgentStore } from "../src/backend/agent-store";
import { MailboxStore } from "../src/backend/mailbox-store";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { e2eDataDir } from "./e2e-data-dir";

async function main(): Promise<void> {
  const dir = await e2eDataDir("hadam-mailbox-missing-");
  const database = new OpenBotDatabase(dir, undefined);
  const store = new AgentStore(dir, join(dir, "OpenBot"), database);
  await Effect.runPromise(store.initialize());

  const agentA = await runCauseEffect(
    store.createAgent({ name: "Missing Tester A", description: "e2e", avatarSeed: "missing-a", avatarHue: null }),
  );
  const agentB = await runCauseEffect(
    store.createAgent({ name: "Missing Tester B", description: "e2e", avatarSeed: "missing-b", avatarHue: null }),
  );
  const AGENT = agentA.id;
  const OTHER = agentB.id;
  console.log(`AGENTS_CREATED ${AGENT} ${OTHER}`);

  // State valid penuh lewat jalur persist store: 1 pesan dari OTHER untuk AGENT
  // (delivery valid) + 1 pesan lagi yang akan dibuat yatim di langkah berikut.
  database.replaceMailboxState(
    "seed",
    {
      version: 3,
      messages: [
        {
          id: "msg-valid",
          sender: { kind: "agent", agentId: OTHER },
          text: "hello from other",
          attachments: [],
          replyToMessageId: null,
          createdAt: "2026-12-08T00:00:00.000Z",
        },
        {
          id: "msg-doomed",
          sender: { kind: "user" },
          text: "this message will go missing",
          attachments: [],
          replyToMessageId: null,
          createdAt: "2026-12-08T00:00:01.000Z",
        },
      ],
      deliveries: [
        {
          id: "del-valid",
          messageId: "msg-valid",
          recipientAgentId: AGENT,
          queueOrder: 0,
          status: "queued",
          turnId: null,
          error: null,
          createdAt: "2026-12-08T00:00:00.000Z",
        },
        {
          id: "del-doomed",
          messageId: "msg-doomed",
          recipientAgentId: AGENT,
          queueOrder: 1,
          status: "running",
          turnId: "turn-1",
          error: null,
          createdAt: "2026-12-08T00:00:01.000Z",
        },
      ],
      drafts: [],
      generatedAttachments: [],
      pausedAgentIds: [],
      idempotency: {},
      reactions: [],
    } as never,
    "mailbox.seeded",
  );

  const mailbox = new MailboxStore(dir, store.sharedRoot, store.database);
  await Effect.runPromise(mailbox.initialize());
  console.log("MAILBOX_INITIALIZED");

  const beforeIds = mailbox.listQueue(AGENT).deliveries.map((delivery) => delivery.id);
  console.log(`BEFORE ids=${JSON.stringify(beforeIds)}`);

  // Rusak seperti produksi: hapus baris pesan dari proyeksi DB (FK dari delivery
  // ke pesan dinonaktifkan oleh skema untuk kasus ini melalui urutan tulis
  // store; di sini kita meniru hilangnya baris pesan secara langsung).
  database.connection.exec("PRAGMA foreign_keys = OFF");
  const deleted = database.connection
    .prepare("DELETE FROM projection_mailbox_messages WHERE message_id = ?")
    .run("msg-doomed");
  database.connection.exec("PRAGMA foreign_keys = ON");
  console.log(`MESSAGE_ROW_DELETED changes=${deleted.changes}`);

  // 3b) Jalur tanpa pesan (pesan hilang setelah load): store pertama masih
  //     memuat delivery-nya di memori; unresolvedAgentIds melaporkannya tanpa
  //     memuat pesan, dan sender reads melewatkannya tanpa throw.
  const unresolvedBeforeReload = mailbox.unresolvedAgentIds();
  const unresolvedOk = unresolvedBeforeReload.has(AGENT);
  console.log(`UNRESOLVED_BEFORE_RELOAD ${JSON.stringify([...unresolvedBeforeReload])} ok=${unresolvedOk}`);

  const mailbox2 = new MailboxStore(dir, store.sharedRoot, store.database);
  await Effect.runPromise(mailbox2.initialize());
  console.log("MAILBOX_RELOADED_AFTER_DELETE");

  // 1) listQueue: delivery yatim dilewati, yang valid bertahan, tanpa throw.
  const queue = mailbox2.listQueue(AGENT);
  const queueIds = queue.deliveries.map((delivery) => delivery.id);
  const loadOk = queueIds.includes("del-valid") && !queueIds.includes("del-doomed");
  console.log(`LIST_QUEUE ids=${JSON.stringify(queueIds)} ok=${loadOk}`);

  // 2) listActiveQueues tidak throw dan hanya membawa yang valid.
  const active = mailbox2.listActiveQueues([AGENT, OTHER], new Map());
  const activeIds = active.flatMap((snapshot) => snapshot.deliveries.map((delivery) => delivery.id));
  const activeOk = activeIds.includes("del-valid") && !activeIds.includes("del-doomed");
  console.log(`LIST_ACTIVE_QUEUES ids=${JSON.stringify(activeIds)} ok=${activeOk}`);

  // 3) senderAgentIdsForRecipient tidak throw; pengirim valid tetap terbaca.
  const senders = mailbox2.senderAgentIdsForRecipient(AGENT);
  const sendersOk = senders.includes(OTHER);
  console.log(`SENDER_IDS ${JSON.stringify(senders)} ok=${sendersOk}`);

  // 4) Setelah reload, orphan sudah dibuang saat load (skippedRows di log);
  //    unresolvedAgentIds pada store kedua memang kosong — itu perilaku yang
  //    benar, bukan kegagalan. Bukti tanpa-pesan ada di langkah 3b di atas.
  const unresolved = mailbox2.unresolvedAgentIds();
  console.log(`UNRESOLVED_AFTER_LOAD ${JSON.stringify([...unresolved])}`);

  // 5) listRuntimeWork melewatkan delivery yatim dengan aman.
  const runtime = mailbox2.listRuntimeWork([AGENT, OTHER], new Map());
  const runtimeOk = !runtime.some((item) => item.id === "del-doomed");
  console.log(`LIST_RUNTIME_WORK count=${runtime.length} noDoomed=${runtimeOk}`);

  const ok = loadOk && activeOk && sendersOk && unresolvedOk && runtimeOk;
  console.log(ok ? "HEADLESS_MAILBOX_MISSING_OK" : "HEADLESS_MAILBOX_MISSING_UNEXPECTED");
  process.exit(ok ? 0 : 1);
}

main().catch((error) => {
  console.error("HEADLESS_MAILBOX_MISSING_FAIL", error);
  process.exit(1);
});
