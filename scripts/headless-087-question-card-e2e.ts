// Regression e2e for cherry-pick 0.87 Fase 2 slice 2: question card.
// Proves: host no longer expires unanswered questions at the limit,
// closed-question notes are recorded per chat and prepended to the next
// user delivery, and the detached prompt text says so.
import { readFileSync } from "node:fs";

const results: string[] = [];
const check = (name: string, ok: boolean, detail = "") => {
  results.push(`${name} ${ok ? "ok=true" : "ok=false"}${detail ? ` ${detail}` : ""}`);
  if (!ok) throw new Error(`${name} FAILED ${detail}`);
};

const registry = readFileSync("src/backend/agent/attention-registry.ts", "utf8");
check("NO_EXPIRE_UNANSWERED", !registry.includes("#expireUnanswered") && !registry.includes("expireTimer"));
check("LIMIT_ONLY_DETACHES", registry.includes("if (!pending.questions.some((question) => question.isSecret)) this.#scheduleDetach(request, pending);"));
check("CLOSED_NOTES_STORED", registry.includes("#closedQuestions") && registry.includes("noteClosedQuestions") && registry.includes("takeClosedQuestions"));
check("CLOSED_ON_DETACHED_EXPIRE", registry.includes("this.#noteClosedPrompt(pending)"));

const { detachedPromptResult, closedQuestionsNote, closedQuestionTitle } = await import(
  "../src/backend/agent/prompts.ts"
);
const note = detachedPromptResult("user-input" as never);
check("DETACHED_NOTE_UPDATED", JSON.stringify(note).includes("until the user answers it"));
const closed = closedQuestionsNote(["Pick a color?"]);
check("CLOSED_NOTE_TEXT", closed.includes("closed with no answer") && closed.includes("Pick a color?") && closed.includes("Do not tell the user to use that card"));
check("CLOSED_TITLE", closedQuestionTitle([{ question: "Long?", header: "H" } as never], false) === "Long?");

const { deliveryPromptInput } = await import("../src/backend/agent/delivery-content.ts");
const ctx: any = {
  delivery: {
    id: "d1",
    recipientAgentId: "ag1",
    sender: { kind: "user" },
    text: "hello again",
    attachments: [],
    expectsReply: undefined,
    replyToMessageId: null,
  },
  managedAttachments: [],
};
const sources: any = { agentNames: new Map(), snapshot: { messages: [] }, closedQuestions: ["Pick a color?"] };
const items = deliveryPromptInput(ctx, sources) as any[];
const framed = JSON.stringify(items);
check("DELIVERY_CARRIES_NOTE", framed.includes("closed with no answer") && framed.includes("hello again"));

const service = readFileSync("src/backend/agent-service.ts", "utf8");
check("SERVICE_NOTES_WIRED", service.includes("#closedQuestionNotes") && service.includes("takeClosedQuestions(agent.id, targetThreadId)") && service.includes("#returnClosedQuestions"));

console.log(results.join("\n"));
console.log("HEADLESS_087_QUESTION_CARD_OK");
