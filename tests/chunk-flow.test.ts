/**
 * Chunks end to end (Shinka, docs/shinka-vision.md §6), scripted with zero
 * tokens through the real handler: the teacher requests a chunk, the
 * composer is gated to the sentence, a sentence that does not hold is
 * rejected by re-requesting, the rewrite is accepted verbatim into the
 * library, and the teacher carries on — Apply waits until the chunk is
 * saved.
 */

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";
import { createFauxCore, fauxAssistantMessage, fauxText, fauxToolCall, type FauxResponseStep } from "@earendil-works/pi-ai";
import { createTeacherAgent } from "../src/agent/teacher-agent.ts";
import { handleChatRequest } from "../src/server/chat-handler.ts";
import { isTurnRunning } from "../src/server/turn-liveness.ts";
import { runningTurn } from "../src/server/turn-runs.ts";
import { chatStore } from "../src/store/chats.ts";
import { jobStore } from "../src/store/jobs.ts";
import { createChunkStore } from "../src/store/chunks.ts";
import { newAnswerResult, needsContinuation, type LhMessage } from "../src/core/native-messages.ts";
import { pendingChunkRequest, unacceptedAttempt } from "../src/core/chunks.ts";
import { pendingApplyProposal } from "../src/core/apply.ts";
import { chunkAttemptText } from "../src/core/contracts/chunks.ts";
import type { PiEngine } from "../src/agent/models.ts";

process.env.OPENROUTER_API_KEY ??= "test-key-presence-gate";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "chunk-flow-"));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const chunkStore = createChunkStore(dir);

function engineOf(steps: FauxResponseStep[]): PiEngine {
	const faux = createFauxCore({});
	faux.setResponses(steps);
	return { model: faux.getModel(), streamFn: faux.streamSimple };
}

function factory(engine: PiEngine): Parameters<typeof handleChatRequest>[1] {
	return (opts) => {
		const chatId = opts.chatId!;
		const record = chatStore.getChat(chatId)!;
		return createTeacherAgent(
			{ chatId, chatStore, jobStore, spawn: () => {}, applyEnabled: record.apply === true, chunkStore },
			{ engine, messages: opts.messages },
		);
	};
}

function post(chatId: string, input: unknown): Request {
	return new Request("http://test/api/chat", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ chatId, input }) });
}

async function waitIdle(chatId: string): Promise<void> {
	const started = Date.now();
	while (isTurnRunning(chatId)) {
		if (Date.now() - started > 8000) throw new Error("turn never settled");
		await new Promise((r) => setTimeout(r, 20));
	}
}

async function turn(chatId: string, input: unknown, build: Parameters<typeof handleChatRequest>[1]): Promise<void> {
	const ack = await handleChatRequest(post(chatId, input), build);
	assert.equal(ack.status, 200, `turn refused: ${ack.status} ${await ack.clone().text()}`);
	const handle = runningTurn(chatId);
	if (handle) await new Response(handle.subscribe()).text();
	await waitIdle(chatId);
}

/** A teaching session in teach, with a two-node plan (Apply on). */
function teachingChat(): string {
	const chat = chatStore.createChat("Chunk flow", undefined, { apply: true });
	chatStore.saveSettings(chat.id, { model: { provider: "openrouter", id: "z-ai/glm-5.3-flash" } });
	chatStore.saveTree(chat.id, { nodes: [{ id: "n1", title: "Ohm's law", milestone: true }, { id: "n2", title: "Dividers" }], edges: [{ from: "n1", to: "n2" }], version: 1 });
	const now = Date.now();
	const messages: LhMessage[] = [
		{ id: "u1", role: "user", content: "teach me voltage dividers", timestamp: now } as LhMessage,
		{ id: "a1", role: "assistant", content: [{ type: "toolCall", id: "pd1", name: "probe_done", arguments: { assessment: { strands: [{ strand: "s", assessment: "a" }] } } }], stopReason: "toolUse", timestamp: now } as unknown as LhMessage,
		{ id: "r1", role: "toolResult", toolCallId: "pd1", toolName: "probe_done", content: [{ type: "text", text: "ok" }], details: { ok: true }, isError: false, timestamp: now } as LhMessage,
		{ id: "a2", role: "assistant", content: [{ type: "toolCall", id: "q1", name: "quiz", arguments: { question: "q", nodeId: "n1", type: "check", options: [{ label: "a" }, { label: "b" }], correctAnswer: "a" } }], stopReason: "toolUse", timestamp: now } as unknown as LhMessage,
		newAnswerResult("q1", "quiz", { kind: "quiz", questionText: "q", dontKnow: false, answers: ["a"], correct: true, answeredAt: new Date().toISOString() }),
		{ id: "a3", role: "assistant", content: [{ type: "text", text: "Exactly right." }], stopReason: "stop", timestamp: now } as unknown as LhMessage,
	];
	chatStore.saveMessages(chat.id, messages);
	return chat.id;
}

const messagesOf = (chatId: string) => chatStore.getChat(chatId)!.messages;
const lastUserText = (context: { messages: Array<{ role: string; content: unknown }> }) => {
	const last = [...context.messages].reverse().find((m) => m.role === "user");
	const content = last?.content;
	return typeof content === "string" ? content : Array.isArray(content) ? (content as Array<{ text?: string }>).map((c) => c.text ?? "").join("") : "";
};

describe("chunks through the handler", () => {
	it("request → gated composer → rejected sentence → re-request → accepted verbatim → Apply only after", async () => {
		const chatId = teachingChat();
		const seen: string[] = [];
		const engine = engineOf([
			// 1. the node landed: request its chunk (ends the turn)
			() => fauxAssistantMessage([fauxText("That node is solid."), fauxToolCall("request_chunk", { nodeId: "n1" }, { id: "rq1" })], { stopReason: "toolUse" }),
			// 2. a sentence that does not hold: point at the flaw and re-request
			(context) => {
				seen.push(lastUserText(context as never));
				return fauxAssistantMessage([fauxText("You left out what resistance does."), fauxToolCall("request_chunk", { nodeId: "n1" }, { id: "rq2" })], { stopReason: "toolUse" });
			},
			// 3. the rewrite holds: Apply is refused while open, then accept, then carry on
			() => fauxAssistantMessage([fauxToolCall("propose_apply", {}, { id: "pa0" })], { stopReason: "toolUse" }),
			() => fauxAssistantMessage([fauxToolCall("accept_chunk", {}, { id: "ac1" })], { stopReason: "toolUse" }),
			() => fauxAssistantMessage([fauxText("Saved. On to dividers.")]),
		]);
		const build = factory(engine);

		await turn(chatId, { type: "text", text: "makes sense" }, build);
		assert.equal(pendingChunkRequest(messagesOf(chatId))?.toolCallId, "rq1");
		assert.equal(needsContinuation(messagesOf(chatId)), false, "the request ended the turn; nothing is owed");

		const blocked = await handleChatRequest(post(chatId, { type: "text", text: "hello?" }), build);
		assert.equal(blocked.status, 400, "while a chunk is requested, only the sentence is accepted");

		await turn(chatId, { type: "chunk-attempt", requestCallId: "rq1", sentence: "Voltage is current" }, build);
		assert.equal(seen[0], chunkAttemptText("Ohm's law", "Voltage is current"));
		assert.equal(pendingChunkRequest(messagesOf(chatId))?.toolCallId, "rq2");
		assert.deepEqual(chunkStore.list(), [], "a rejected sentence is never saved");

		await turn(chatId, { type: "chunk-attempt", requestCallId: "rq2", sentence: "Voltage pushes current through resistance: V = IR" }, build);
		const refusedApply = messagesOf(chatId).find((m) => m.role === "toolResult" && (m as { toolCallId: string }).toolCallId === "pa0") as { isError: boolean } | undefined;
		assert.equal(refusedApply?.isError, true, "compress first: Apply waits for the accept");
		assert.equal(pendingApplyProposal(messagesOf(chatId)), null);
		assert.equal(unacceptedAttempt(messagesOf(chatId)), null);
		const [saved] = chunkStore.list();
		assert.equal(saved?.sentence, "Voltage pushes current through resistance: V = IR");
		assert.equal(saved?.label, "Ohm's law");
		assert.equal(saved?.chatId, chatId);
		assert.ok(saved?.messageIds.includes("a3"), "the span reaches back to the node's teaching");
	});
});
