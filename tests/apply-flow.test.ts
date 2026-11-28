/**
 * The Apply phase end to end (Shinka, docs/shinka-vision.md §4), scripted
 * with zero tokens through the real handler: the teacher proposes, the
 * learner says Not yet, the teacher proposes again, the learner starts, the
 * MENTOR runs (asks, locks, reads the report, passes), and the completed
 * session refuses every further input. A second session is abandoned
 * through the turn-less route.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createFauxCore, fauxAssistantMessage, fauxText, fauxToolCall, type FauxResponseStep } from "@earendil-works/pi-ai";
import { createMentorAgent, createTeacherAgent } from "../src/agent/teacher-agent.ts";
import { handleChatRequest } from "../src/server/chat-handler.ts";
import { isTurnRunning } from "../src/server/turn-liveness.ts";
import { runningTurn } from "../src/server/turn-runs.ts";
import { chatStore } from "../src/store/chats.ts";
import { jobStore } from "../src/store/jobs.ts";
import { newAnswerResult, needsContinuation, type LhMessage } from "../src/core/native-messages.ts";
import { activeProjectLock, applyStarted, pendingApplyProposal, projectAbandoned, sessionComplete } from "../src/core/apply.ts";
import { conversationAgentFor, phaseAt3Lh } from "../src/core/phases.ts";
import { APPLY_NOT_YET_TEXT, APPLY_START_TEXT } from "../src/core/contracts/apply.ts";
import { SESSION_COMPLETE_ERROR } from "../src/core/input-events.ts";
import type { PiEngine } from "../src/agent/models.ts";

const abandonRoute = await import("../app/api/chats/[id]/abandon/route.ts");
const sideChatsRoute = await import("../app/api/chats/[id]/side-chats/route.ts");
const chatsRoute = await import("../app/api/chats/route.ts");

process.env.OPENROUTER_API_KEY ??= "test-key-presence-gate";

const LOCK = {
	title: "Build a voltage divider",
	brief: "Build one on a breadboard and measure it.",
	deliverables: ["A photo of the circuit", "Your measured voltages"],
	hiddenChecks: ["Why the ratio depends only on the resistor ratio", "What loading does to the output"],
};

function engineOf(steps: FauxResponseStep[]): PiEngine {
	const faux = createFauxCore({});
	faux.setResponses(steps);
	return { model: faux.getModel(), streamFn: faux.streamSimple };
}

/** The real agents, chosen by the handler's conversation-agent seam. */
function factory(engine: PiEngine): Parameters<typeof handleChatRequest>[1] {
	return (opts) => {
		const chatId = opts.chatId!;
		const record = chatStore.getChat(chatId)!;
		const ctx = { chatId, chatStore, jobStore, spawn: () => {} };
		if (opts.agent === "mentor") return createMentorAgent(ctx, { engine, messages: opts.messages });
		return createTeacherAgent({ ...ctx, applyEnabled: record.apply === true }, { engine, messages: opts.messages });
	};
}

function post(chatId: string, input: unknown): Request {
	return new Request("http://test/api/chat", {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ chatId, input }),
	});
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

/** A teaching session that reached teach (a concluded probe + an answered tagged check). */
function teachingChat(apply: boolean): string {
	const chat = chatStore.createChat("Apply flow", undefined, { apply });
	chatStore.saveSettings(chat.id, { model: { provider: "openrouter", id: "z-ai/glm-5.3-flash" } });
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

describe("creation stores the per-session Apply choice", () => {
	it("teach sessions keep apply:true; off and practice sessions store nothing (absent reads OFF)", async () => {
		const create = async (body: Record<string, unknown>) => {
			const res = await chatsRoute.POST(new Request("http://test/api/chats", { method: "POST", body: JSON.stringify(body) }));
			return chatStore.getChat(((await res.json()) as { id: string }).id)!;
		};
		assert.equal((await create({ title: "On", apply: true })).apply, true);
		assert.equal((await create({ title: "Off", apply: false })).apply, undefined);
		assert.equal((await create({ title: "Practice", kind: "practice", apply: true })).apply, undefined);
	});
});

describe("the Apply phase through the handler", () => {
	it("propose → Not yet → propose → Start → mentor asks, locks, defends, passes → read-only", async () => {
		const chatId = teachingChat(true);
		const prompts: string[] = [];
		const sawTexts: string[] = [];
		// Pi seeds the system prompt as the context's leading system message.
	const systemOf = (context: unknown) => {
		const c = context as { systemPrompt?: string; messages: Array<{ role: string; content: unknown }> };
		const sys = c.messages.find((m) => m.role === "system");
		const content = sys?.content;
		return c.systemPrompt ?? (typeof content === "string" ? content : Array.isArray(content) ? (content as Array<{ text?: string }>).map((x) => x.text ?? "").join("") : "");
	};
	const lastUserText = (context: { messages: Array<{ role: string; content: unknown }> }) => {
			const last = [...context.messages].reverse().find((m) => m.role === "user");
			const content = last?.content;
			return typeof content === "string" ? content : Array.isArray(content) ? (content as Array<{ text?: string }>).map((c) => c.text ?? "").join("") : "";
		};
		const engine = engineOf([
			// 1. teacher proposes
			() => fauxAssistantMessage([fauxText("You have the whole idea now."), fauxToolCall("propose_apply", { note: "Ready to build one?" }, { id: "prop1" })], { stopReason: "toolUse" }),
			// 2. teacher reacts to Not yet
			(context) => { sawTexts.push(lastUserText(context as never)); return fauxAssistantMessage([fauxText("Let's do one more example.")]); },
			// 3. teacher proposes again (after the learner's text)
			() => fauxAssistantMessage([fauxToolCall("propose_apply", {}, { id: "prop2" })], { stopReason: "toolUse" }),
			// 4. the MENTOR's first turn (on Start)
			(context) => { prompts.push(systemOf(context)); sawTexts.push(lastUserText(context as never)); return fauxAssistantMessage([fauxText("Do you have a project of your own in mind?")]); },
			// 5. mentor locks, then speaks
			() => fauxAssistantMessage([fauxToolCall("project_lock", LOCK, { id: "lock1" })], { stopReason: "toolUse" }),
			() => fauxAssistantMessage([fauxText("Go build it and come back with your report.")]),
			// 6. report → a wrong verdict (count mismatch) retried, then passed
			(context) => { prompts.push(systemOf(context)); return fauxAssistantMessage([fauxToolCall("project_verdict", { demonstrated: "x", repaired: "", checkCoverage: ["only one"] }, { id: "v1" })], { stopReason: "toolUse" }); },
			() => fauxAssistantMessage([fauxToolCall("project_verdict", { demonstrated: "Built and explained it", repaired: "Loading", checkCoverage: ["Explained the ratio", "Repaired, then re-shown"] }, { id: "v2" })], { stopReason: "toolUse" }),
			() => fauxAssistantMessage([fauxText("Well done.")]),
		]);
		const build = factory(engine);

		await turn(chatId, { type: "text", text: "I think I've got it" }, build);
		assert.equal(pendingApplyProposal(messagesOf(chatId))?.toolCallId, "prop1");
		assert.equal(needsContinuation(messagesOf(chatId)), false, "the proposal ended the turn; nothing is owed");

		// While the proposal waits, only its decision is accepted.
		const blocked = await handleChatRequest(post(chatId, { type: "text", text: "hello?" }), build);
		assert.equal(blocked.status, 400);
		const wrong = await handleChatRequest(post(chatId, { type: "apply-decision", proposalCallId: "nope", start: true }), build);
		assert.equal(wrong.status, 400);

		await turn(chatId, { type: "apply-decision", proposalCallId: "prop1", start: false, text: "one more example" }, build);
		assert.equal(sawTexts[0], `${APPLY_NOT_YET_TEXT} What I'd like more of: one more example`);
		assert.equal(applyStarted(messagesOf(chatId)), false);
		assert.equal(conversationAgentFor(chatStore.getChat(chatId)!), "teacher");

		await turn(chatId, { type: "text", text: "Okay, now I'm ready" }, build);
		assert.equal(pendingApplyProposal(messagesOf(chatId))?.toolCallId, "prop2");

		await turn(chatId, { type: "apply-decision", proposalCallId: "prop2", start: true }, build);
		assert.equal(phaseAt3Lh(messagesOf(chatId)), "apply");
		assert.equal(conversationAgentFor(chatStore.getChat(chatId)!), "mentor");
		assert.equal(sawTexts[1], APPLY_START_TEXT);
		assert.match(prompts[0]!, /# The mentor/, "the mentor's own prompt composed");
		assert.match(prompts[0]!, /No project is locked yet/);

		await turn(chatId, { type: "text", text: "No idea — suggest one" }, build);
		assert.equal(activeProjectLock(messagesOf(chatId))?.toolCallId, "lock1");

		await turn(chatId, { type: "text", text: "Here's my report: ~/divider/photo.jpg" }, build);
		assert.match(prompts[1]!, /What loading does to the output/, "the active lock (hidden checks included) rides the mentor's prompt");
		const v1 = messagesOf(chatId).find((m) => m.role === "toolResult" && (m as { toolCallId: string }).toolCallId === "v1") as { isError: boolean } | undefined;
		assert.equal(v1?.isError, true, "a verdict with the wrong coverage count is refused");
		assert.equal(sessionComplete(messagesOf(chatId)), true);

		// Read-only: the turn route, the abandon route and side chats refuse.
		const after = await handleChatRequest(post(chatId, { type: "text", text: "one more thing" }), build);
		assert.equal(after.status, 409);
		assert.equal(((await after.json()) as { error: string }).error, SESSION_COMPLETE_ERROR);
		const abandon = await abandonRoute.POST(new Request(`http://test/api/chats/${chatId}/abandon`, { method: "POST", body: JSON.stringify({ lockCallId: "lock1" }) }), { params: Promise.resolve({ id: chatId }) });
		assert.equal(abandon.status, 409);
		const side = await sideChatsRoute.POST(new Request(`http://test/api/chats/${chatId}/side-chats`, { method: "POST", body: JSON.stringify({ text: "why?" }) }), { params: Promise.resolve({ id: chatId }) });
		assert.equal(side.status, 409);
	});

	it("propose_apply is not registered when the session's Apply choice is off", async () => {
		const chatId = teachingChat(false);
		const engine = engineOf([
			() => fauxAssistantMessage([fauxToolCall("propose_apply", {}, { id: "p" })], { stopReason: "toolUse" }),
			() => fauxAssistantMessage([fauxText("Fine.")]),
		]);
		await turn(chatId, { type: "text", text: "done?" }, factory(engine));
		assert.equal(pendingApplyProposal(messagesOf(chatId)), null, "an unknown tool call never becomes a proposal");
	});

	it("abandon: the brief card's button completes the session without a turn; wrong targets 400", async () => {
		const chatId = teachingChat(true);
		const now = Date.now();
		chatStore.saveMessages(chatId, [
			...messagesOf(chatId),
			{ id: "ap", role: "assistant", content: [{ type: "toolCall", id: "prop", name: "propose_apply", arguments: {} }], stopReason: "toolUse", timestamp: now } as unknown as LhMessage,
			{ id: "apr", role: "toolResult", toolCallId: "prop", toolName: "propose_apply", content: [{ type: "text", text: "ok" }], details: { ok: true }, isError: false, timestamp: now } as LhMessage,
			{ id: "dec", role: "custom", customType: "apply-decision", content: APPLY_START_TEXT, display: true, details: { proposalCallId: "prop", start: true }, timestamp: now } as LhMessage,
			{ id: "al", role: "assistant", content: [{ type: "toolCall", id: "lockA", name: "project_lock", arguments: LOCK }], stopReason: "toolUse", timestamp: now } as unknown as LhMessage,
			{ id: "alr", role: "toolResult", toolCallId: "lockA", toolName: "project_lock", content: [{ type: "text", text: "ok" }], details: { ok: true }, isError: false, timestamp: now } as LhMessage,
		]);
		const call = (lockCallId: string) => abandonRoute.POST(new Request(`http://test/api/chats/${chatId}/abandon`, { method: "POST", body: JSON.stringify({ lockCallId }) }), { params: Promise.resolve({ id: chatId }) });
		assert.equal((await call("someOtherLock")).status, 400);
		assert.equal((await call("lockA")).status, 200);
		assert.deepEqual(projectAbandoned(messagesOf(chatId)), { lockCallId: "lockA" });
		assert.equal(sessionComplete(messagesOf(chatId)), true);
		assert.equal(isTurnRunning(chatId), false, "no turn ran");
		assert.equal((await call("lockA")).status, 409, "already complete");
	});
});
