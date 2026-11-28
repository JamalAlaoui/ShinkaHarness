/**
 * THE CHUNK TOOLS (Shinka, docs/shinka-vision.md §6; contracts in
 * core/contracts/chunks.ts, folds in core/chunks.ts).
 *
 * - `request_chunk {nodeId}` (teacher): asks the learner to compress a
 *   plan node into one sentence. Server-side ack + terminate — the turn
 *   ends; the sentence arrives as a chunk-attempt INPUT (the Apply/practice
 *   pose pattern).
 * - `accept_chunk {}` (teacher): saves the newest unaccepted attempt to the
 *   library VERBATIM (the learner's words, never the model's). Not
 *   terminating — the teacher carries on with the lesson.
 * - `list_chunks {}` (teacher, prober, practice): reads the library. Always
 *   on (chunks have no setting); proposition NAMES only, the map readers'
 *   rule.
 *
 * TURN-SCOPED GATE (the practice BKT lesson): the record freezes at the
 * turn's write-ahead, so an accept → request pair inside one turn must see
 * each other through a closure seeded once from the record.
 */

import type { AgentTool } from "@earendil-works/pi-agent-core";
import { Type } from "typebox";
import {
	ACCEPT_CHUNK_TOOL,
	CHUNK_ACCEPT_ACK_TEXT,
	CHUNK_REQUEST_ACK_TEXT,
	LIST_CHUNKS_TOOL,
	REQUEST_CHUNK_TOOL,
	acceptChunkInputSchema,
	requestChunkInputSchema,
	type Chunk,
} from "../../core/contracts/chunks.ts";
import type { PlanTree } from "../../core/contracts/plan.ts";
import { acceptedChunkNodes, chunkDownLinks, chunkSpanMessageIds, milestoneGroup, milestoneIds, newChunkId, pendingChunkRequest, unacceptedAttempt, type ChunkAttempt } from "../../core/chunks.ts";
import { applyStarted, pendingApplyProposal } from "../../core/apply.ts";
import { emit } from "../../core/events.ts";
import { getGraph } from "../../core/graph.ts";
import { hasUnresolvedQuestion, type LhMessage } from "../../core/native-messages.ts";
import { phaseAt3Lh } from "../../core/phases.ts";
import type { ChunkStore, GraphStore } from "../../core/ports.ts";
import { invalidInputResult } from "../tool-execute.ts";
import { healEncodedArguments } from "./heal.ts";

/** What the chunk tools close over. */
export interface ChunkToolContext {
	chatId: string;
	chatStore: {
		getChat(id: string): { messages: LhMessage[]; tree?: PlanTree } | null;
		listChats?(): Array<{ id: string; title: string }>;
	};
	chunkStore: ChunkStore;
	/** For list_chunks' proposition names (absent = no down-links shown). */
	graphStore?: Pick<GraphStore, "readNodes" | "readChains">;
}

/** The teacher's turn-scoped chunk gate. */
export interface ChunkGate {
	/** A request waits for the learner's sentence — no new request. (An
	 *  unaccepted ATTEMPT does not block one: re-requesting is how the
	 *  teacher rejects a sentence that does not hold.) */
	open: boolean;
	/** The attempt accept_chunk may save (null = nothing to accept). */
	attempt: ChunkAttempt | null;
	/** Nodes already compressed this session. */
	accepted: Set<string>;
	requestedThisTurn: boolean;
}

function recordOf(ctx: ChunkToolContext) {
	return ctx.chatStore.getChat(ctx.chatId) ?? { messages: [] as LhMessage[] };
}

export function createChunkGate(ctx: ChunkToolContext): ChunkGate {
	const { messages } = recordOf(ctx);
	const attempt = unacceptedAttempt(messages);
	return {
		open: pendingChunkRequest(messages) !== null,
		attempt,
		accepted: acceptedChunkNodes(messages),
		requestedThisTurn: false,
	};
}

/** Why the teacher may not request a chunk for `nodeId` now, or null.
 *  Pure over the record + gate (exported for tests). */
export function requestChunkRefusal(record: { messages: readonly LhMessage[]; tree?: PlanTree }, gate: ChunkGate, nodeId: string): string | null {
	const { messages } = record;
	if (gate.requestedThisTurn) return "a chunk was already requested this turn";
	if (applyStarted(messages)) return "the Apply phase has started — chunks belong to teaching";
	if (pendingApplyProposal(messages)) return "an Apply proposal is waiting for the learner's choice";
	if (gate.open) return "a chunk request is still waiting for the learner's sentence";
	if (hasUnresolvedQuestion(messages as LhMessage[])) return "a question is still open — let the learner answer it before requesting a chunk";
	if (phaseAt3Lh(messages as LhMessage[]) !== "teach") return "teaching has not started — request a chunk only once a node has been taught and checked";
	if (!record.tree?.nodes.some((n) => n.id === nodeId)) return `"${nodeId}" is not a node of the current plan`;
	const milestones = milestoneIds(record.tree);
	if (!milestones.has(nodeId)) return `"${nodeId}" is not a milestone — chunks form at milestones only (${[...milestones].join(", ")})`;
	if (gate.accepted.has(nodeId)) return `"${nodeId}" is already compressed in this session`;
	return null;
}

export function requestChunkTool(ctx: ChunkToolContext, gate: ChunkGate): AgentTool<typeof requestChunkInputSchema> {
	return {
		name: REQUEST_CHUNK_TOOL,
		label: REQUEST_CHUNK_TOOL,
		description:
			"Ask the learner to compress a MILESTONE (with the nodes leading to it since the previous one) into ONE sentence in their own " +
			"words — once its understanding has landed, before moving on. Ends your turn; their sentence arrives as their next message. " +
			"Then either accept_chunk (nothing in it is wrong) or point at what is wrong without writing the correct version and request " +
			"again. Refused with a question or chunk request open, before teaching has started, for a node that is not a milestone or is " +
			"already compressed, and once Apply is proposed or started.",
		parameters: requestChunkInputSchema,
		executionMode: "sequential",
		prepareArguments: (args: unknown) => healEncodedArguments(args, requestChunkInputSchema) as never,
		execute: async (_id, { nodeId }) => {
			const record = recordOf(ctx);
			const refusal = requestChunkRefusal(record, gate, nodeId);
			if (refusal) return invalidInputResult(REQUEST_CHUNK_TOOL, [refusal]);
			gate.requestedThisTurn = true;
			gate.open = true;
			// A re-request supersedes an unaccepted sentence (the rejection path).
			gate.attempt = null;
			const nodeTitle = record.tree?.nodes.find((n) => n.id === nodeId)?.title ?? nodeId;
			// The nodes this chunk packs (the dock's "Packs:" line).
			const titles = new Map(record.tree!.nodes.map((n) => [n.id, n.title]));
			const covers = milestoneGroup(record.tree!, nodeId, gate.accepted).map((id) => titles.get(id) ?? id);
			return { content: [{ type: "text", text: CHUNK_REQUEST_ACK_TEXT }], details: { ok: true, nodeId, nodeTitle, covers }, terminate: true };
		},
	};
}

export function acceptChunkTool(ctx: ChunkToolContext, gate: ChunkGate): AgentTool<typeof acceptChunkInputSchema> {
	return {
		name: ACCEPT_CHUNK_TOOL,
		label: ACCEPT_CHUNK_TOOL,
		description:
			"Save the learner's latest chunk sentence to their library — exactly as they wrote it — once it holds: nothing in it is wrong " +
			"and it is about the idea — incomplete is fine. The 'builds on' chunks of the nodes it packs become the new chunk's contents. " +
			"Refused with no unaccepted sentence.",
		parameters: acceptChunkInputSchema,
		executionMode: "sequential",
		prepareArguments: (args: unknown) => healEncodedArguments(args ?? {}, acceptChunkInputSchema) as never,
		execute: async () => {
			const attempt = gate.attempt;
			if (!attempt) return invalidInputResult(ACCEPT_CHUNK_TOOL, ["there is no unaccepted chunk sentence to save"]);
			const record = recordOf(ctx);
			// Idempotent per attempt: a failed turn may have saved it already.
			const existing = ctx.chunkStore.list().find((c) => c.chatId === ctx.chatId && c.messageIds.at(-1) === attempt.messageId);
			let chunk: Chunk | undefined = existing;
			if (!chunk) {
				const library = new Set(ctx.chunkStore.list().map((c) => c.id));
				// Shinka §6: the chunk contains what the nodes it packs build on.
				const group = record.tree ? new Set(milestoneGroup(record.tree, attempt.details.nodeId, gate.accepted)) : new Set([attempt.details.nodeId]);
				const buildsOn = [...new Set((record.tree?.nodes ?? []).filter((n) => group.has(n.id)).flatMap((n) => n.buildsOn ?? []))];
				chunk = {
					id: newChunkId(),
					label: attempt.details.nodeTitle,
					sentence: attempt.details.sentence,
					chatId: ctx.chatId,
					nodeId: attempt.details.nodeId,
					messageIds: chunkSpanMessageIds(record.messages, attempt.index),
					contains: buildsOn.filter((id) => library.has(id)),
					createdAt: new Date().toISOString(),
				};
				ctx.chunkStore.create(chunk);
				emit("chunks-changed", {});
			}
			gate.accepted.add(attempt.details.nodeId);
			gate.attempt = null;
			return { content: [{ type: "text", text: CHUNK_ACCEPT_ACK_TEXT }], details: { ok: true, chunkId: chunk.id } };
		},
	};
}

const listChunksInput = Type.Object({});

/** The library as the agents read it: one line per chunk. */
export function listChunksText(ctx: Pick<ChunkToolContext, "chatStore" | "chunkStore" | "graphStore">): string {
	const chunks = ctx.chunkStore.list();
	if (chunks.length === 0) return "The chunk library is empty — the learner has not compressed anything yet.";
	const titles = new Map((ctx.chatStore.listChats?.() ?? []).map((c) => [c.id, c.title]));
	const graph = ctx.graphStore ? getGraph(ctx.graphStore) : null;
	return chunks
		.map((c, i) => {
			const parts = [`session: ${titles.get(c.chatId) ?? "deleted session"}`];
			if (c.contains.length) parts.push(`contains: ${c.contains.join(", ")}`);
			const names = graph ? chunkDownLinks(c, graph).propositions.map((p) => p.name) : [];
			if (names.length) parts.push(`packs: ${names.join("; ")}`);
			return `${i + 1}. [${c.id}] ${c.label} — “${c.sentence}” (${parts.join("; ")})`;
		})
		.join("\n");
}

export function listChunksTool(ctx: Pick<ChunkToolContext, "chatStore" | "chunkStore" | "graphStore">): AgentTool<typeof listChunksInput> {
	return {
		name: LIST_CHUNKS_TOOL,
		label: LIST_CHUNKS_TOOL,
		description:
			"List the learner's chunk library — their own one-sentence compressions of plan nodes from earlier sessions, oldest first. " +
			"Each line: the chunk's id, label (the node it compressed), the learner's sentence, its source session, the earlier chunks it " +
			"contains, and the names of the propositions it packs. Chunks are units the learner can think with: build on them, check them, train them.",
		parameters: listChunksInput,
		executionMode: "sequential",
		execute: async () => ({ content: [{ type: "text", text: listChunksText(ctx) }], details: { ok: true } }),
	};
}

/** The teacher's three chunk tools over one turn gate. */
export function teacherChunkTools(ctx: ChunkToolContext, gate: ChunkGate = createChunkGate(ctx)): Record<string, AgentTool<any>> {
	return {
		[REQUEST_CHUNK_TOOL]: requestChunkTool(ctx, gate),
		[ACCEPT_CHUNK_TOOL]: acceptChunkTool(ctx, gate),
		[LIST_CHUNKS_TOOL]: listChunksTool(ctx),
	};
}
