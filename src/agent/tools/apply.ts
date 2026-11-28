/**
 * THE APPLY TOOLS (Shinka, docs/shinka-vision.md §4; contracts in
 * core/contracts/apply.ts, folds in core/apply.ts).
 *
 * - `propose_apply` (teacher, only when the session's Apply choice is on):
 *   proposes the Apply phase. Server-side ack + terminate — the turn ends;
 *   the learner's choice arrives as an apply-decision INPUT (not this
 *   call's result), the practice-pose pattern.
 * - `project_lock` / `project_verdict` (mentor): lock (or re-lock) the
 *   project; pass it. Plain acks — the mentor speaks its closing words and
 *   ends the turn per doctrine.
 *
 * TURN-SCOPED GATES (the practice BKT lesson, tools/practice.ts): the
 * record freezes at the turn's write-ahead, so a lock → verdict pair inside
 * one turn could never see each other through it. Each gate seeds ONCE from
 * the record at construction (one registry per turn) and the executes flip
 * the closure. Refusals are error results the model retries on.
 */

import type { AgentTool } from "@earendil-works/pi-agent-core";
import {
	APPLY_PROPOSED_ACK_TEXT,
	PROJECT_LOCK_ACK_TEXT,
	PROJECT_VERDICT_ACK_TEXT,
	PROJECT_LOCK_TOOL,
	PROJECT_VERDICT_TOOL,
	PROPOSE_APPLY_TOOL,
	projectLockInputSchema,
	projectVerdictInputSchema,
	proposeApplyInputSchema,
} from "../../core/contracts/apply.ts";
import { activeProjectLock, applyStarted, pendingApplyProposal, sessionComplete } from "../../core/apply.ts";
import { hasUnresolvedQuestion, type LhMessage } from "../../core/native-messages.ts";
import { phaseAt3Lh } from "../../core/phases.ts";
import { pendingChunkRequest, unacceptedAttempt } from "../../core/chunks.ts";
import { invalidInputResult } from "../tool-execute.ts";
import { healEncodedArguments } from "./heal.ts";

/** The record-reading context the gates seed from. */
export interface ApplyToolContext {
	chatId: string;
	chatStore: { getChat(id: string): { messages: LhMessage[] } | null };
}

function messagesOf(ctx: ApplyToolContext): LhMessage[] {
	return ctx.chatStore.getChat(ctx.chatId)?.messages ?? [];
}

// ─── propose_apply (teacher) ─────────────────────────────────────────────────

/** Why the teacher may not propose now, or null when it may. Pure over the
 *  record (exported for tests). */
export function proposeApplyRefusal(
	messages: readonly LhMessage[],
	/** Is a chunk open? The teacher's turn gate knows better than the frozen
	 *  record (an accept earlier in this turn); default: the record. */
	chunkOpen: boolean = pendingChunkRequest(messages) !== null || unacceptedAttempt(messages) !== null,
): string | null {
	if (applyStarted(messages)) return "the Apply phase has already started — the mentor runs it now";
	if (pendingApplyProposal(messages)) return "a proposal is already waiting for the learner's choice";
	if (hasUnresolvedQuestion(messages as LhMessage[])) return "a question is still open — let the learner answer it before proposing";
	// Shinka §6: compress first, then Apply.
	if (chunkOpen) return "a chunk is still open — judge the learner's sentence (accept_chunk) before proposing";
	if (phaseAt3Lh(messages as LhMessage[]) !== "teach") return "teaching has not started — propose only once the goal has been taught and checked";
	return null;
}

export function proposeApplyTool(ctx: ApplyToolContext, chunkGate?: { open: boolean; attempt: unknown }): AgentTool<typeof proposeApplyInputSchema> {
	let proposedThisTurn = false;
	return {
		name: PROPOSE_APPLY_TOOL,
		label: PROPOSE_APPLY_TOOL,
		description:
			"Propose the Apply phase: a real project outside the app that requires the whole goal, which a mentor designs with the " +
			"learner and assesses in an oral defense. Ends your turn — the learner chooses Start project or Not yet (with optional " +
			"text saying what they want more of), and that choice arrives as their next message. Refused with a question open, " +
			"before teaching has started, while a proposal is already waiting, and once Apply has started.",
		parameters: proposeApplyInputSchema,
		executionMode: "sequential",
		prepareArguments: (args: unknown) => healEncodedArguments(args, proposeApplyInputSchema) as never,
		execute: async () => {
			const refusal = proposedThisTurn ? "a proposal was already made this turn" : proposeApplyRefusal(messagesOf(ctx), ...(chunkGate ? [chunkGate.open || chunkGate.attempt !== null] : []));
			if (refusal) return invalidInputResult(PROPOSE_APPLY_TOOL, [refusal]);
			proposedThisTurn = true;
			return { content: [{ type: "text", text: APPLY_PROPOSED_ACK_TEXT }], details: { ok: true }, terminate: true };
		},
	};
}

// ─── project_lock / project_verdict (mentor) ─────────────────────────────────

/** The mentor's turn-scoped gate. */
export interface MentorGate {
	/** The active lock's hidden-check count (null = nothing locked yet). */
	lockedChecks: number | null;
	complete: boolean;
}

export function createMentorGate(ctx: ApplyToolContext): MentorGate {
	const messages = messagesOf(ctx);
	const lock = activeProjectLock(messages);
	return {
		lockedChecks: lock ? (Array.isArray(lock.input.hiddenChecks) ? lock.input.hiddenChecks.length : 0) : null,
		complete: sessionComplete(messages),
	};
}

function nonBlank(values: readonly string[]): boolean {
	return values.every((v) => v.trim().length > 0);
}

export function projectLockTool(gate: MentorGate): AgentTool<typeof projectLockInputSchema> {
	return {
		name: PROJECT_LOCK_TOOL,
		label: PROJECT_LOCK_TOOL,
		description:
			"Lock the Apply project once the learner agrees: title, brief and deliverables are shown to the learner; hiddenChecks " +
			"(the understanding the defense must reach) are never shown before a pass. Locking again replaces the previous lock " +
			"(renegotiation) — do that only when the learner asks to change the project.",
		parameters: projectLockInputSchema,
		executionMode: "sequential",
		prepareArguments: (args: unknown) => healEncodedArguments(args, projectLockInputSchema) as never,
		execute: async (_toolCallId, input) => {
			if (gate.complete) return invalidInputResult(PROJECT_LOCK_TOOL, ["the session is complete — nothing can be locked any more"]);
			const problems: string[] = [];
			if (!input.title.trim() || !input.brief.trim()) problems.push("title and brief must be non-empty");
			if (!nonBlank(input.deliverables)) problems.push("every deliverable must be non-empty");
			if (!nonBlank(input.hiddenChecks)) problems.push("every hidden check must be non-empty");
			if (problems.length) return invalidInputResult(PROJECT_LOCK_TOOL, problems);
			gate.lockedChecks = input.hiddenChecks.length;
			return { content: [{ type: "text", text: PROJECT_LOCK_ACK_TEXT }], details: { ok: true } };
		},
	};
}

export function projectVerdictTool(gate: MentorGate): AgentTool<typeof projectVerdictInputSchema> {
	return {
		name: PROJECT_VERDICT_TOOL,
		label: PROJECT_VERDICT_TOOL,
		description:
			"Pass the Apply project — only when the deliverables are met and every hidden check has been covered in the defense. " +
			"demonstrated: what the learner showed; repaired: what was repaired along the way (empty string if nothing); checkCoverage: " +
			"one entry per hidden check of the active lock, in order. The session then becomes complete and read-only.",
		parameters: projectVerdictInputSchema,
		executionMode: "sequential",
		prepareArguments: (args: unknown) => healEncodedArguments(args, projectVerdictInputSchema) as never,
		execute: async (_toolCallId, input) => {
			if (gate.complete) return invalidInputResult(PROJECT_VERDICT_TOOL, ["the session is already complete"]);
			if (gate.lockedChecks === null) return invalidInputResult(PROJECT_VERDICT_TOOL, ["no project is locked — lock one with project_lock first"]);
			const problems: string[] = [];
			if (input.checkCoverage.length !== gate.lockedChecks) {
				problems.push(`checkCoverage needs exactly ${gate.lockedChecks} entries — one per hidden check of the active lock, in order (got ${input.checkCoverage.length})`);
			}
			if (!input.demonstrated.trim()) problems.push("demonstrated must be non-empty");
			if (!nonBlank(input.checkCoverage)) problems.push("every checkCoverage entry must be non-empty");
			if (problems.length) return invalidInputResult(PROJECT_VERDICT_TOOL, problems);
			gate.complete = true;
			return { content: [{ type: "text", text: PROJECT_VERDICT_ACK_TEXT }], details: { ok: true } };
		},
	};
}

/** The mentor's own two tools over one gate (the side tools join in the
 *  agent factory). */
export function mentorProjectTools(gate: MentorGate): Record<string, AgentTool<any>> {
	return {
		[PROJECT_LOCK_TOOL]: projectLockTool(gate),
		[PROJECT_VERDICT_TOOL]: projectVerdictTool(gate),
	};
}
