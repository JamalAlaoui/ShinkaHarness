/**
 * Apply-phase projections (Shinka, docs/shinka-vision.md §4): the view
 * joins, the side-chat document, the session export and coverage. The one
 * law throughout: a lock's hidden checks never reach the learner's view —
 * only a PASSED verdict reveals them.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { LhMessage } from "../src/core/native-messages.ts";
import { newApplyDecisionMessage, newProjectAbandonedMarker } from "../src/core/native-messages.ts";
import { projectView } from "../src/core/view.ts";
import { sideChatLessonDocument } from "../src/core/side-chat.ts";
import { sessionMarkdown } from "../src/core/session-markdown.ts";
import { coverageOf } from "../src/core/coverage.ts";

let seq = 0;
function call(name: string, args: Record<string, unknown>, id = `c${++seq}`): LhMessage {
	return { id: `a${++seq}`, role: "assistant", content: [{ type: "toolCall", id, name, arguments: args }], stopReason: "toolUse", timestamp: 0 } as unknown as LhMessage;
}
function ok(of: LhMessage): LhMessage {
	const b = (of as { content: Array<{ id: string; name: string }> }).content[0]!;
	return { id: `r${++seq}`, role: "toolResult", toolCallId: b.id, toolName: b.name, content: [{ type: "text", text: "ok" }], details: { ok: true }, isError: false, timestamp: 0 } as LhMessage;
}
function prose(text: string): LhMessage {
	return { id: `p${++seq}`, role: "assistant", content: [{ type: "text", text }], stopReason: "stop", timestamp: 0 } as unknown as LhMessage;
}
const SECRET = "SECRET-CHECK-why-the-ratio-holds";
const LOCK = { title: "Divider", brief: "Build one.", deliverables: ["A photo"], hiddenChecks: [SECRET, "loading"] };
const callId = (m: LhMessage) => (m as { content: Array<{ id: string }> }).content[0]!.id;

/** probe → teach prose → proposal → Start → mentor prose → lock (+ optional re-lock / verdict). */
function applySession(opts: { relock?: boolean; verdict?: boolean } = {}): LhMessage[] {
	const pd = call("probe_done", { assessment: { strands: [{ strand: "s", assessment: "a" }] } });
	const q = call("quiz", { question: "q", nodeId: "n", type: "check" });
	const p = call("propose_apply", { note: "Ready to build one?" });
	const first = call("project_lock", { ...LOCK, title: "First" });
	const out: LhMessage[] = [pd, ok(pd), q, ok(q), prose("Teaching prose about dividers."), p, ok(p), newApplyDecisionMessage(callId(p), true), prose("Mentor prose that must never be extracted."), first, ok(first)];
	if (opts.relock) { const second = call("project_lock", LOCK); out.push(second, ok(second)); }
	if (opts.verdict) { const v = call("project_verdict", { demonstrated: "Built it", repaired: "Loading", checkCoverage: ["Explained", "Repaired"] }); out.push(v, ok(v)); }
	return out;
}

function partOf(messages: LhMessage[], type: string, index = 0) {
	return projectView(messages).flatMap((m) => m.parts).filter((p) => p.type === type)[index];
}

describe("view joins", () => {
	it("proposal → its decision; locks → active/superseded/closed; verdict → the hidden checks", () => {
		const relocked = applySession({ relock: true });
		assert.deepEqual(partOf(relocked, "tool-propose_apply")?.applyDecision, { proposalCallId: callId(relocked[5]!), start: true });
		assert.equal(partOf(relocked, "tool-project_lock", 0)?.lockState, "superseded");
		assert.equal(partOf(relocked, "tool-project_lock", 1)?.lockState, "active");
		const passed = applySession({ relock: true, verdict: true });
		assert.equal(partOf(passed, "tool-project_lock", 1)?.lockState, "closed");
		assert.deepEqual(partOf(passed, "tool-project_verdict")?.reveal, LOCK.hiddenChecks, "the verdict reveals the lock active at its call");
	});
});

describe("side chat, export and coverage", () => {
	it("side chat and export show the lock's visible half — never its hidden checks — until a passed verdict", () => {
		const locked = applySession();
		for (const doc of [sideChatLessonDocument(locked), sessionMarkdown(locked, { anchors: false })]) {
			assert.ok(doc.includes("Project locked") && doc.includes("A photo"));
			assert.ok(!doc.includes(SECRET), "no hidden check before a pass");
			assert.ok(doc.includes("started the Apply project"));
		}
		const passed = applySession({ verdict: true });
		for (const doc of [sideChatLessonDocument(passed), sessionMarkdown(passed, { anchors: false })]) {
			assert.ok(doc.includes("Project passed") && doc.includes(SECRET), "the pass reveals them");
		}
		const abandoned = [...locked, newProjectAbandonedMarker(callId(locked.at(-2)!))];
		assert.ok(sessionMarkdown(abandoned, { anchors: false }).includes("Project not completed"));
		assert.ok(!sessionMarkdown(abandoned, { anchors: false }).includes(SECRET));
	});

	it("coverage (the extraction source) stops at the Apply seam", () => {
		const messages = applySession({ verdict: true });
		const cov = coverageOf(messages, [], "chat");
		const ids = new Set(cov.slots.map((s) => s.message.id));
		assert.ok(ids.has(messages[4]!.id), "teaching prose is extractable");
		assert.ok(!ids.has(messages[8]!.id), "mentor prose is never extracted");
	});
});
