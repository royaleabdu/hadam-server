// Regresi headless skill tools: AgentService harus menerima localSkillTools agar
// create_skill/list_local_skills bekerja (sebelumnya router throw
// "Local skill tools are unavailable." karena server-main tidak me-wire getter ini).
// Jalankan: bun scripts/headless-skill-tools-e2e.ts
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { OpenBotDatabase } from "../src/backend/openbot-database";
import { AgentStore } from "../src/backend/agent-store";
import { MailboxStore } from "../src/backend/mailbox-store";
import { AgentService } from "../src/backend/agent-service";
import { createHeadlessCentralAuthManager } from "../src/headless/account-access";
import { buildHeadlessAdminServices } from "../src/headless/headless-admin-services";
import { runLocalSkillTool, type LocalSkillTools } from "../src/backend/agent/skill-tools";

function makeStub(): unknown {
  const fn = (): unknown => makeStub();
  return new Proxy(fn, {
    get: () => makeStub(),
    apply: () => makeStub(),
    construct: () => makeStub() as object,
  });
}

async function main(): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), "hadam-skill-tools-"));
  const database = new OpenBotDatabase(dir, undefined);
  const store = new AgentStore(dir, join(dir, "OpenBot"), database);
  await Effect.runPromise(store.initialize());
  const mailbox = new MailboxStore(dir, store.sharedRoot, store.database);
  await Effect.runPromise(mailbox.initialize());

  const agent = await Effect.runPromise(
    store.createAgent({ name: "Skill Tester", description: "", avatarSeed: "skill-tools-e2e", avatarHue: null }),
  );
  console.log(`AGENT ${agent.id}`);
  console.log(`WORKSPACE ${agent.workspacePath}`);

  // Tiru urutan server-main.ts: getter diteruskan saat konstruksi, diisi setelah admin services jadi.
  let headlessLocalSkillTools: LocalSkillTools | undefined;
  const agents = new AgentService({
    store,
    mailbox,
    browser: makeStub() as never,
    localSkillTools: () => {
      if (!headlessLocalSkillTools) throw new Error("Local skill tools are not ready yet.");
      return headlessLocalSkillTools;
    },
  });
  await Effect.runPromise(agents.initialize());

  const centralAuth = createHeadlessCentralAuthManager({ confirmSessionAtStart: false });
  await Effect.runPromise(centralAuth.initialize());
  const admin = await buildHeadlessAdminServices({ centralAuth, agents, dataDir: dir });
  headlessLocalSkillTools = admin.localSkillTools;

  // Folder skill valid di dalam workspace agent (path sumber harus relatif).
  const skillDir = join(agent.workspacePath, "issuer-intelligence");
  await mkdir(skillDir, { recursive: true });
  await writeFile(
    join(skillDir, "SKILL.md"),
    [
      "---",
      "name: issuer-intelligence",
      "description: Analyze issuers and recommendations for a headless regression test.",
      "---",
      "",
      "# Issuer Intelligence",
      "",
      "Use this skill to summarize an issuer from supplied facts.",
      "",
    ].join("\n"),
    "utf8",
  );

  const filter = (id: string | undefined) => agents.listAgents().find((candidate) => candidate.id === id)?.id ?? agent.id;
  const created = (await Effect.runPromise(
    runLocalSkillTool(admin.localSkillTools, agent.id, "create_skill", { sourcePath: "issuer-intelligence" }, filter),
  )) as { id?: string; slug?: string; name?: string };
  console.log(`CREATE_SKILL ${JSON.stringify({ id: created.id, slug: created.slug, name: created.name })}`);

  const listed = (await Effect.runPromise(
    runLocalSkillTool(admin.localSkillTools, agent.id, "list_local_skills", {}, filter),
  )) as { skills?: { slug?: string }[] } | { slug?: string }[];
  const listedCount = Array.isArray(listed) ? listed.length : (listed.skills?.length ?? 0);
  console.log(`LIST_LOCAL_SKILLS ${listedCount}`);

  const installed = await Effect.runPromise(admin.localSkillTools.listInstalled(agent.id));
  const installedSlugs = installed.map((skill) => skill.name);
  console.log(`INSTALLED ${JSON.stringify(installedSlugs)}`);

  const ok =
    typeof created.id === "string" &&
    created.id.startsWith("local-skill-") &&
    created.slug === "issuer-intelligence" &&
    listedCount >= 1 &&
    installed.length >= 1;
  console.log(ok ? "HEADLESS_SKILL_TOOLS_OK" : "HEADLESS_SKILL_TOOLS_UNEXPECTED");
  process.exit(ok ? 0 : 1);
}

main().catch((error) => {
  console.error("HEADLESS_SKILL_TOOLS_FAIL", error);
  process.exit(1);
});
