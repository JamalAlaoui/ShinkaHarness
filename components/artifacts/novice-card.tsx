"use client";

import { UserRoundIcon } from "lucide-react";
import { ToolContentResponse } from "@/components/ai-elements/message";
import { isNoviceResultDetails } from "@/src/core";

/**
 * THE NOVICE CARD (Shinka explain mode, docs/shinka-vision.md §7): the
 * novice's reply to the learner's explanation, or its closing summary.
 * Renders PURE from the novice result's details; the forwarded text is
 * already on screen as the learner's own thinking card. A failed relay
 * renders nothing (the expert reports it in a line).
 */
export function NoviceCard({ part }: { part: { state?: unknown; output?: unknown } }) {
	const state = typeof part.state === "string" ? part.state : "";
	if (state === "input-available" || state === "input-streaming") {
		return (
			<div data-testid="novice-card-pending" className="my-1 flex items-center gap-2 px-1 text-sm text-muted-foreground">
				<UserRoundIcon aria-hidden className="size-3.5" /> The novice is reading your explanation…
			</div>
		);
	}
	if (state !== "output-available" || !isNoviceResultDetails(part.output)) return null;
	const { reply, understood } = part.output;
	return (
		<div data-testid="novice-card" className="lh-card-enter my-1 rounded-xl border bg-card p-4">
			<div className="mb-1 flex items-center gap-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
				<UserRoundIcon aria-hidden className="size-3.5 text-primary" />
				{understood ? "Novice's summary" : "Novice"}
			</div>
			<div className="lh-prose text-[15px]">
				<ToolContentResponse>{reply}</ToolContentResponse>
			</div>
		</div>
	);
}
