/**
 * THE EXPLAIN MODE'S NOVICE (Shinka): the record fold (what the novice
 * remembers), the reply marker, the isolated instructions, and the model
 * call on a faux engine.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createFauxCore, fauxAssistantMessage, fauxText, type Context, type ToolResultMessage } from "@earendil-works/pi-ai";

import {
	latestSubmissionOf,
	NOVICE_TOOL,
	noviceExchangesOf,
	parseNoviceReply,
	type NoviceResultDetails,
} from "../src/core/novice.ts";
import { composeNoviceInstructions, NOVICE_IMAGE_NOTE, noviceTurns, runNovice } from "../src/agent/novice.ts";
import { newThinkingMessage, type LhMessage } from "../src/core/native-messages.ts";
import type { PiEngine } from "../src/agent/models.ts";

function noviceResult(details: NoviceResultDetails, isError = false): LhMessage {
	return {
		id: `msg_${details.submissionId}_r`,
		role: "toolResult",
		toolCallId: `call_${details.submissionId}`,
		toolName: NOVICE_TOOL,
		content: [{ type: "text", text: details.reply }],
		details,
		isError,
		timestamp: 1,
	} as unknown as LhMessage & ToolResultMessage;
}

describe("parseNoviceReply", () => {
	it("a plain reply is a question, not understanding", () => {
		assert.deepEqual(parseNoviceReply("  What is a parity?  "), { reply: "What is a parity?", understood: false });
	});
	it("the SUMMARY: marker marks understanding and is stripped", () => {
		assert.deepEqual(parseNoviceReply("SUMMARY: Even plus even stays even."), { reply: "Even plus even stays even.", understood: true });
	});
	it("tolerates case and bold markdown around the marker", () => {
		assert.deepEqual(parseNoviceReply("**Summary:** Pairs cancel."), { reply: "Pairs cancel.", understood: true });
	});
	it("a marker mid-reply is not a summary", () => {
		assert.equal(parseNoviceReply("I can't give a SUMMARY: yet — what is n?").understood, false);
	});
});

describe("the novice's memory is its own results on THIS problem", () => {
	const a: NoviceResultDetails = { problemCallId: "call_p1", submissionId: "t1", forwarded: "Even numbers pair up.", reply: "What is pairing?", understood: false };
	const other: NoviceResultDetails = { problemCallId: "call_p0", submissionId: "t0", forwarded: "Old problem.", reply: "Old reply.", understood: true };
	const failed: NoviceResultDetails = { problemCallId: "call_p1", submissionId: "t2", forwarded: "Lost.", reply: "x", understood: false };

	it("folds clean results for the problem in order, skipping errors and other problems", () => {
		const { exchanges, forwardedIds } = noviceExchangesOf([noviceResult(other), noviceResult(a), noviceResult(failed, true)], "call_p1");
		assert.deepEqual(exchanges, [{ learner: "Even numbers pair up.", novice: "What is pairing?" }]);
		assert.deepEqual([...forwardedIds], ["t1"]);
	});

	it("latestSubmissionOf finds the newest thinking on the problem only", () => {
		const first = newThinkingMessage("call_p1", "first");
		const second = newThinkingMessage("call_p1", "second", [{ type: "image", data: "AAAA", mimeType: "image/png" }]);
		const elsewhere = newThinkingMessage("call_p9", "elsewhere");
		const latest = latestSubmissionOf([first, second, elsewhere], "call_p1");
		assert.deepEqual(latest, { id: second.id, text: "second", hasImages: true });
		assert.equal(latestSubmissionOf([elsewhere], "call_p1"), null);
	});
});

describe("the novice's instructions and turns", () => {
	it("compose the novice base, the formatting guide and the profile — nothing of the practice doctrine", () => {
		const text = composeNoviceInstructions("You know basic C# but have never heard of dependency injection.");
		assert.match(text, /## The novice/);
		assert.match(text, /SUMMARY:/);
		assert.match(text, /## Your profile\n\nYou know basic C# but have never heard of dependency injection\./);
		assert.doesNotMatch(text, /practice session|modelSolution|hint ladder/i);
	});

	it("replay earlier exchanges, then the new explanation; images become a note", () => {
		const turns = noviceTurns([{ learner: "A", novice: "Why?" }], { text: "B", hasImages: true });
		assert.deepEqual(turns, [
			{ role: "user", text: "A" },
			{ role: "assistant", text: "Why?" },
			{ role: "user", text: `B\n\n${NOVICE_IMAGE_NOTE}` },
		]);
	});
});

describe("runNovice on a faux engine", () => {
	function engineReplying(text: string) {
		const faux = createFauxCore({});
		faux.setResponses([fauxAssistantMessage([fauxText(text)])]);
		const contexts: Context[] = [];
		const engine: PiEngine = {
			model: faux.getModel(),
			streamFn: (model, context, options) => {
				contexts.push(context);
				return faux.streamSimple(model, context, options);
			},
		};
		return { engine, contexts };
	}

	it("returns the question and sends only profile + explanations (no tools)", async () => {
		const { engine, contexts } = engineReplying("What does 'register' mean here?");
		const result = await runNovice({ engine, profile: "You know nothing about DI.", exchanges: [], latest: { text: "DI means you register services.", hasImages: false } });
		assert.deepEqual({ ...result, usage: undefined }, { ok: true, reply: "What does 'register' mean here?", understood: false, usage: undefined });
		assert.equal(contexts.length, 1);
		const messages = contexts[0]!.messages as { role: string; content: unknown }[];
		const system = messages.filter((m) => m.role === "system").map((m) => String(m.content)).join("\n");
		assert.match(system, /You know nothing about DI\./);
		assert.equal((contexts[0]!.tools ?? []).length, 0);
		assert.deepEqual(messages.filter((m) => m.role !== "system").map((m) => m.role), ["user"]);
	});

	it("recognizes the closing summary", async () => {
		const { engine } = engineReplying("SUMMARY: The container builds my objects for me.");
		const result = await runNovice({ engine, profile: "p", exchanges: [], latest: { text: "x", hasImages: false } });
		assert.deepEqual({ ...result, usage: undefined }, { ok: true, reply: "The container builds my objects for me.", understood: true, usage: undefined });
	});

	it("an empty reply is a failure, not a silent pass", async () => {
		const { engine } = engineReplying("   ");
		const result = await runNovice({ engine, profile: "p", exchanges: [], latest: { text: "x", hasImages: false } });
		assert.equal(result.ok, false);
	});
});
