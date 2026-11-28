/**
 * Chunk projections (Shinka, docs/shinka-vision.md §6): the view joins
 * (request ↔ attempt, accept ↔ saved sentence), the chunk-attempt line, the
 * side-chat document, the session export, compaction's plan text and the
 * plan block's buildsOn.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { LhMessage } from "../src/core/native-messages.ts";
import { newChunkAttemptMessage } from "../src/core/native-messages.ts";
import { projectView } from "../src/core/view.ts";
import { sideChatLessonDocument } from "../src/core/side-chat.ts";
import { sessionMarkdown } from "../src/core/session-markdown.ts";
import { planTreeToText } from "../src/core/compaction.ts";
import { planBlocksFor } from "../src/core/plan-blocks.ts";
import type { PlanTree } from "../src/core/contracts/plan.ts";

let seq = 0;
function call(name: string, args: Record<string, unknown>, id = `c${++seq}`): LhMessage {
	return { id: `a${++seq}`, role: "assistant", content: [{ type: "toolCall", id, name, arguments: args }], stopReason: "toolUse", timestamp: 0 } as unknown as LhMessage;
}
function ok(of: LhMessage, details: Record<string, unknown> = { ok: true }): LhMessage {
	const b = (of as { content: Array<{ id: string; name: string }> }).content[0]!;
	return { id: `r${++seq}`, role: "toolResult", toolCallId: b.id, toolName: b.name, content: [{ type: "text", text: "ok" }], details, isError: false, timestamp: 0 } as LhMessage;
}
function prose(text: string): LhMessage {
	return { id: `p${++seq}`, role: "assistant", content: [{ type: "text", text }], stopReason: "stop", timestamp: 0 } as unknown as LhMessage;
}
const idOf = (m: LhMessage) => (m as { content: Array<{ id: string }> }).content[0]!.id;
const tree: PlanTree = { nodes: [{ id: "ohm", title: "Ohm's law", buildsOn: ["ck_prev"] }, { id: "div", title: "Dividers" }], edges: [{ from: "ohm", to: "div" }], version: 1 };

function chunkSession(): LhMessage[] {
	const pd = call("probe_done", { assessment: { strands: [{ strand: "s", assessment: "a" }] } });
	const q = call("quiz", { question: "q", nodeId: "ohm", type: "check" });
	const r1 = call("request_chunk", { nodeId: "ohm" });
	const r2 = call("request_chunk", { nodeId: "ohm" });
	const a = call("accept_chunk", {});
	return [
		pd, ok(pd), q, ok(q), prose("Teaching Ohm."),
		r1, ok(r1, { ok: true, nodeId: "ohm", nodeTitle: "Ohm's law" }),
		newChunkAttemptMessage(idOf(r1), "ohm", "Ohm's law", "Voltage is current"),
		prose("You left out resistance."),
		r2, ok(r2, { ok: true, nodeId: "ohm", nodeTitle: "Ohm's law" }),
		newChunkAttemptMessage(idOf(r2), "ohm", "Ohm's law", "Voltage pushes current through resistance"),
		a, ok(a, { ok: true, chunkId: "ck_x" }),
	];
}

const parts = (messages: LhMessage[]) => projectView(messages).flatMap((m) => m.parts);

describe("chunk projections", () => {
	it("view: each request carries the sentence answering it; the accept carries the saved one; attempts are user lines", () => {
		const all = parts(chunkSession());
		const requests = all.filter((p) => p.type === "tool-request_chunk") as Array<{ chunkAttempt?: { sentence: string } }>;
		assert.deepEqual(requests.map((p) => p.chunkAttempt?.sentence), ["Voltage is current", "Voltage pushes current through resistance"]);
		const accept = all.find((p) => p.type === "tool-accept_chunk") as { chunkAttempt?: { sentence: string } };
		assert.equal(accept.chunkAttempt?.sentence, "Voltage pushes current through resistance");
		assert.equal(all.filter((p) => p.type === "data-chunk-attempt").length, 2);
		const waiting = parts(chunkSession().slice(0, 7)).find((p) => p.type === "tool-request_chunk") as { chunkAttempt?: unknown };
		assert.equal(waiting.chunkAttempt, null, "no sentence yet");
	});

	it("side chat and export render the request, both attempts and the saved chunk", () => {
		for (const doc of [sideChatLessonDocument(chunkSession()), sessionMarkdown(chunkSession(), { anchors: false })]) {
			assert.match(doc, /compress “Ohm's law” into one sentence/);
			assert.match(doc, /The learner's chunk for “Ohm's law”: Voltage is current/);
			assert.match(doc, /Chunk saved: Voltage pushes current through resistance/);
		}
	});

	it("compaction's plan text marks compressed nodes and their buildsOn", () => {
		const text = planTreeToText(tree, chunkSession())!;
		assert.match(text, /\[chunk saved\] Ohm's law \(ohm\) — builds on chunks: ck_prev/);
		assert.doesNotMatch(text, /\[chunk saved\] Dividers/);
	});

	it("the plan block snapshot carries buildsOn", () => {
		const p = call("plan_init", { mermaid: "graph TD" });
		const [block] = planBlocksFor([], [p, ok(p)], tree, [p, ok(p)]);
		const nodes = (block as { details: { block: { nodes: Array<{ id: string; buildsOn?: string[] }> } } }).details.block.nodes;
		assert.deepEqual(nodes.map((n) => n.buildsOn), [["ck_prev"], undefined]);
	});
});
