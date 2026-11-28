/**
 * Apply-phase record folds (docs/shinka-vision.md §4; contracts in
 * contracts/apply.ts). Pure scans over the native record — the transcript
 * is the only state: no stored phase flag, no latch.
 *
 * HONEST ACTIVATION (the practice precedent, native-messages.ts): a tool
 * call counts only through a CLEAN result (not an error). Refused calls
 * return error results the model retries on, so they never activate.
 */

import type { AssistantMessage, ToolResultMessage } from "@earendil-works/pi-ai";
import type { LhMarkerMessage, LhMessage } from "./native-messages.ts";
import {
	PROJECT_LOCK_TOOL,
	PROJECT_VERDICT_TOOL,
	PROPOSE_APPLY_TOOL,
	type ApplyDecisionDetails,
	type ProjectAbandonedDetails,
	type ProjectLockInput,
	type ProjectVerdictInput,
	type ProposeApplyInput,
} from "./contracts/apply.ts";

/** One clean (acknowledged) tool call located in the record. */
export interface ApplyToolCall<T> {
	toolCallId: string;
	/** The assistant message carrying the call. */
	messageId: string;
	/** The call's arguments as recorded (the boundary validated them). */
	input: T;
}

function cleanResultIds(messages: readonly LhMessage[], toolName: string): Set<string> {
	const ids = new Set<string>();
	for (const m of messages) {
		if (m.role !== "toolResult") continue;
		const result = m as ToolResultMessage;
		if (result.toolName === toolName && !result.isError) ids.add(result.toolCallId);
	}
	return ids;
}

/** Every clean call of `toolName`, oldest first. Calls in failed/aborted
 *  generations never executed and are skipped. (Shared with the chunk folds.) */
export function cleanCalls<T>(messages: readonly LhMessage[], toolName: string): ApplyToolCall<T>[] {
	const clean = cleanResultIds(messages, toolName);
	const out: ApplyToolCall<T>[] = [];
	for (const m of messages) {
		if (m.role !== "assistant") continue;
		const assistant = m as AssistantMessage & { id: string };
		if (assistant.stopReason === "error" || assistant.stopReason === "aborted") continue;
		for (const block of assistant.content) {
			if (block.type === "toolCall" && block.name === toolName && clean.has(block.id)) {
				out.push({ toolCallId: block.id, messageId: assistant.id, input: block.arguments as T });
			}
		}
	}
	return out;
}

/** Every marker of one customType, with its record index. */
export function markersOf<T>(messages: readonly LhMessage[], customType: LhMarkerMessage["customType"]): Array<{ marker: LhMarkerMessage; index: number; details: T }> {
	const out: Array<{ marker: LhMarkerMessage; index: number; details: T }> = [];
	messages.forEach((m, index) => {
		if (m.role === "custom" && (m as LhMarkerMessage).customType === customType) {
			out.push({ marker: m as LhMarkerMessage, index, details: (m as LhMarkerMessage).details as T });
		}
	});
	return out;
}

/** The record index of the teach → apply seam: the first apply-decision
 *  marker with start:true that answers a clean propose_apply call. -1 when
 *  Apply has not started. */
export function applyStartIndex(messages: readonly LhMessage[]): number {
	const proposals = new Set(cleanCalls(messages, PROPOSE_APPLY_TOOL).map((c) => c.toolCallId));
	for (const { index, details } of markersOf<ApplyDecisionDetails>(messages, "apply-decision")) {
		if (details?.start === true && proposals.has(details.proposalCallId)) return index;
	}
	return -1;
}

/** Has the learner started the Apply phase? (The mentor construction seam.) */
export function applyStarted(messages: readonly LhMessage[]): boolean {
	return applyStartIndex(messages) !== -1;
}

/** The record before the Apply seam — everything when Apply never started.
 *  Graph extraction and coverage read only this (no extraction of Apply). */
export function messagesBeforeApply<T extends LhMessage>(messages: readonly T[]): readonly T[] {
	const index = applyStartIndex(messages);
	return index === -1 ? messages : messages.slice(0, index);
}

/** The propose_apply call waiting for the learner's choice: the newest
 *  clean proposal with no apply-decision answering it. Null once Apply has
 *  started (a start answers the proposal). */
export function pendingApplyProposal(messages: readonly LhMessage[]): ApplyToolCall<ProposeApplyInput> | null {
	const proposals = cleanCalls<ProposeApplyInput>(messages, PROPOSE_APPLY_TOOL);
	const latest = proposals.at(-1);
	if (!latest) return null;
	const answered = markersOf<ApplyDecisionDetails>(messages, "apply-decision").some(
		({ details }) => details?.proposalCallId === latest.toolCallId,
	);
	return answered ? null : latest;
}

/** The apply-decision answering a given proposal, if any (the transcript card). */
export function applyDecisionFor(messages: readonly LhMessage[], proposalCallId: string): ApplyDecisionDetails | null {
	const found = markersOf<ApplyDecisionDetails>(messages, "apply-decision").find(
		({ details }) => details?.proposalCallId === proposalCallId,
	);
	return found?.details ?? null;
}

/** Every clean project lock, oldest first (renegotiation re-locks). */
export function projectLocks(messages: readonly LhMessage[]): ApplyToolCall<ProjectLockInput>[] {
	return cleanCalls<ProjectLockInput>(messages, PROJECT_LOCK_TOOL);
}

/** The active project: the newest clean lock. Earlier locks are superseded. */
export function activeProjectLock(messages: readonly LhMessage[]): ApplyToolCall<ProjectLockInput> | null {
	return projectLocks(messages).at(-1) ?? null;
}

/** The lock that was active when a given call was made (the newest clean
 *  lock BEFORE that call's message) — the verdict's hidden-check source. */
export function lockActiveAt(messages: readonly LhMessage[], callId: string): ApplyToolCall<ProjectLockInput> | null {
	const at = messages.findIndex((m) => m.role === "assistant" && (m as AssistantMessage).content.some((b) => b.type === "toolCall" && b.id === callId));
	if (at < 0) return null;
	const before = new Set(messages.slice(0, at + 1).map((m) => m.id));
	const locks = projectLocks(messages).filter((lock) => before.has(lock.messageId) && lock.toolCallId !== callId);
	return locks.at(-1) ?? null;
}

/** The passing verdict, if the project passed. */
export function projectVerdict(messages: readonly LhMessage[]): ApplyToolCall<ProjectVerdictInput> | null {
	return cleanCalls<ProjectVerdictInput>(messages, PROJECT_VERDICT_TOOL).at(-1) ?? null;
}

/** The abandonment marker's details, if the learner abandoned the project. */
export function projectAbandoned(messages: readonly LhMessage[]): ProjectAbandonedDetails | null {
	return markersOf<ProjectAbandonedDetails>(messages, "project-abandoned").at(-1)?.details ?? null;
}

/** The session is complete (read-only): a passed verdict or an abandonment. */
export function sessionComplete(messages: readonly LhMessage[]): boolean {
	return projectVerdict(messages) !== null || projectAbandoned(messages) !== null;
}

// ─── markdown faces (side chat + session export share ONE rule) ──────────────

const stringsOf = (value: unknown): string[] =>
	Array.isArray(value) ? value.filter((v): v is string => typeof v === "string" && v.trim().length > 0).map((v) => v.trim()) : [];
const textOf = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

/** A lock's LEARNER-VISIBLE half: title, brief, deliverables — never the
 *  hidden checks. Null when the input carries nothing renderable. */
export function projectLockMarkdownBody(input: unknown): string[] | null {
	const args = (input ?? {}) as Record<string, unknown>;
	const title = textOf(args.title);
	const brief = textOf(args.brief);
	const deliverables = stringsOf(args.deliverables);
	if (!title && !brief && deliverables.length === 0) return null;
	const body: string[] = [];
	if (title) body.push(`**${title}**`);
	if (brief) body.push(brief);
	if (deliverables.length) body.push(`**Deliverables:**\n${deliverables.map((d) => `- ${d}`).join("\n")}`);
	return body;
}

/** A passed verdict in full: demonstrated, repaired, and the hidden checks
 *  revealed with how the defense covered each. */
export function projectVerdictMarkdownBody(input: unknown, hiddenChecks: unknown): string[] {
	const args = (input ?? {}) as Record<string, unknown>;
	const body: string[] = [];
	const demonstrated = textOf(args.demonstrated);
	const repaired = textOf(args.repaired);
	if (demonstrated) body.push(demonstrated);
	if (repaired) body.push(`**Repaired along the way:** ${repaired}`);
	const checks = stringsOf(hiddenChecks);
	const coverage = Array.isArray(args.checkCoverage) ? args.checkCoverage : [];
	if (checks.length) {
		body.push(`**What the defense checked:**\n${checks.map((check, i) => {
			const covered = textOf(coverage[i]);
			return `${i + 1}. ${check}${covered ? ` — ${covered}` : ""}`;
		}).join("\n")}`);
	}
	return body.length ? body : ["The project passed."];
}

/** The learner's Apply decision as one line. */
export function applyDecisionLine(details: unknown): string {
	const d = (details ?? {}) as Partial<ApplyDecisionDetails>;
	if (d.start === true) return "The learner started the Apply project.";
	const text = textOf(d.text);
	return text ? `The learner said not yet: ${text}` : "The learner said not yet.";
}

/** The abandonment as one line. */
export const PROJECT_ABANDONED_LINE = "The learner abandoned the project; the session ended as not completed.";
