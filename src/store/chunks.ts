/**
 * ChunkStore — the fs JSON adapter for the learner's chunk library
 * (Shinka §6): one file, data/chunks/chunks.json, `{version, chunks}`.
 *
 * Implements core/ports.ts ChunkStore. Read-modify-write through the atomic
 * writer (a torn write never replaces the file). A file stamped NEWER than
 * this build reads as empty and is never rewritten (the chat store's honest
 * refusal) — writes throw instead of clobbering what this build can't read.
 * Wired in the composition root (src/server/stores.ts).
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { PATHS } from "../../config.ts";
import type { ChunkStore } from "../core/ports.ts";
import { CURRENT_CHUNKS_VERSION, type Chunk, type ChunksFile } from "../core/contracts/chunks.ts";
import { writeFileAtomicSync } from "./atomic-write.ts";

function isChunk(value: unknown): value is Chunk {
	const c = value as Partial<Chunk> | null;
	return (
		!!c &&
		typeof c.id === "string" &&
		typeof c.label === "string" &&
		typeof c.sentence === "string" &&
		typeof c.chatId === "string" &&
		typeof c.nodeId === "string" &&
		Array.isArray(c.messageIds) &&
		Array.isArray(c.contains) &&
		typeof c.createdAt === "string"
	);
}

export function createChunkStore(dir: string): ChunkStore {
	const file = path.join(/* turbopackIgnore: true */ dir, "chunks.json");

	/** The file's chunks, or "newer" when this build must not touch it. */
	function read(): Chunk[] | "newer" {
		let parsed: unknown;
		try {
			parsed = JSON.parse(fs.readFileSync(/* turbopackIgnore: true */ file, "utf-8"));
		} catch {
			return [];
		}
		const v = (parsed as { version?: unknown })?.version;
		if (typeof v === "number" && v > CURRENT_CHUNKS_VERSION) {
			console.error(`[chunks] library stamped with version ${v} > ${CURRENT_CHUNKS_VERSION} — this app build is older; refusing to read it`);
			return "newer";
		}
		const chunks = (parsed as { chunks?: unknown })?.chunks;
		return Array.isArray(chunks) ? chunks.filter(isChunk) : [];
	}

	function readAll(): Chunk[] {
		const chunks = read();
		return chunks === "newer" ? [] : chunks;
	}

	function mutate(fn: (chunks: Chunk[]) => Chunk[]): void {
		const chunks = read();
		if (chunks === "newer") throw new Error("The chunk library was written by a newer app version; refusing to modify it.");
		const next: ChunksFile = { version: CURRENT_CHUNKS_VERSION, chunks: fn(chunks) };
		fs.mkdirSync(dir, { recursive: true });
		writeFileAtomicSync(file, JSON.stringify(next, null, "\t"));
	}

	/** Remove `ids` and strip them from every survivor's `contains`. */
	function without(chunks: Chunk[], ids: ReadonlySet<string>): Chunk[] {
		return chunks
			.filter((c) => !ids.has(c.id))
			.map((c) => (c.contains.some((id) => ids.has(id)) ? { ...c, contains: c.contains.filter((id) => !ids.has(id)) } : c));
	}

	return {
		list: readAll,
		get: (id) => readAll().find((c) => c.id === id) ?? null,
		create(chunk) {
			mutate((chunks) => [...chunks, chunk]);
		},
		updateSentence(id, sentence) {
			let updated: Chunk | null = null;
			mutate((chunks) =>
				chunks.map((c) => {
					if (c.id !== id) return c;
					updated = { ...c, sentence, editedAt: new Date().toISOString() };
					return updated;
				}),
			);
			return updated;
		},
		delete(id) {
			if (!readAll().some((c) => c.id === id)) return false;
			mutate((chunks) => without(chunks, new Set([id])));
			return true;
		},
		deleteBySession(chatId) {
			const ids = new Set(readAll().filter((c) => c.chatId === chatId).map((c) => c.id));
			if (ids.size === 0) return 0;
			mutate((chunks) => without(chunks, ids));
			return ids.size;
		},
	};
}

/** The live library. */
export const chunkStore: ChunkStore = createChunkStore(PATHS.chunks);
