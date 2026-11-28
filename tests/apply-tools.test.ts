/**
 * The Apply tools (Shinka, docs/shinka-vision.md §4): propose_apply's
 * refusals, the mentor's turn-scoped lock/verdict gate, the per-turn lock
 * restatement, and the apply-decision / abandon input contracts.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { createMentorGate, projectLockTool, projectVerdictTool, proposeApplyRefusal, proposeApplyTool } from "../src/agent/tools/apply.ts";
import { activeLockInstructions } from "../src/agent/teacher-agent.ts";
import { abandonAppends, ChatInputError, inputAppends, parseChatInput, SESSION_COMPLETE_ERROR } from "../src/core/input-events.ts";
import { newApplyDecisionMessage, newProjectAbandonedMarker, type LhMessage } from "../src/core/native-messages.ts";

let seq = 0;
function call(name: string, args: Record<string, unknown>, id = `c${++seq}`): LhMessage {
	return { id: `a${++seq}`, role: "assistant", content: [{ type: "toolCall", id, name, arguments: args }], stopReason: "toolUse", timestamp: 0 } as unknown as LhMessage;
}
function ok(of: LhMessage, isError = false): LhMessage {
	const b = (of as { content: Array<{ id: string; name: string }> }).content[0]!;
	return { id: `r${++seq}`, role: "toolResult", toolCallId: b.id, toolName: b.name, content: [{ type: "text", text: "" }], details: isError ? null : { ok: true }, isError, timestamp: 0 } as LhMessage;
}
function teach(): LhMessage[] {
	const pd = call("probe_done", { assessment: { strands: [{ strand: "s", assessment: "a" }] } });
	const q = call("quiz", { question: "q", nodeId: "n", type: "check" });
	return [pd, ok(pd), q, ok(q)];
}
const LOCK = { title: "T", brief: "B", deliverables: ["d"], hiddenChecks: ["h1", "h2"] };
const store = (messages: LhMessage[]) => ({ chatId: "c", chatStore: { getChat: () => ({ messages }) } });

test("proposeApplyRefusal: only in teach, with no open question, no waiting proposal, and Apply not started", () => {
	assert.match(proposeApplyRefusal([])!, /teaching has not started/);
	assert.equal(proposeApplyRefusal(teach()), null);
	const openQ = call("quiz", { question: "q2", nodeId: "n", type: "check" });
	assert.match(proposeApplyRefusal([...teach(), openQ])!, /question is still open/);
	const p = call("propose_apply", {});
	const waiting = [...teach(), p, ok(p)];
	assert.match(proposeApplyRefusal(waiting)!, /already waiting/);
	assert.equal(proposeApplyRefusal([...waiting, newApplyDecisionMessage(callIdOf(p), false)]), null, "after Not yet the teacher may propose again");
	assert.match(proposeApplyRefusal([...waiting, newApplyDecisionMessage(callIdOf(p), true)])!, /already started/);
});

function callIdOf(m: LhMessage): string {
	return (m as { content: Array<{ id: string }> }).content[0]!.id;
}

test("propose_apply: an ack that terminates the turn; a second proposal in the same turn is refused", async () => {
	const tool = proposeApplyTool(store(teach()));
	const first = await tool.execute("x1", {}, undefined as never);
	assert.equal(first.terminate, true);
	assert.notEqual(first.isError, true);
	const second = await tool.execute("x2", {}, undefined as never);
	assert.equal(second.isError, true);
});

test("mentor gate: verdict needs a lock and one coverage entry per hidden check; a lock then verdict works inside one turn", async () => {
	const gate = createMentorGate(store([]));
	assert.deepEqual(gate, { lockedChecks: null, complete: false });
	const verdict = projectVerdictTool(gate);
	const lock = projectLockTool(gate);
	assert.equal((await verdict.execute("v0", { demonstrated: "x", repaired: "", checkCoverage: ["a"] }, undefined as never)).isError, true, "nothing locked");
	assert.equal((await lock.execute("l0", { ...LOCK, hiddenChecks: ["  "] }, undefined as never)).isError, true, "blank checks refused");
	assert.notEqual((await lock.execute("l1", LOCK, undefined as never)).isError, true);
	assert.equal(gate.lockedChecks, 2);
	assert.equal((await verdict.execute("v1", { demonstrated: "x", repaired: "", checkCoverage: ["a"] }, undefined as never)).isError, true, "count mismatch");
	assert.notEqual((await verdict.execute("v2", { demonstrated: "x", repaired: "", checkCoverage: ["a", "b"] }, undefined as never)).isError, true);
	assert.equal(gate.complete, true);
	assert.equal((await lock.execute("l2", LOCK, undefined as never)).isError, true, "nothing locks after the verdict");
});

test("createMentorGate seeds from the record: the active lock's checks and completion", () => {
	const l = call("project_lock", LOCK);
	assert.deepEqual(createMentorGate(store([l, ok(l)])), { lockedChecks: 2, complete: false });
	assert.deepEqual(createMentorGate(store([l, ok(l), newProjectAbandonedMarker(callIdOf(l))])), { lockedChecks: 2, complete: true });
});

test("activeLockInstructions: restates the newest lock, hidden checks numbered in order", () => {
	assert.match(activeLockInstructions([]), /No project is locked yet/);
	const a = call("project_lock", { ...LOCK, title: "Old" });
	const b = call("project_lock", { ...LOCK, title: "New" });
	const text = activeLockInstructions([a, ok(a), b, ok(b)]);
	assert.match(text, /\*\*Title:\*\* New/);
	assert.doesNotMatch(text, /Old/);
	assert.match(text, /1\. h1\n2\. h2/);
});

test("apply-decision input: parsed strictly; appended only against the waiting proposal; completed sessions take nothing", () => {
	assert.deepEqual(parseChatInput({ type: "apply-decision", proposalCallId: "p", start: false, text: "more" }), { type: "apply-decision", proposalCallId: "p", start: false, text: "more" });
	assert.throws(() => parseChatInput({ type: "apply-decision", proposalCallId: "p" }), ChatInputError);
	const p = call("propose_apply", {});
	const record = { messages: [...teach(), p, ok(p)] };
	assert.throws(() => inputAppends(record, { type: "text", text: "hi" }), /Apply proposal first/);
	const [decision] = inputAppends(record, { type: "apply-decision", proposalCallId: callIdOf(p), start: true });
	assert.equal((decision as { customType?: string }).customType, "apply-decision");
	const l = call("project_lock", LOCK);
	const done = { messages: [...record.messages, decision!, l, ok(l), newProjectAbandonedMarker(callIdOf(l))] };
	assert.throws(() => inputAppends(done, { type: "text", text: "hi" }), (err: Error) => err.message === SESSION_COMPLETE_ERROR);
	assert.throws(() => abandonAppends(done, callIdOf(l)), (err: Error) => err.message === SESSION_COMPLETE_ERROR);
});
