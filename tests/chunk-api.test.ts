/**
 * The chunk library's routes (Shinka, docs/shinka-vision.md §6): GET
 * resolves down-links and source titles, PATCH edits a sentence freely,
 * DELETE removes a chunk; session deletion follows its mode; picked chunks
 * ride the creation's graph-context marker.
 *
 * Runs against the live stores (the chat tests' convention) and removes
 * every chunk and chat it creates.
 */
import assert from "node:assert/strict";
import { after, describe, it } from "node:test";
import { stores } from "../src/server/stores.ts";
import { chatStore } from "../src/store/chats.ts";
import type { Chunk, ResolvedChunk } from "../src/core/contracts/chunks.ts";
import type { LhMarkerMessage } from "../src/core/native-messages.ts";

const chunksRoute = await import("../app/api/chunks/route.ts");
const chunkRoute = await import("../app/api/chunks/[id]/route.ts");
const chatRoute = await import("../app/api/chats/[id]/route.ts");
const chatsRoute = await import("../app/api/chats/route.ts");

const created: string[] = [];
const chats: string[] = [];
after(() => {
	for (const id of created) stores.chunkStore.delete(id);
	for (const id of chats) chatStore.deleteChat(id);
});

let n = 0;
function chunk(chatId: string, extra: Partial<Chunk> = {}): Chunk {
	const c: Chunk = { id: `ck_test${String(++n).padStart(6, "0")}`, label: "Label", sentence: "A sentence", chatId, nodeId: "n", messageIds: [], contains: [], createdAt: new Date().toISOString(), ...extra };
	stores.chunkStore.create(c);
	created.push(c.id);
	return c;
}
const params = (id: string) => ({ params: Promise.resolve({ id }) });
async function list(): Promise<ResolvedChunk[]> {
	return ((await (await chunksRoute.GET()).json()) as { chunks: ResolvedChunk[] }).chunks;
}

describe("the chunk routes", () => {
	it("GET resolves the source title (null once deleted); PATCH edits; DELETE strips contains", async () => {
		const chat = chatStore.createChat("Chunk API source");
		chats.push(chat.id);
		const a = chunk(chat.id);
		const b = chunk("chat_gone", { contains: [a.id] });
		const got = await list();
		assert.equal(got.find((c) => c.id === a.id)?.sessionTitle, "Chunk API source");
		assert.equal(got.find((c) => c.id === b.id)?.sessionTitle, null);

		const patch = (id: string, sentence: unknown) => chunkRoute.PATCH(new Request(`http://test/api/chunks/${id}`, { method: "PATCH", body: JSON.stringify({ sentence }) }), params(id));
		assert.equal((await patch(a.id, "  ")).status, 400);
		assert.equal((await patch("ck_nope", "x")).status, 404);
		const edited = await patch(a.id, " New words ");
		assert.equal(edited.status, 200);
		assert.equal(((await edited.json()) as { chunk: ResolvedChunk }).chunk.sentence, "New words");

		const del = (id: string) => chunkRoute.DELETE(new Request(`http://test/api/chunks/${id}`, { method: "DELETE" }), params(id));
		assert.equal((await del(a.id)).status, 200);
		assert.equal((await del(a.id)).status, 404);
		assert.deepEqual((await list()).find((c) => c.id === b.id)?.contains, []);
	});

	it("session deletion follows its mode: preserve-graph keeps chunks, delete-nodes removes them", async () => {
		const del = (id: string, mode: string) => chatRoute.DELETE(new Request(`http://test/api/chats/${id}?mode=${mode}`, { method: "DELETE" }), params(id));
		const keep = chatStore.createChat("Keep my chunks");
		const kept = chunk(keep.id);
		assert.equal((await del(keep.id, "preserve-graph")).status, 200);
		assert.ok(stores.chunkStore.get(kept.id), "preserve-graph keeps the chunk");
		const gone = chatStore.createChat("Never happened");
		const removed = chunk(gone.id);
		assert.equal((await del(gone.id, "delete-nodes")).status, 200);
		assert.equal(stores.chunkStore.get(removed.id), null, "delete-nodes takes the chunk");
	});

	it("picked chunks ride the creation's graph-context marker; unknown ids are ignored", async () => {
		const c = chunk("chat_src", { label: "Ohm's law", sentence: "V = IR" });
		const res = await chatsRoute.POST(new Request("http://test/api/chats", { method: "POST", body: JSON.stringify({ title: "Practice chunk", kind: "practice", graphContext: { propositions: [], chunks: [c.id, "ck_unknown"] } }) }));
		const { id } = (await res.json()) as { id: string };
		chats.push(id);
		const [marker] = chatStore.getChat(id)!.messages as LhMarkerMessage[];
		assert.equal(marker?.customType, "graph-context");
		assert.match(marker!.content, new RegExp(`\\[${c.id}\\] Ohm's law: V = IR`));
		assert.deepEqual((marker!.details as { chunks: unknown[] }).chunks, [{ id: c.id, label: "Ohm's law", sentence: "V = IR", propositionIds: [] }]);
	});
});
