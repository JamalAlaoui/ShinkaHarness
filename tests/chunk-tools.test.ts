/**
 * The chunk tools (Shinka, docs/shinka-vision.md §6): request_chunk's
 * refusals and turn gate, accept_chunk saving the learner's sentence
 * verbatim (idempotently, with buildsOn as contents), list_chunks, plan_init's
 * buildsOn, and the compress-first rule on propose_apply.
 */
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import test, { after } from "node:test";
import { createChunkGate, listChunksText, requestChunkRefusal, teacherChunkTools } from "../src/agent/tools/chunks.ts";
import { proposeApplyTool } from "../src/agent/tools/apply.ts";
import { buildsOnProblems, planTools } from "../src/agent/tools/plan.ts";
import { createTeacherTools } from "../src/agent/tools.ts";
import { newChunkAttemptMessage, type LhMessage } from "../src/core/native-messages.ts";
import { createChunkStore } from "../src/store/chunks.ts";
import type { PlanTree } from "../src/core/contracts/plan.ts";
import type { Chunk } from "../src/core/contracts/chunks.ts";

let seq = 0;
function call(name: string, args: Record<string, unknown>, id = `c${++seq}`): LhMessage {
	return { id: `a${++seq}`, role: "assistant", content: [{ type: "toolCall", id, name, arguments: args }], stopReason: "toolUse", timestamp: 0 } as unknown as LhMessage;
}
function ok(of: LhMessage, isError = false): LhMessage {
	const b = (of as { content: Array<{ id: string; name: string }> }).content[0]!;
	return { id: `r${++seq}`, role: "toolResult", toolCallId: b.id, toolName: b.name, content: [{ type: "text", text: "" }], details: isError ? null : { ok: true }, isError, timestamp: 0 } as LhMessage;
}
const idOf = (m: LhMessage) => (m as { content: Array<{ id: string }> }).content[0]!.id;
const tree: PlanTree = { nodes: [{ id: "ohm", title: "Ohm's law", buildsOn: ["ck_old", "ck_gone"] }, { id: "div", title: "Dividers" }], edges: [], version: 1 };
function teach(): LhMessage[] {
	const pd = call("probe_done", { assessment: { strands: [{ strand: "s", assessment: "a" }] } });
	const q = call("quiz", { question: "q", nodeId: "ohm", type: "check" });
	return [pd, ok(pd), q, ok(q)];
}

const dirs: string[] = [];
after(() => dirs.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));
function library(chunks: Chunk[] = []) {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "chunk-tools-"));
	dirs.push(dir);
	const store = createChunkStore(dir);
	chunks.forEach((c) => store.create(c));
	return store;
}
function ctxOf(messages: LhMessage[], chunkStore = library()) {
	return {
		chatId: "chat1",
		chatStore: { getChat: () => ({ messages, tree }), listChats: () => [{ id: "chat0", title: "Earlier session" }] },
		chunkStore,
	};
}
const OLD: Chunk = { id: "ck_old", label: "Current", sentence: "current is charge flow", chatId: "chat0", nodeId: "i", messageIds: ["m1"], contains: [], createdAt: "t" };

test("requestChunkRefusal: teach only, plan nodes only, once per node, never over an open question or chunk", () => {
	const gate = (messages: LhMessage[]) => createChunkGate(ctxOf(messages));
	assert.match(requestChunkRefusal({ messages: [], tree }, gate([]), "ohm")!, /teaching has not started/);
	assert.equal(requestChunkRefusal({ messages: teach(), tree }, gate(teach()), "ohm"), null);
	assert.match(requestChunkRefusal({ messages: teach(), tree }, gate(teach()), "nope")!, /not a node/);
	const open = call("quiz", { question: "q2", nodeId: "ohm", type: "check" });
	assert.match(requestChunkRefusal({ messages: [...teach(), open], tree }, gate([...teach(), open]), "ohm")!, /question is still open/);
	const r = call("request_chunk", { nodeId: "ohm" });
	const waiting = [...teach(), r, ok(r)];
	assert.match(requestChunkRefusal({ messages: waiting, tree }, gate(waiting), "div")!, /still waiting/);
	const attempted = [...waiting, newChunkAttemptMessage(idOf(r), "ohm", "Ohm's law", "V=IR")];
	assert.equal(requestChunkRefusal({ messages: attempted, tree }, gate(attempted), "ohm"), null, "re-requesting rejects an unaccepted sentence");
	const a = call("accept_chunk", {});
	const accepted = [...attempted, a, ok(a)];
	assert.equal(requestChunkRefusal({ messages: accepted, tree }, gate(accepted), "div"), null);
	assert.match(requestChunkRefusal({ messages: accepted, tree }, gate(accepted), "ohm")!, /already compressed/);
});

test("request_chunk terminates and gates a second request in the same turn", async () => {
	const tools = teacherChunkTools(ctxOf(teach()));
	const first = await tools.request_chunk!.execute("x1", { nodeId: "ohm" }, undefined as never);
	assert.equal(first.terminate, true);
	assert.notEqual(first.isError, true);
	assert.equal((await tools.request_chunk!.execute("x2", { nodeId: "div" }, undefined as never)).isError, true);
});

test("accept_chunk saves the learner's sentence verbatim, with live buildsOn as contents; idempotent per attempt", async () => {
	const r = call("request_chunk", { nodeId: "ohm" });
	const messages = [...teach(), r, ok(r), newChunkAttemptMessage(idOf(r), "ohm", "Ohm's law", "Voltage pushes, resistance resists: V = IR")];
	const store = library([OLD]);
	const tools = teacherChunkTools(ctxOf(messages, store));
	assert.equal((await tools.accept_chunk!.execute("y0", {}, undefined as never)).isError, undefined);
	const saved = store.list().at(-1)!;
	assert.equal(saved.sentence, "Voltage pushes, resistance resists: V = IR");
	assert.equal(saved.label, "Ohm's law");
	assert.deepEqual(saved.contains, ["ck_old"], "a buildsOn id missing from the library is dropped");
	assert.deepEqual(saved.messageIds, messages.map((m) => m.id));
	assert.equal((await tools.accept_chunk!.execute("y1", {}, undefined as never)).isError, true, "nothing left to accept this turn");
	// A retried turn (the accept result never persisted) re-accepts the same attempt: no duplicate.
	await teacherChunkTools(ctxOf(messages, store)).accept_chunk!.execute("y2", {}, undefined as never);
	assert.equal(store.list().length, 2);
});

test("accept then request inside one turn: the gate sees the accept", async () => {
	const r = call("request_chunk", { nodeId: "ohm" });
	const messages = [...teach(), r, ok(r), newChunkAttemptMessage(idOf(r), "ohm", "Ohm's law", "V = IR")];
	const tools = teacherChunkTools(ctxOf(messages));
	await tools.accept_chunk!.execute("y", {}, undefined as never);
	assert.equal((await tools.request_chunk!.execute("z", { nodeId: "ohm" }, undefined as never)).isError, true, "ohm is compressed");
	assert.notEqual((await tools.request_chunk!.execute("z2", { nodeId: "div" }, undefined as never)).isError, true);
});

test("compress first: propose_apply is refused while a chunk is open, allowed after an accept in the same turn", async () => {
	const r = call("request_chunk", { nodeId: "ohm" });
	const messages = [...teach(), r, ok(r), newChunkAttemptMessage(idOf(r), "ohm", "Ohm's law", "V = IR")];
	const ctx = ctxOf(messages);
	assert.equal((await proposeApplyTool(ctx).execute("p0", {}, undefined as never)).isError, true);
	const tools = createTeacherTools({ ...ctx, chatStore: ctx.chatStore as never, jobStore: {} as never, spawn: () => {}, applyEnabled: true });
	await tools.accept_chunk!.execute("y", {}, undefined as never);
	assert.notEqual((await tools.propose_apply!.execute("p1", {}, undefined as never)).isError, true);
});

test("list_chunks: one line per chunk with session title, contents and packed proposition names", () => {
	const store = library([OLD, { ...OLD, id: "ck_new", label: "Dividers", sentence: "ratios", chatId: "chatX", contains: ["ck_old"] }]);
	const graphStore = {
		readNodes: () => [{ id: "n_a", name: "Charge flow", statement: "s", aliases: [], createdAt: "", provenance: [{ chatId: "chat0", messageId: "m1" }] }],
		readChains: () => [],
	};
	const text = listChunksText({ chatStore: ctxOf([]).chatStore, chunkStore: store, graphStore });
	assert.match(text, /1\. \[ck_old\] Current — “current is charge flow” \(session: Earlier session; packs: Charge flow\)/);
	assert.match(text, /2\. \[ck_new\] Dividers — “ratios” \(session: deleted session; contains: ck_old\)/);
	assert.match(listChunksText({ chatStore: ctxOf([]).chatStore, chunkStore: library() }), /empty/);
});

test("plan_init buildsOn: validated against the map and the library, stored on the nodes", async () => {
	assert.deepEqual(buildsOnProblems([{ node: "a", chunks: ["ck_old"] }], new Set(["a"]), new Set(["ck_old"])), []);
	assert.equal(buildsOnProblems([{ node: "x", chunks: ["ck_nope"] }, { node: "x", chunks: ["ck_old"] }], new Set(["a"]), new Set(["ck_old"])).length, 4);
	let saved: PlanTree | null = null;
	const chatStore = { getChat: () => ({ messages: [] }), saveTree: (_id: string, t: PlanTree) => { saved = t; } } as never;
	const tools = planTools({ chatId: "c", chatStore, chunkStore: library([OLD]) });
	const refused = await tools.plan_init!.execute("p", { mermaid: "graph TD\n a[A] --> b[B]", buildsOn: [{ node: "b", chunks: ["ck_nope"] }] }, undefined as never);
	assert.equal((refused.details as { ok: boolean }).ok, false);
	const res = await tools.plan_init!.execute("p2", { mermaid: "graph TD\n a[A] --> b[B]", buildsOn: [{ node: "b", chunks: ["ck_old", "ck_old"] }] }, undefined as never);
	assert.equal((res.details as { ok: boolean }).ok, true);
	assert.deepEqual(saved!.nodes.map((n) => n.buildsOn), [undefined, ["ck_old"]]);
	assert.match((res.content[0] as { text: string }).text, /"buildsOn":\{"b":\["ck_old"\]\}/);
});

test("milestones: request_chunk only at a milestone; plan_init stores declarations and echoes declared + end nodes; contains spans the group", async () => {
	const chain: PlanTree = {
		nodes: [{ id: "ohm", title: "Ohm's law", buildsOn: ["ck_old"] }, { id: "kvl", title: "KVL", milestone: true }, { id: "div", title: "Dividers" }],
		edges: [{ from: "ohm", to: "kvl" }, { from: "kvl", to: "div" }],
		version: 1,
	};
	const messages = teach();
	const ctx = { ...ctxOf(messages, library([OLD])), chatStore: { getChat: () => ({ messages, tree: chain }), listChats: () => [] } };
	const gate = createChunkGate(ctx);
	assert.match(requestChunkRefusal({ messages, tree: chain }, gate, "ohm")!, /"ohm" is not a milestone — chunks form at milestones only \(kvl, div\)/);
	assert.equal(requestChunkRefusal({ messages, tree: chain }, gate, "kvl"), null);
	const tools = teacherChunkTools(ctx, gate);
	const req = await tools.request_chunk!.execute("rq", { nodeId: "kvl" }, undefined as never);
	assert.deepEqual((req.details as { covers: string[] }).covers, ["Ohm's law", "KVL"]);
	const asked = call("request_chunk", { nodeId: "kvl" }, "rq");
	const withAttempt = [...messages, asked, ok(asked), newChunkAttemptMessage("rq", "kvl", "KVL", "loops sum to zero")];
	const store = library([OLD]);
	const accepting = { ...ctxOf(withAttempt, store), chatStore: { getChat: () => ({ messages: withAttempt, tree: chain }), listChats: () => [] } };
	await teacherChunkTools(accepting).accept_chunk!.execute("y", {}, undefined as never);
	assert.deepEqual(store.list().find((c) => c.nodeId === "kvl")!.contains, ["ck_old"], "ohm's buildsOn rides the kvl chunk that packs it");

	let saved: PlanTree | null = null;
	const plan = planTools({ chatId: "c", chatStore: { getChat: () => ({ messages: [] }), saveTree: (_id: string, t: PlanTree) => { saved = t; } } as never });
	const refused = await plan.plan_init!.execute("p", { mermaid: "graph TD\n a[A] --> b[B]", milestones: ["zz"] }, undefined as never);
	assert.match(String((refused as { content: Array<{ text: string }> }).content[0]!.text), /milestones: \\"zz\\" is not a node/);
	const res = await plan.plan_init!.execute("p2", { mermaid: "graph TD\n a[A] --> b[B] --> c[C]", milestones: ["a"] }, undefined as never);
	assert.deepEqual(saved!.nodes.map((n) => n.milestone), [true, undefined, undefined]);
	assert.match((res.content[0] as { text: string }).text, /"milestones":\["a","c"\]/);
});
