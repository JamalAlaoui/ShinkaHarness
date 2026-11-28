/**
 * Apply-phase contracts (Shinka vision §4, docs/shinka-vision.md): the
 * fourth teaching-session phase — a real project outside the app, locked by
 * the mentor, reported on, defended and passed or abandoned.
 *
 * Seams (all derived from the transcript, never from a stored flag):
 * - The teacher's `propose_apply` call ends its turn; the learner's choice
 *   arrives as an `apply-decision` marker (an input event, not a tool
 *   result). A marker with start:true is the teach → apply seam: from it on,
 *   every request builds the MENTOR.
 * - The mentor's `project_lock` locks (or re-locks) the project. The newest
 *   clean lock is the active one; earlier locks are superseded.
 * - A clean `project_verdict` result or a `project-abandoned` marker
 *   completes the session (read-only from then on).
 *
 * Hidden checks ride the lock call's ARGUMENTS (the practice modelSolution
 * precedent): the learner-facing card never renders them; the view joins
 * them onto the verdict part only for a passed project.
 */

import { Type, type Static } from "typebox";

export const PROPOSE_APPLY_TOOL = "propose_apply";
export const PROJECT_LOCK_TOOL = "project_lock";
export const PROJECT_VERDICT_TOOL = "project_verdict";

// ─── tool input schemas (single source: tool boundary + UI parse seam) ───────

export const proposeApplyInputSchema = Type.Object({
	note: Type.Optional(
		Type.String({
			description: "Optional: one short sentence shown on the proposal card, e.g. why now is a good time to apply the goal.",
		}),
	),
});
export type ProposeApplyInput = Static<typeof proposeApplyInputSchema>;

export const projectLockInputSchema = Type.Object({
	title: Type.String({ description: "A short name for the project." }),
	brief: Type.String({ description: "What the project is, in plain words — shown to the learner." }),
	deliverables: Type.Array(Type.String(), {
		minItems: 1,
		description: "What the learner must build or hand in — concrete and checkable. Shown to the learner.",
	}),
	hiddenChecks: Type.Array(Type.String(), {
		minItems: 1,
		description: "The understanding the defense must reach. NEVER shown to the learner before a pass.",
	}),
});
export type ProjectLockInput = Static<typeof projectLockInputSchema>;

export const projectVerdictInputSchema = Type.Object({
	demonstrated: Type.String({ description: "What the learner demonstrated in the project and the defense." }),
	repaired: Type.String({ description: "What was repaired during the defense (empty string if nothing)." }),
	checkCoverage: Type.Array(Type.String(), {
		minItems: 1,
		description: "One entry per hidden check of the active lock, in the same order: how the defense covered it.",
	}),
});
export type ProjectVerdictInput = Static<typeof projectVerdictInputSchema>;

// ─── marker details (UI payloads; never model-visible) ───────────────────────

/** The learner's answer to a propose_apply card. */
export interface ApplyDecisionDetails {
	/** The propose_apply call this decision answers. */
	proposalCallId: string;
	start: boolean;
	/** Optional free text on "Not yet": what the learner wants more of. */
	text?: string;
}

/** The learner abandoned the active project (button on the brief card). */
export interface ProjectAbandonedDetails {
	/** The project_lock call that was active when abandoned. */
	lockCallId: string;
}

// ─── model-facing texts (single-sourced, the marker law) ─────────────────────

/** propose_apply's ack: the call ends the teacher's turn. */
export const APPLY_PROPOSED_ACK_TEXT =
	"Proposal shown — the learner chooses Start project or Not yet. End your turn now; say nothing more.";

/** The apply-decision marker's model face on Start: the mentor's first turn runs on it. */
export const APPLY_START_TEXT =
	"[START APPLY] I'm ready for the Apply project. Begin the Apply phase per your instructions.";

/** The apply-decision marker's model face on Not yet (the learner's optional text is appended). */
export const APPLY_NOT_YET_TEXT = "[NOT YET] I'm not ready for the Apply project yet.";

/** The prefix introducing the learner's optional "Not yet" text. */
export const APPLY_NOT_YET_TEXT_PREFIX = "What I'd like more of:";

/** project_lock's ack. */
export const PROJECT_LOCK_ACK_TEXT =
	"Project locked — the learner now sees the brief and deliverables (never the hidden checks). Tell them briefly to go do it and to come back with their report, then end your turn.";

/** project_verdict's ack. */
export const PROJECT_VERDICT_ACK_TEXT =
	"Verdict recorded — the session is now complete and read-only. Say one short closing line and end your turn.";

/** The apply-decision marker's model-facing content. */
export function applyDecisionText(start: boolean, text?: string): string {
	if (start) return APPLY_START_TEXT;
	const extra = text?.trim();
	return extra ? `${APPLY_NOT_YET_TEXT} ${APPLY_NOT_YET_TEXT_PREFIX} ${extra}` : APPLY_NOT_YET_TEXT;
}
