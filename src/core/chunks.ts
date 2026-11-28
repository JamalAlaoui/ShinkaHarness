/**
 * Chunk folds and derivations (docs/shinka-vision.md §6; contracts in
 * contracts/chunks.ts). Pure scans over the native record — the transcript
 * is the only in-session state — plus the read-time down-link derivation
 * over the graph (a chunk never stores its propositions).
 *
 * HONEST ACTIVATION (the Apply/practice precedent): a call counts only
 * through a CLEAN result. Refused calls never activate.
 */

import type { AssistantMessage } from "@earendil-works/pi-ai";
import type { GraphChain, GraphNode } from "./contracts/graph.ts";
import type { PlanTree } from "./contracts/plan.ts";
import type { LhMessage } from "./native-messages.ts";
import { cleanCalls, markersOf, type ApplyToolCall } from "./apply.ts";
import {
	ACCEPT_CHUNK_TOOL,
	REQUEST_CHUNK_TOOL,
	type Chunk,
	type ChunkAttemptDetails,
	type RequestChunkInput,
	type ResolvedChunk,
} from "./contracts/chunks.ts";

/** The record index of the assistant message carrying a call; -1 if absent. */
function callIndex(messages: readonly LhMessage[], callId: string): number {
	return messages.findIndex(
		(m) => m.role === "assistant" && (m as AssistantMessage).content.some((b) => b.type === "toolCall" && b.id === callId),
	);
}

export interface ChunkAttempt {
	index: number;
	messageId: string;
	details: ChunkAttemptDetails;
}

/** Every chunk-attempt marker, oldest first. */
export function chunkAttempts(messages: readonly LhMessage[]): ChunkAttempt[] {
	return markersOf<ChunkAttemptDetails>(messages, "chunk-attempt").map(({ marker, index, details }) => ({
		index,
		messageId: marker.id,
		details,
	}));
}

/** The attempt answering a given request, if any. */
export function attemptFor(messages: readonly LhMessage[], requestCallId: string): ChunkAttempt | null {
	return chunkAttempts(messages).find((a) => a.details?.requestCallId === requestCallId) ?? null;
}

/** The request_chunk call waiting for the learner's sentence: the newest
 *  clean request with no attempt answering it. */
export function pendingChunkRequest(messages: readonly LhMessage[]): ApplyToolCall<RequestChunkInput> | null {
	const latest = cleanCalls<RequestChunkInput>(messages, REQUEST_CHUNK_TOOL).at(-1);
	if (!latest) return null;
	return attemptFor(messages, latest.toolCallId) ? null : latest;
}

/** The node a request_chunk call asked about: its call argument, titled by
 *  the result's details, with the titles of the nodes its chunk packs (the
 *  dock and the optimistic attempt read this). */
export function requestedNode(messages: readonly LhMessage[], requestCallId: string): { nodeId: string; nodeTitle: string; covers: string[] } | null {
	const call = cleanCalls<RequestChunkInput>(messages, REQUEST_CHUNK_TOOL).find((c) => c.toolCallId === requestCallId);
	if (!call) return null;
	const result = messages.find((m) => m.role === "toolResult" && (m as { toolCallId?: string }).toolCallId === requestCallId);
	const details = (result as { details?: { nodeTitle?: unknown; covers?: unknown } } | undefined)?.details;
	const title = details?.nodeTitle;
	const covers = Array.isArray(details?.covers) ? details.covers.filter((c): c is string => typeof c === "string" && c.length > 0) : [];
	return { nodeId: call.input.nodeId, nodeTitle: typeof title === "string" && title ? title : call.input.nodeId, covers };
}

// ─── milestones (where chunks form) ──────────────────────────────────────────

/** The plan's milestones: the nodes the teacher declared (`milestone`) plus
 *  every END node (no other node depends on it) — so the last node is
 *  always one, and a plan with no declarations chunks at its ends only. */
export function milestoneIds(
	tree: { nodes: ReadonlyArray<Pick<PlanTree["nodes"][number], "id" | "milestone">>; edges: ReadonlyArray<{ from: string }> } | undefined,
): Set<string> {
	if (!tree) return new Set();
	const prerequisites = new Set(tree.edges.map((e) => e.from));
	return new Set(tree.nodes.filter((n) => n.milestone || !prerequisites.has(n.id)).map((n) => n.id));
}

/** A node and everything it (transitively) rests on. */
function withAncestors(tree: Pick<PlanTree, "edges">, id: string): Set<string> {
	const out = new Set<string>([id]);
	const stack = [id];
	while (stack.length) {
		const at = stack.pop()!;
		for (const e of tree.edges) if (e.to === at && !out.has(e.from)) { out.add(e.from); stack.push(e.from); }
	}
	return out;
}

/** The nodes a milestone's chunk packs, in plan order: the milestone and
 *  what it rests on, minus what the session's already-compressed
 *  milestones packed. */
export function milestoneGroup(tree: Pick<PlanTree, "nodes" | "edges">, milestoneId: string, compressed: Iterable<string>): string[] {
	const group = withAncestors(tree, milestoneId);
	for (const done of compressed) if (done !== milestoneId) for (const id of withAncestors(tree, done)) group.delete(id);
	group.add(milestoneId);
	return tree.nodes.filter((n) => group.has(n.id)).map((n) => n.id);
}

/** Clean accept_chunk calls with their record indices, oldest first. */
function acceptIndices(messages: readonly LhMessage[]): number[] {
	return cleanCalls(messages, ACCEPT_CHUNK_TOOL)
		.map((c) => callIndex(messages, c.toolCallId))
		.filter((i) => i >= 0);
}

/** The attempt each clean accept_chunk accepted: the newest attempt before it. */
export function acceptedAttempts(messages: readonly LhMessage[]): ChunkAttempt[] {
	const attempts = chunkAttempts(messages);
	const out: ChunkAttempt[] = [];
	for (const at of acceptIndices(messages)) {
		const attempt = attempts.filter((a) => a.index < at).at(-1);
		if (attempt && !out.includes(attempt)) out.push(attempt);
	}
	return out;
}

/** The attempt a given accept_chunk call accepted (its card's sentence). */
export function attemptAcceptedBy(messages: readonly LhMessage[], acceptCallId: string): ChunkAttempt | null {
	const at = callIndex(messages, acceptCallId);
	if (at < 0) return null;
	return chunkAttempts(messages).filter((a) => a.index < at).at(-1) ?? null;
}

/** The attempt the teacher has not judged into the library yet: the attempt
 *  answering the NEWEST clean request, when no clean accept_chunk follows it.
 *  Null once accepted, or when a newer request superseded it (a rejection). */
export function unacceptedAttempt(messages: readonly LhMessage[]): ChunkAttempt | null {
	const latest = cleanCalls<RequestChunkInput>(messages, REQUEST_CHUNK_TOOL).at(-1);
	if (!latest) return null;
	const attempt = attemptFor(messages, latest.toolCallId);
	if (!attempt) return null;
	return acceptIndices(messages).some((i) => i > attempt.index) ? null : attempt;
}

/** The plan nodes compressed (accepted) in this session. */
export function acceptedChunkNodes(messages: readonly LhMessage[]): Set<string> {
	return new Set(acceptedAttempts(messages).map((a) => a.details.nodeId));
}

/** The session span an attempt packs: every message id after the session's
 *  previous accepted chunk (its accept_chunk call's message) — or from the
 *  start — up to and including the attempt. */
export function chunkSpanMessageIds(messages: readonly LhMessage[], attemptIndex: number): string[] {
	const previous = acceptIndices(messages).filter((i) => i < attemptIndex).at(-1);
	const start = previous === undefined ? 0 : previous + 1;
	return messages
		.slice(start, attemptIndex + 1)
		.map((m) => (m as { id?: unknown }).id)
		.filter((id): id is string => typeof id === "string" && id.length > 0);
}

// ─── library derivations ─────────────────────────────────────────────────────

/** The down-links: propositions anchored in the chunk's span (provenance
 *  {chatId, messageId ∈ span}), and the chains whose conclusion and every
 *  premise are among them. Derived at read time — follows extraction,
 *  deletion and simplification automatically. */
export function chunkDownLinks(
	chunk: Pick<Chunk, "chatId" | "messageIds">,
	graph: { nodes: readonly GraphNode[]; chains: readonly GraphChain[] },
): Pick<ResolvedChunk, "propositions" | "chains"> {
	const span = new Set(chunk.messageIds);
	const nodes = graph.nodes.filter((n) => n.provenance.some((p) => p.chatId === chunk.chatId && span.has(p.messageId)));
	const ids = new Set(nodes.map((n) => n.id));
	const names = new Map(nodes.map((n) => [n.id, n.name]));
	const chains = graph.chains
		.filter((c) => ids.has(c.conclusion) && c.premises.length > 0 && c.premises.every((p) => ids.has(p)))
		.map((c) => ({ id: c.id, premises: c.premises.map((p) => names.get(p)!), conclusion: names.get(c.conclusion)! }));
	return { propositions: nodes.map((n) => ({ id: n.id, name: n.name, statement: n.statement })), chains };
}

/** A chunk with its down-links and source-session title. */
export function resolveChunk(
	chunk: Chunk,
	graph: { nodes: readonly GraphNode[]; chains: readonly GraphChain[] },
	sessionTitle: string | null,
): ResolvedChunk {
	return { ...chunk, sessionTitle, ...chunkDownLinks(chunk, graph) };
}

/** The library's roots: chunks no other chunk contains (the tree's top). */
export function chunkRoots<T extends Pick<Chunk, "id" | "contains">>(chunks: readonly T[]): T[] {
	const contained = new Set(chunks.flatMap((c) => c.contains));
	return chunks.filter((c) => !contained.has(c.id));
}

/** A fresh chunk id: "ck_" + 12 hex. */
export function newChunkId(): string {
	const bytes = new Uint8Array(6);
	crypto.getRandomValues(bytes);
	return `ck_${Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")}`;
}

// ─── markdown faces (side chat + session export share ONE rule) ──────────────

const textOf = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

/** The teacher's request as one line. */
export function chunkRequestLine(nodeTitle: string): string {
	return nodeTitle ? `The teacher asked the learner to compress “${nodeTitle}” into one sentence.` : "The teacher asked the learner for a one-sentence chunk.";
}

/** The learner's attempt as one line. */
export function chunkAttemptLine(details: unknown): string {
	const d = (details ?? {}) as Partial<ChunkAttemptDetails>;
	return `The learner's chunk${textOf(d.nodeTitle) ? ` for “${textOf(d.nodeTitle)}”` : ""}: ${textOf(d.sentence)}`;
}

/** The accepted chunk as one line. */
export function chunkSavedLine(sentence: string): string {
	return sentence ? `Chunk saved: ${sentence}` : "Chunk saved.";
}
