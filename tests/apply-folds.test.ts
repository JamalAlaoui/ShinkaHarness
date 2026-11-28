/**
 * Apply-phase folds (Shinka, docs/shinka-vision.md §4): the teach → apply
 * seam, the pending proposal, active/superseded locks, verdict, abandonment,
 * session completion, the conversation-agent seam and the view's markers.
 */
import assert from "node:assert";
import test from "node:test";
import type { LhMessage } from "../src/core/native-messages.ts";
import { newApplyDecisionMessage, newProjectAbandonedMarker, toLlmMessages, needsContinuation, nativeInputCause } from "../src/core/native-messages.ts";
import {
	activeProjectLock,
	applyDecisionFor,
	applyStarted,
	lockActiveAt,
	messagesBeforeApply,
	pendingApplyProposal,
	projectAbandoned,
	projectLocks,
	projectVerdict,
	sessionComplete,
} from "../src/core/apply.ts";
import { conversationAgentFor, phaseAt3, phaseAt3Lh, phaseTimeline } from "../src/core/phases.ts";
import { projectView } from "../src/core/view.ts";
import { APPLY_NOT_YET_TEXT, APPLY_START_TEXT } from "../src/core/contracts/apply.ts";

let seq = 0;
const nid = (p: string) => `${p}_${++seq}`;

function call(name: string, args: Record<string, unknown>, id = nid(`call_${name}`)): LhMessage {
	return {
		id: nid("a"),
		role: "assistant",
		content: [{ type: "toolCall", id, name, arguments: args }],
		stopReason: "toolUse",
		timestamp: Date.now(),
	} as unknown as LhMessage;
}

function result(of: LhMessage, isError = false): LhMessage {
	const block = (of as { content: Array<{ id: string; name: string }> }).content[0]!;
	return {
		id: nid("tr"),
		role: "toolResult",
		toolCallId: block.id,
		toolName: block.name,
		content: [{ type: "text", text: isError ? "refused" : "ok" }],
		details: isError ? null : { ok: true },
		isError,
		timestamp: Date.now(),
	} as LhMessage;
}

function callId(m: LhMessage): string {
	return (m as { content: Array<{ id: string }> }).content[0]!.id;
}

const LOCK = { title: "T", brief: "B", deliverables: ["d1"], hiddenChecks: ["h1", "h2"] };
const VERDICT = { demonstrated: "x", repaired: "", checkCoverage: ["c1", "c2"] };

/** A teaching transcript that reached teach: probe_done + a tagged quiz. */
function teaching(): LhMessage[] {
	const done = call("probe_done", { assessment: { strands: [{ strand: "s", assessment: "a" }] } });
	const quiz = call("quiz", { question: "q", nodeId: "n1", type: "check" });
	return [{ id: nid("u"), role: "user", content: "teach me", timestamp: 0 } as LhMessage, done, result(done), quiz, result(quiz)];
}

test("pendingApplyProposal: a clean proposal waits until a decision answers it", () => {
	const base = teaching();
	const proposal = call("propose_apply", { note: "now" });
	const msgs = [...base, proposal, result(proposal)];
	assert.equal(pendingApplyProposal(msgs)?.toolCallId, callId(proposal));
	const notYet = newApplyDecisionMessage(callId(proposal), false, "  more on X  ");
	assert.equal(pendingApplyProposal([...msgs, notYet]), null, "a Not-yet answers it");
	assert.deepEqual(applyDecisionFor([...msgs, notYet], callId(proposal)), { proposalCallId: callId(proposal), start: false, text: "more on X" });
	assert.equal(applyStarted([...msgs, notYet]), false, "Not yet never starts Apply");
	const refused = call("propose_apply", {});
	assert.equal(pendingApplyProposal([...base, refused, result(refused, true)]), null, "an errored proposal never happened");
});

test("apply seam: Start on a clean proposal flips teach → apply in BOTH folds; the agent becomes the mentor", () => {
	const base = teaching();
	const proposal = call("propose_apply", {});
	const start = newApplyDecisionMessage(callId(proposal), true);
	const msgs = [...base, proposal, result(proposal), start];
	assert.equal(applyStarted(msgs), true);
	assert.equal(phaseAt3Lh(msgs), "apply");
	assert.equal(phaseAt3Lh(msgs, msgs.length - 2), "teach", "before the marker it is still teach");
	assert.equal(conversationAgentFor({ messages: msgs }), "mentor");
	assert.equal(conversationAgentFor({ messages: base }), "teacher");
	assert.equal(conversationAgentFor({ messages: [] }), "prober");
	assert.equal(conversationAgentFor({ kind: "practice", messages: msgs }), "practice");
	// A start answering no clean proposal starts nothing.
	const orphan = newApplyDecisionMessage("call_nowhere", true);
	assert.equal(applyStarted([...base, orphan]), false);
	// The view fold agrees.
	const view = projectView(msgs);
	assert.equal(phaseAt3(view), "apply");
	assert.equal(phaseTimeline(view).at(-1), "apply");
	const decisionPart = view.flatMap((m) => m.parts).find((p) => p.type === "data-apply-decision");
	assert.deepEqual(decisionPart?.data, { proposalCallId: callId(proposal), start: true });
});

test("messagesBeforeApply: extraction reads only the record before the Start marker", () => {
	const base = teaching();
	const proposal = call("propose_apply", {});
	const ack = result(proposal);
	const start = newApplyDecisionMessage(callId(proposal), true);
	const later = call("project_lock", LOCK);
	const msgs = [...base, proposal, ack, start, later, result(later)];
	assert.deepEqual(messagesBeforeApply(msgs), [...base, proposal, ack]);
	assert.deepEqual(messagesBeforeApply(base), base, "no Apply → everything");
});

test("locks: the newest clean lock is active; earlier locks are superseded; errored locks never count", () => {
	const first = call("project_lock", LOCK);
	const refused = call("project_lock", { ...LOCK, title: "R" });
	const second = call("project_lock", { ...LOCK, title: "T2" });
	const msgs = [first, result(first), refused, result(refused, true), second, result(second)];
	assert.deepEqual(projectLocks(msgs).map((l) => l.toolCallId), [callId(first), callId(second)]);
	assert.equal(activeProjectLock(msgs)?.toolCallId, callId(second));
	const verdict = call("project_verdict", VERDICT);
	const all = [...msgs, verdict, result(verdict)];
	assert.equal(lockActiveAt(all, callId(verdict))?.toolCallId, callId(second), "the verdict reads the lock active at its call");
	assert.equal(lockActiveAt(all, callId(first)), null, "nothing was locked before the first lock");
});

test("sessionComplete: a clean verdict or an abandonment completes; an errored verdict does not", () => {
	const lock = call("project_lock", LOCK);
	const base = [lock, result(lock)];
	assert.equal(sessionComplete(base), false);
	const bad = call("project_verdict", VERDICT);
	assert.equal(sessionComplete([...base, bad, result(bad, true)]), false);
	const verdict = call("project_verdict", VERDICT);
	assert.equal(projectVerdict([...base, verdict, result(verdict)])?.toolCallId, callId(verdict));
	assert.equal(sessionComplete([...base, verdict, result(verdict)]), true);
	const abandoned = newProjectAbandonedMarker(callId(lock));
	assert.deepEqual(projectAbandoned([...base, abandoned]), { lockCallId: callId(lock) });
	assert.equal(sessionComplete([...base, abandoned]), true);
});

test("model face: Start/Not yet flatten to their single-sourced texts; abandonment is UI-only", () => {
	const start = newApplyDecisionMessage("c1", true, "ignored on start");
	const notYet = newApplyDecisionMessage("c1", false, "more examples");
	const bare = newApplyDecisionMessage("c1", false, "   ");
	const abandoned = newProjectAbandonedMarker("lock1");
	const wire = toLlmMessages([start, notYet, bare, abandoned]);
	const texts = wire.map((m) => ((m as { content: Array<{ text?: string }> }).content[0]?.text));
	assert.deepEqual(texts, [
		APPLY_START_TEXT,
		`${APPLY_NOT_YET_TEXT} What I'd like more of: more examples`,
		APPLY_NOT_YET_TEXT,
	]);
	assert.equal((start.details as { text?: string }).text, undefined, "Start keeps no text");
	assert.equal(nativeInputCause(start, []), "learner");
	assert.equal(nativeInputCause(abandoned, []), "neutral");
});

test("needsContinuation: a record ending on the propose_apply ack owes nothing (the learner chooses next)", () => {
	const proposal = call("propose_apply", {});
	assert.equal(needsContinuation([...teaching(), proposal, result(proposal)]), false);
});

test("view: the abandonment marker projects the Not-completed part", () => {
	const view = projectView([newProjectAbandonedMarker("lock1")]);
	assert.equal(view[0]?.parts[0]?.type, "data-project-abandoned");
});
