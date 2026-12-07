/**
 * THE EXPLAIN MODE'S NOVICE (Shinka, docs/shinka-vision.md §7): the pure
 * record side. An explain problem is a native `problem` pose with
 * mode "explain" and a noviceProfile. While it is active, the practice
 * agent relays the learner's latest thinking submission to an isolated
 * novice model through the `novice` tool; each clean result carries the
 * forwarded text and the novice's reply in its details. The novice's
 * memory is exactly those results for the active problem, so it never
 * sees the material, the committed solution, or the expert's hints.
 */

import type { ToolResultMessage } from "@earendil-works/pi-ai";
import type { LhMarkerMessage, LhMessage } from "./native-messages.ts";

export const NOVICE_TOOL = "novice";

/** The novice's reply opens with this marker when it understands. */
export const NOVICE_SUMMARY_MARKER = "SUMMARY:";

/** One clean `novice` result's details (the record's whole novice state). */
export interface NoviceResultDetails {
	/** The explain problem's pose call id. */
	problemCallId: string;
	/** The forwarded practice-thinking marker's message id. */
	submissionId: string;
	/** The learner's text exactly as forwarded. */
	forwarded: string;
	/** The novice's reply, marker stripped. */
	reply: string;
	/** True when the reply is the novice's closing summary. */
	understood: boolean;
}

export interface NoviceExchange {
	learner: string;
	novice: string;
}

export interface NoviceSubmission {
	id: string;
	text: string;
	hasImages: boolean;
}

/** Split the marker off a raw novice reply. */
export function parseNoviceReply(raw: string): { reply: string; understood: boolean } {
	const text = raw.trim();
	const marker = /^\**\s*SUMMARY\s*:\s*\**\s*/i;
	if (marker.test(text)) return { reply: text.replace(marker, "").trim(), understood: true };
	return { reply: text, understood: false };
}

export function isNoviceResultDetails(value: unknown): value is NoviceResultDetails {
	const d = value as Partial<NoviceResultDetails> | null;
	return (
		!!d && typeof d === "object" &&
		typeof d.problemCallId === "string" && typeof d.submissionId === "string" &&
		typeof d.forwarded === "string" && typeof d.reply === "string" && typeof d.understood === "boolean"
	);
}

/** The novice's conversation so far on one explain problem: every CLEAN
 *  novice result for that problem, in record order. */
export function noviceExchangesOf(messages: readonly LhMessage[], problemCallId: string): { exchanges: NoviceExchange[]; forwardedIds: Set<string> } {
	const exchanges: NoviceExchange[] = [];
	const forwardedIds = new Set<string>();
	for (const m of messages) {
		if ((m as { role?: string }).role !== "toolResult") continue;
		const result = m as ToolResultMessage;
		if (result.toolName !== NOVICE_TOOL || result.isError || !isNoviceResultDetails(result.details)) continue;
		if (result.details.problemCallId !== problemCallId) continue;
		exchanges.push({ learner: result.details.forwarded, novice: result.details.reply });
		forwardedIds.add(result.details.submissionId);
	}
	return { exchanges, forwardedIds };
}

/** The learner's newest thinking submission on one problem, or null. */
export function latestSubmissionOf(messages: readonly LhMessage[], problemCallId: string): NoviceSubmission | null {
	for (let i = messages.length - 1; i >= 0; i--) {
		const m = messages[i]!;
		if ((m as { role?: string }).role !== "custom") continue;
		const marker = m as LhMarkerMessage;
		if (marker.customType !== "practice-thinking") continue;
		const details = marker.details as { problemCallId?: unknown; text?: unknown; images?: unknown } | undefined;
		if (details?.problemCallId !== problemCallId) continue;
		return {
			id: marker.id,
			text: typeof details.text === "string" ? details.text : "",
			hasImages: Array.isArray(details.images) && details.images.length > 0,
		};
	}
	return null;
}
