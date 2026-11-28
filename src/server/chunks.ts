/**
 * The chunk library's server entry (Shinka §6): the Chunks view, the
 * in-lesson handles and the practice picker read resolved chunks; the
 * learner edits a sentence freely or deletes a chunk. Down-links derive per
 * read (core/chunks.ts) — nothing here caches.
 */

import type { ResolvedChunk } from "../core/contracts/chunks.ts";
import { resolveChunk } from "../core/chunks.ts";
import { emit } from "../core/events.ts";
import { getGraph } from "../core/graph.ts";
import { stores } from "./stores.ts";

/** Every chunk with its derived down-links and source-session title. */
export function listResolvedChunks(): ResolvedChunk[] {
	const graph = getGraph(stores.graphStore);
	const titles = new Map(stores.chatStore.listChats().map((c) => [c.id, c.title]));
	return stores.chunkStore.list().map((chunk) => resolveChunk(chunk, graph, titles.get(chunk.chatId) ?? null));
}

export type ChunkEditOutcome = { ok: true; chunk: ResolvedChunk } | { ok: false; status: 400 | 404; error: string };

/** The learner's free edit of a chunk's sentence (no agent check). */
export function editChunkSentence(id: string, sentence: unknown): ChunkEditOutcome {
	if (typeof sentence !== "string" || !sentence.trim()) return { ok: false, status: 400, error: "A chunk needs a sentence" };
	const updated = stores.chunkStore.updateSentence(id, sentence.trim());
	if (!updated) return { ok: false, status: 404, error: "No such chunk" };
	emit("chunks-changed", {});
	const resolved = listResolvedChunks().find((c) => c.id === id)!;
	return { ok: true, chunk: resolved };
}

/** Delete one chunk (stripped from every chunk that contains it). */
export function deleteChunk(id: string): boolean {
	const removed = stores.chunkStore.delete(id);
	if (removed) emit("chunks-changed", {});
	return removed;
}
