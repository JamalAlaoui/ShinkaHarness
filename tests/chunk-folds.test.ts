/**
 * Chunk folds, the session span, the derived down-links and the library
 * store (Shinka, docs/shinka-vision.md §6).
 */
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import test from "node:test";
import {
	milestoneGroup,
	milestoneIds,
	acceptedChunkNodes,
	chunkDownLinks,
	chunkRoots,
	chunkSpanMessageIds,
	newChunkId,
	pendingChunkRequest,
	unacceptedAttempt,
} from "../src/core/chunks.ts";
import { chunkAttemptText, CURRENT_CHUNKS_VERSION, type Chunk } from "../src/core/contracts/chunks.ts";
import { ChatInputError, inputAppends, parseChatInput } from "../src/core/input-events.ts";
import { newChunkAttemptMessage, type LhMessage } from "../src/core/native-messages.ts";
import { createChunkStore } from "../src/store/chunks.ts";
import type { GraphChain, GraphNode } from "../src/core/contracts/graph.ts";

let seq = 0;
function call(name: string, args: Record<string, unknown>, id = `c${++seq}`): LhMessage {
	return { id: `a${++seq}`, role: "assistant", content: [{ type: "toolCall", id, name, arguments: args }], stopReason: "toolUse", timestamp: 0 } as unknown as LhMessage;
}
function ok(of: LhMessage, isError = false): LhMessage {
	const b = (of as { content: Array<{ id: string; name: string }> }).content[0]!;
	return { id: `r${++seq}`, role: "toolResult", toolCallId: b.id, toolName: b.name, content: [{ type: "text", text: "" }], details: isError ? null : { ok: true }, isError, timestamp: 0 } as LhMessage;
}
function prose(text: string): LhMessage {
	return { id: `p${++seq}`, role: "assistant", content: [{ type: "text", text }], stopReason: "stop", timestamp: 0 } as unknown as LhMessage;
}
const idOf = (m: LhMessage) => (m as { content: Array<{ id: string }> }).content[0]!.id;
const tree = { nodes: [{ id: "ohm", title: "Ohm's law" }, { id: "div", title: "Dividers" }], edges: [], version: 1 };

test("request → attempt → accept: pending, unaccepted and accepted folds", () => {
	const t = prose("teaching ohm");
	const r = call("request_chunk", { nodeId: "ohm" });
	let messages: LhMessage[] = [t, r, ok(r)];
	assert.equal(pendingChunkRequest(messages)?.toolCallId, idOf(r));
	const [attempt] = inputAppends({ messages, tree }, { type: "chunk-attempt", requestCallId: idOf(r), sentence: "  V = IR, always  " });
	assert.equal((attempt as { content: string }).content, chunkAttemptText("Ohm's law", "V = IR, always"));
	messages = [...messages, attempt!];
	assert.equal(pendingChunkRequest(messages), null);
	assert.equal(unacceptedAttempt(messages)?.details.sentence, "V = IR, always");
	assert.deepEqual(chunkSpanMessageIds(messages, messages.length - 1), messages.map((m) => m.id));
	const a = call("accept_chunk", {});
	messages = [...messages, a, ok(a)];
	assert.equal(unacceptedAttempt(messages), null);
	assert.deepEqual([...acceptedChunkNodes(messages)], ["ohm"]);
	// The next span starts after the accept call's message.
	const t2 = prose("teaching dividers");
	const r2 = call("request_chunk", { nodeId: "div" });
	messages = [...messages, t2, r2, ok(r2), newChunkAttemptMessage(idOf(r2), "div", "Dividers", "ratio of resistances")];
	const span = chunkSpanMessageIds(messages, messages.length - 1);
	assert.equal(span[0], messages[messages.indexOf(a) + 1]!.id);
	assert.ok(!span.includes(t.id) && span.includes(t2.id));
});

test("a rejected attempt is superseded by a fresh request; refused calls never activate", () => {
	const r = call("request_chunk", { nodeId: "ohm" });
	const attempt = newChunkAttemptMessage(idOf(r), "ohm", "Ohm's law", "wrong");
	const again = call("request_chunk", { nodeId: "ohm" });
	const messages = [r, ok(r), attempt, prose("not quite"), again, ok(again)];
	assert.equal(unacceptedAttempt(messages), null);
	assert.equal(pendingChunkRequest(messages)?.toolCallId, idOf(again));
	const refused = call("request_chunk", { nodeId: "x" });
	assert.equal(pendingChunkRequest([refused, ok(refused, true)]), null);
});

test("chunk-attempt input: strict parse; only against the waiting request; the request gates other input", () => {
	assert.throws(() => parseChatInput({ type: "chunk-attempt", requestCallId: "r", sentence: "  " }), ChatInputError);
	const r = call("request_chunk", { nodeId: "ohm" });
	const record = { messages: [r, ok(r)], tree };
	assert.throws(() => inputAppends(record, { type: "text", text: "hi" }), /one-sentence chunk first/);
	assert.throws(() => inputAppends(record, { type: "chunk-attempt", requestCallId: "other", sentence: "x" }), /no pending chunk request/);
	assert.throws(() => inputAppends({ messages: [], tree }, { type: "chunk-attempt", requestCallId: idOf(r), sentence: "x" }), /no pending chunk request/);
});

test("down-links derive from the span: provenance join and the all-members chain rule", () => {
	const node = (id: string, chatId: string, messageId: string): GraphNode => ({ id, name: id.toUpperCase(), statement: `${id} holds`, aliases: [], createdAt: "", provenance: [{ chatId, messageId }] });
	const nodes = [node("n_a", "c1", "m1"), node("n_b", "c1", "m2"), node("n_c", "c1", "m9"), node("n_d", "c2", "m1")];
	const chains: GraphChain[] = [
		{ id: "arg_1", premises: ["n_a"], conclusion: "n_b", provenance: [], createdAt: "" },
		{ id: "arg_2", premises: ["n_a", "n_c"], conclusion: "n_b", provenance: [], createdAt: "" },
	];
	const links = chunkDownLinks({ chatId: "c1", messageIds: ["m1", "m2"] }, { nodes, chains });
	assert.deepEqual(links.propositions.map((p) => p.id), ["n_a", "n_b"]);
	assert.deepEqual(links.chains, [{ id: "arg_1", premises: ["N_A"], conclusion: "N_B" }]);
});

test("chunkRoots: chunks no other chunk contains", () => {
	const roots = chunkRoots([{ id: "a", contains: [] }, { id: "b", contains: ["a"] }, { id: "c", contains: [] }]);
	assert.deepEqual(roots.map((c) => c.id), ["b", "c"]);
	assert.match(newChunkId(), /^ck_[0-9a-f]{12}$/);
});

test("chunk store: create, edit, delete strips contains, deleteBySession, newer versions refused", () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "chunks-"));
	try {
		const store = createChunkStore(dir);
		const base = { label: "L", sentence: "s", nodeId: "n", messageIds: [], createdAt: "t" };
		const a: Chunk = { ...base, id: "ck_a", chatId: "c1", contains: [] };
		const b: Chunk = { ...base, id: "ck_b", chatId: "c2", contains: ["ck_a"] };
		const c: Chunk = { ...base, id: "ck_c", chatId: "c1", contains: [] };
		store.create(a);
		store.create(b);
		store.create(c);
		assert.deepEqual(store.list().map((x) => x.id), ["ck_a", "ck_b", "ck_c"]);
		const edited = store.updateSentence("ck_b", "new words");
		assert.equal(edited?.sentence, "new words");
		assert.ok(edited?.editedAt);
		assert.equal(store.updateSentence("nope", "x"), null);
		assert.equal(store.deleteBySession("c1"), 2);
		assert.deepEqual(store.list(), [{ ...b, sentence: "new words", editedAt: edited!.editedAt, contains: [] }]);
		assert.equal(store.delete("ck_b"), true);
		assert.equal(store.delete("ck_b"), false);
		fs.writeFileSync(path.join(dir, "chunks.json"), JSON.stringify({ version: CURRENT_CHUNKS_VERSION + 1, chunks: [a] }));
		assert.deepEqual(store.list(), []);
		assert.throws(() => store.create(c), /newer app version/);
	} finally {
		fs.rmSync(dir, { recursive: true, force: true });
	}
});

test("milestones: declared nodes plus every end node; a chunk packs its milestone and what leads to it since the last one", () => {
	const tree = {
		nodes: [{ id: "a", title: "A" }, { id: "b", title: "B", milestone: true as const }, { id: "c", title: "C" }, { id: "d", title: "D" }],
		edges: [{ from: "a", to: "b" }, { from: "b", to: "c" }, { from: "c", to: "d" }],
	};
	assert.deepEqual([...milestoneIds(tree)], ["b", "d"]);
	assert.deepEqual([...milestoneIds({ ...tree, nodes: tree.nodes.map(({ milestone: _m, ...n }) => n) })], ["d"], "no declarations: the ends only");
	assert.deepEqual(milestoneIds(undefined).size, 0);
	assert.deepEqual(milestoneGroup(tree, "b", []), ["a", "b"]);
	assert.deepEqual(milestoneGroup(tree, "d", ["b"]), ["c", "d"], "what b packed is not packed again");
	assert.deepEqual(milestoneGroup(tree, "d", []), ["a", "b", "c", "d"]);
});
