/**
 * Chunk contracts (Shinka vision §6, docs/shinka-vision.md): the learner's
 * own one-sentence compression of a completed plan node, kept in a
 * cross-session library.
 *
 * Seams (transcript-derived, the Apply precedent):
 * - The teacher's `request_chunk {nodeId}` ends its turn; the learner's
 *   sentence arrives as a `chunk-attempt` marker (an input event, not a
 *   tool result).
 * - The teacher's `accept_chunk` saves the newest unaccepted attempt to the
 *   library VERBATIM; when the sentence does not hold, the teacher points at
 *   the flaw and requests again.
 *
 * The library is the first core store of learner state — deliberately apart
 * from the graph ledgers (which stay objective). A chunk's down-links to
 * propositions and chains are DERIVED at read time from its session span
 * (`messageIds`) joined to graph provenance; never stored.
 */

import { Type, type Static } from "typebox";

export const REQUEST_CHUNK_TOOL = "request_chunk";
export const ACCEPT_CHUNK_TOOL = "accept_chunk";
export const LIST_CHUNKS_TOOL = "list_chunks";

/** The chunk library file's format version (refuse newer, the chat precedent). */
export const CURRENT_CHUNKS_VERSION = 1;

// ─── tool input schemas (single source: tool boundary + UI parse seam) ───────

export const requestChunkInputSchema = Type.Object({
	nodeId: Type.String({ minLength: 1, description: "The plan node (slug) whose understanding the learner now compresses." }),
});
export type RequestChunkInput = Static<typeof requestChunkInputSchema>;

export const acceptChunkInputSchema = Type.Object({});
export type AcceptChunkInput = Static<typeof acceptChunkInputSchema>;

// ─── the stored record ───────────────────────────────────────────────────────

export interface Chunk {
	/** "ck_" + 12 hex. */
	id: string;
	/** The plan node's title at save time — the chunk's short label. */
	label: string;
	/** The learner's sentence (verbatim at save; freely editable later). */
	sentence: string;
	/** The source session. */
	chatId: string;
	/** The plan node slug it compresses. */
	nodeId: string;
	/** The session span it packs: every message id after the session's
	 *  previous accepted chunk (or from the start) up to the attempt. The
	 *  down-link source — joined to graph provenance at read time. */
	messageIds: string[];
	/** Earlier chunks this one contains (the node's buildsOn at save time). */
	contains: string[];
	createdAt: string;
	editedAt?: string;
}

export interface ChunksFile {
	version: number;
	chunks: Chunk[];
}

/** A chunk with its derived down-links (the API and lookup face). */
export interface ResolvedChunk extends Chunk {
	/** The source session's title; null when the session was deleted. */
	sessionTitle: string | null;
	propositions: Array<{ id: string; name: string; statement: string }>;
	/** Reasoning chains among the propositions, as names. */
	chains: Array<{ id: string; premises: string[]; conclusion: string }>;
}

// ─── marker details (UI payload; never model-visible) ────────────────────────

/** The learner's sentence answering a request_chunk call. */
export interface ChunkAttemptDetails {
	/** The request_chunk call this attempt answers. */
	requestCallId: string;
	nodeId: string;
	nodeTitle: string;
	sentence: string;
}

// ─── model-facing texts (single-sourced, the marker law) ─────────────────────

/** request_chunk's ack: the call ends the teacher's turn. */
export const CHUNK_REQUEST_ACK_TEXT =
	"Chunk requested — the learner now writes one sentence in their own words. End your turn now; say nothing more.";

/** accept_chunk's ack. */
export const CHUNK_ACCEPT_ACK_TEXT = "Chunk saved to the learner's library, in their words. Carry on with the lesson.";

/** The chunk-attempt marker's model-facing content. */
export function chunkAttemptText(nodeTitle: string, sentence: string): string {
	return `[CHUNK] My one-sentence compression of “${nodeTitle}”: ${sentence}`;
}

/** Input-gate text while a chunk request waits. */
export const CHUNK_PENDING_ERROR = "Write your one-sentence chunk first";
