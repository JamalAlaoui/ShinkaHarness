/**
 * THE `novice` TOOL (Shinka explain mode): the relay's gates (active
 * explain problem, a new submission, one relay per submission), the
 * verbatim forward, the result details, and the turn law — a novice
 * question ends the turn, its closing summary lets the expert conclude.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	createFauxCore,
	fauxAssistantMessage,
	fauxText,
	fauxToolCall,
	type AssistantMessage,
	type Context,
	type FauxResponseStep,
	type ToolResultMessage,
} from "@earendil-works/pi-ai";

import { newThinkingMessage, PRACTICE_PROBLEM_TOOL, type LhMessage } from "../src/core/native-messages.ts";
import { NOVICE_TOOL, type NoviceResultDetails } from "../src/core/novice.ts";
import { noviceTool } from "../src/agent/tools/novice.ts";
import { createPracticeAgent } from "../src/agent/teacher-agent.ts";
import type { PiEngine } from "../src/agent/models.ts";

const STAMPS = {
	api: "faux",
	provider: "test",
	model: "test-model",
	usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
	stopReason: "toolUse",
} as const;

const PROFILE = "You know basic C# but have never heard of dependency injection.";

function posed(mode: string, extra: Record<string, unknown> = {}): LhMessage[] {
	const pose = {
		id: "msg_pose",
		role: "assistant",
		content: [{ type: "toolCall", id: "call_p1", name: PRACTICE_PROBLEM_TOOL, arguments: { statement: "Explain DI.", mode, modelSolution: "Key points.", ...extra } }],
		timestamp: 1,
		...STAMPS,
	} as unknown as LhMessage & AssistantMessage;
	const ack = {
		id: "msg_ack",
		role: "toolResult",
		toolCallId: "call_p1",
		toolName: PRACTICE_PROBLEM_TOOL,
		content: [{ type: "text", text: "Problem posed." }],
		details: null,
		isError: false,
		timestamp: 2,
	} as unknown as LhMessage & ToolResultMessage;
	return [pose, ack];
}

function earlierRelay(submissionId: string, forwarded: string, reply: string): LhMessage[] {
	const details: NoviceResultDetails = { problemCallId: "call_p1", submissionId, forwarded, reply, understood: false };
	return [
		{ id: `msg_${submissionId}_c`, role: "assistant", content: [{ type: "toolCall", id: `call_${submissionId}`, name: NOVICE_TOOL, arguments: {} }], timestamp: 3, ...STAMPS } as unknown as LhMessage,
		{ id: `msg_${submissionId}_r`, role: "toolResult", toolCallId: `call_${submissionId}`, toolName: NOVICE_TOOL, content: [{ type: "text", text: reply }], details, isError: false, timestamp: 4 } as unknown as LhMessage,
	];
}

function replying(...texts: string[]) {
	const faux = createFauxCore({ provider: "novice-test", models: [{ id: "cheap" }] });
	faux.setResponses(texts.map((t) => fauxAssistantMessage([fauxText(t)])));
	const contexts: Context[] = [];
	const engine: PiEngine = {
		model: faux.getModel(),
		streamFn: (model, context, options) => {
			contexts.push(context);
			return faux.streamSimple(model, context, options);
		},
	};
	return { engine, contexts, faux };
}

function store(messages: LhMessage[]) {
	return { getChat: () => ({ messages, kind: "practice" }) };
}

function toolFor(messages: LhMessage[], engine: PiEngine | string) {
	return noviceTool({ chatId: "c1", chatStore: store(messages), engine: async () => engine });
}

const userTurns = (context: Context) =>
	(context.messages as { role: string; content: unknown }[]).filter((m) => m.role !== "system").map((m) => {
		const content = m.content;
		const text = typeof content === "string" ? content : (content as { text?: string }[]).map((b) => b.text ?? "").join("");
		return `${m.role}: ${text}`;
	});

describe("the novice relay's gates", () => {
	it("refuses with no active problem", async () => {
		const result = await toolFor([], replying("x").engine).execute("call_n", {});
		assert.equal(result.isError, true);
		assert.match(JSON.stringify(result.details), /no active explain problem/);
	});

	it("refuses on an active NON-explain problem", async () => {
		const messages = [...posed("recall"), newThinkingMessage("call_p1", "hi")];
		const result = await toolFor(messages, replying("x").engine).execute("call_n", {});
		assert.equal(result.isError, true);
		assert.match(JSON.stringify(result.details), /no active explain problem/);
	});

	it("refuses when there is nothing new to forward", async () => {
		const thinking = newThinkingMessage("call_p1", "DI is …");
		const messages = [...posed("explain", { noviceProfile: PROFILE }), thinking, ...earlierRelay(thinking.id, "DI is …", "What is a container?")];
		const result = await toolFor(messages, replying("x").engine).execute("call_n", {});
		assert.equal(result.isError, true);
		assert.match(JSON.stringify(result.details), /no new learner submission/);
	});

	it("relays a submission only once per turn", async () => {
		const messages = [...posed("explain", { noviceProfile: PROFILE }), newThinkingMessage("call_p1", "DI is …")];
		const tool = toolFor(messages, replying("Why?", "Again?").engine);
		assert.equal((await tool.execute("call_n1", {})).isError, undefined);
		const second = await tool.execute("call_n2", {});
		assert.equal(second.isError, true);
	});

	it("an unavailable engine is an honest error result", async () => {
		const messages = [...posed("explain", { noviceProfile: PROFILE }), newThinkingMessage("call_p1", "DI is …")];
		const result = await toolFor(messages, "no model is set in the cheap slot.").execute("call_n", {});
		assert.equal(result.isError, true);
		assert.match((result.content[0] as { text: string }).text, /The novice is unavailable: no model is set in the cheap slot\./);
	});
});

describe("the relay itself", () => {
	it("forwards the latest submission verbatim with the novice's memory, and a question ends the turn", async () => {
		const thinking = newThinkingMessage("call_p1", "You register services in a container.");
		const messages = [
			...posed("explain", { noviceProfile: PROFILE }),
			newThinkingMessage("call_p1", "DI means objects get what they need from outside."),
			...earlierRelay("t0", "DI means objects get what they need from outside.", "From where outside?"),
			thinking,
		];
		const { engine, contexts } = replying("What is a container?");
		const result = await toolFor(messages, engine).execute("call_n", {});
		assert.equal(result.terminate, true);
		assert.deepEqual(result.details, {
			problemCallId: "call_p1",
			submissionId: thinking.id,
			forwarded: "You register services in a container.",
			reply: "What is a container?",
			understood: false,
		});
		assert.deepEqual(userTurns(contexts[0]!), [
			"user: DI means objects get what they need from outside.",
			"assistant: From where outside?",
			"user: You register services in a container.",
		]);
		const system = (contexts[0]!.messages as { role: string; content: unknown }[]).filter((m) => m.role === "system").map((m) => String(m.content)).join("");
		assert.match(system, /never heard of dependency injection/);
		assert.doesNotMatch(system, /Key points\.|Explain DI\./, "the novice never sees the statement or the committed solution");
	});

	it("a summary does NOT end the turn and tells the expert to conclude", async () => {
		const messages = [...posed("explain", { noviceProfile: PROFILE }), newThinkingMessage("call_p1", "The container builds objects for you.")];
		const result = await toolFor(messages, replying("SUMMARY: A container makes my objects and hands them in.").engine).execute("call_n", {});
		assert.equal(result.isError, undefined);
		assert.equal(result.terminate, undefined);
		assert.equal((result.details as unknown as NoviceResultDetails).understood, true);
		assert.match((result.content[0] as { text: string }).text, /Conclude the problem now/);
	});
});

describe("the turn law inside the practice agent", () => {
	function practiceAgent(messages: LhMessage[], steps: FauxResponseStep[], novice: PiEngine) {
		const faux = createFauxCore({ provider: "anthropic", models: [{ id: "claude-opus-5-5" }] });
		faux.setResponses(steps);
		const agent = createPracticeAgent(
			{ chatId: "c1", chatStore: store(messages), novice: { engine: async () => novice } },
			{ engine: { model: faux.getModel(), streamFn: faux.streamSimple } },
		);
		return { agent, faux };
	}

	it("a novice question stops the turn after the relay", async () => {
		const messages = [...posed("explain", { noviceProfile: PROFILE }), newThinkingMessage("call_p1", "DI is …")];
		const { agent, faux } = practiceAgent(messages, [
			fauxAssistantMessage([fauxToolCall(NOVICE_TOOL, {}, { id: "n1" })], { stopReason: "toolUse" }),
			fauxAssistantMessage([fauxText("Must not run after a novice question.")]),
		], replying("What is a container?").engine);
		await agent.prompt("Your thinking:\nDI is …");
		assert.equal(faux.state.callCount, 1);
	});

	it("a novice summary lets the expert conclude in the same turn", async () => {
		const messages = [...posed("explain", { noviceProfile: PROFILE }), newThinkingMessage("call_p1", "The container builds objects.")];
		const { agent, faux } = practiceAgent(messages, [
			fauxAssistantMessage([fauxToolCall(NOVICE_TOOL, {}, { id: "n1" })], { stopReason: "toolUse" }),
			fauxAssistantMessage([fauxToolCall("conclude", { outcome: "solved", verdict: "Clear.", rung: null, missClass: null, retest: false }, { id: "c1" })], { stopReason: "toolUse" }),
			fauxAssistantMessage([fauxText("Well explained.")]),
		], replying("SUMMARY: It builds my objects.").engine);
		await agent.prompt("Your thinking:\nThe container builds objects.");
		assert.equal(faux.state.callCount, 3);
	});
});
