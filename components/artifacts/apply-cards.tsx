"use client";

import { createContext, useContext, useState } from "react";
import { CheckCircle2Icon, FlagIcon, HammerIcon, SparklesIcon } from "lucide-react";
import { ToolContentResponse } from "@/components/ai-elements/message";
import { HostDialog } from "@/components/host-dialog";
import { Button } from "@/components/ui/button";
import {
	parseProjectLockInput,
	parseProjectVerdictInput,
	parseProposeApplyInput,
	type ApplyDecisionDetails,
} from "@/src/core";

/**
 * THE APPLY CARDS (Shinka, docs/shinka-vision.md §4): the transcript faces
 * of the Apply phase. Each renders PURE from its part — projectView folds
 * the record onto it (the learner's decision on a proposal, a lock's
 * standing, a passed verdict's hidden checks).
 *
 * Inputs are PARSED with the tools' own schemas, never cast (the seam rule,
 * src/core/tool-parts.ts): an errored call's input can be any shape.
 * Hidden checks are never rendered from a lock — only from a passed
 * verdict's reveal join.
 */

/** Page-provided actions the cards can take (the brief card's Abandon). */
export interface ApplyActions {
	abandonProject?: (lockCallId: string) => void;
	/** True while the page cannot act (a turn or compaction runs, syncing). */
	busy?: boolean;
}

export const ApplyActionsContext = createContext<ApplyActions>({});

type CardPart = { input?: unknown; output?: unknown; state?: unknown; toolCallId?: string; applyDecision?: unknown; lockState?: unknown; reveal?: unknown };

function Shell({ testid, icon, title, aside, children }: { testid: string; icon: React.ReactNode; title: string; aside?: React.ReactNode; children?: React.ReactNode }) {
	return (
		<div data-testid={testid} className="my-3 rounded-xl border bg-card/60 p-3">
			<div className="mb-2 flex items-center gap-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
				{icon}
				<span className="min-w-0 truncate">{title}</span>
				{aside && <span className="ml-auto shrink-0 font-normal normal-case tracking-normal text-muted-foreground/70">{aside}</span>}
			</div>
			{children}
		</div>
	);
}

/** propose_apply: the teacher's proposal and the learner's answer to it. */
export function ProposeApplyCard({ part }: { part: CardPart }) {
	const state = typeof part.state === "string" ? part.state : "";
	if (state === "output-error") {
		return <Shell testid="apply-proposal-card" icon={<SparklesIcon className="size-3.5 text-primary" />} title="Apply proposal">
			<p className="text-sm text-muted-foreground">The proposal was refused — the teacher continued.</p>
		</Shell>;
	}
	const input = parseProposeApplyInput(part.input);
	const decision = (part.applyDecision ?? null) as ApplyDecisionDetails | null;
	const aside = !decision ? "Waiting for your choice" : decision.start ? "Started" : "Not yet";
	return (
		<Shell testid="apply-proposal-card" icon={<SparklesIcon className="size-3.5 text-primary" />} title="Apply proposal" aside={aside}>
			<p className="text-sm text-muted-foreground">
				{input?.note?.trim() || "Ready to apply what you've learned in a real project outside the app?"}
			</p>
			{decision && !decision.start && decision.text && (
				<p data-testid="apply-not-yet-text" className="mt-2 border-l-2 border-border pl-2 text-sm text-muted-foreground">{decision.text}</p>
			)}
		</Shell>
	);
}

/** project_lock: the brief and deliverables — never the hidden checks. */
export function ProjectBriefCard({ part }: { part: CardPart }) {
	const { abandonProject, busy } = useContext(ApplyActionsContext);
	const [confirming, setConfirming] = useState(false);
	const state = typeof part.state === "string" ? part.state : "";
	const input = parseProjectLockInput(part.input);
	if (state === "output-error" || !input) {
		return <Shell testid="project-brief-card" icon={<HammerIcon className="size-3.5 text-primary" />} title="Project">
			<p className="text-sm text-muted-foreground">{state === "output-error" ? "The lock was refused — the mentor retried." : "Locking the project…"}</p>
		</Shell>;
	}
	const lockState = part.lockState === "active" || part.lockState === "superseded" || part.lockState === "closed" ? part.lockState : "closed";
	const aside = lockState === "superseded" ? "Superseded" : lockState === "active" ? "Active" : undefined;
	return (
		<div data-testid="project-brief-card" data-lock-state={lockState} className={lockState === "superseded" ? "opacity-60" : undefined}>
			<Shell testid="project-brief" icon={<HammerIcon className="size-3.5 text-primary" />} title="Project" aside={aside}>
				<ToolContentResponse className="text-sm font-medium">{input.title}</ToolContentResponse>
				<ToolContentResponse className="mt-1 text-sm text-muted-foreground">{input.brief}</ToolContentResponse>
				<p className="mt-3 text-xs uppercase tracking-wide text-muted-foreground/80">Deliverables</p>
				<ul className="mt-1 list-disc space-y-0.5 pl-5 text-sm">
					{input.deliverables.map((d, i) => <li key={i}><ToolContentResponse className="text-sm">{d}</ToolContentResponse></li>)}
				</ul>
				{lockState === "active" && abandonProject && part.toolCallId && (
					<div className="mt-3 flex justify-end">
						<Button type="button" size="xs" variant="ghost" data-testid="abandon-project" disabled={busy}
							className="text-muted-foreground hover:text-destructive" onClick={() => setConfirming(true)}>
							Abandon project
						</Button>
					</div>
				)}
			</Shell>
			{confirming && part.toolCallId && (
				<HostDialog open onClose={() => { setConfirming(false); return "closed"; }}
					backdropProps={{ className: "fixed inset-0 z-50 flex items-center justify-center bg-background/80" }}
					frame={<div role="dialog" aria-modal="true" aria-label="Abandon project" data-testid="abandon-project-dialog"
						onClick={(e) => e.stopPropagation()} className="w-[28rem] max-w-[calc(100vw-2rem)] rounded-xl border bg-card p-5 shadow-xl" />}>
					<h2 className="text-sm font-semibold text-destructive">Abandon project?</h2>
					<p className="mt-2 text-sm text-muted-foreground">
						The session ends as not completed and becomes read-only. You can start a new session on the same goal later. This cannot be undone.
					</p>
					<div className="mt-4 flex justify-end gap-2">
						<Button type="button" variant="ghost" onClick={() => setConfirming(false)}>Cancel</Button>
						<Button type="button" variant="destructive" data-testid="abandon-project-confirm" disabled={busy}
							onClick={() => { setConfirming(false); abandonProject?.(part.toolCallId!); }}>
							Abandon
						</Button>
					</div>
				</HostDialog>
			)}
		</div>
	);
}

/** project_verdict: the pass — what was shown, what was repaired, and the
 *  hidden checks revealed with how the defense covered each. */
export function ProjectVerdictCard({ part }: { part: CardPart }) {
	const state = typeof part.state === "string" ? part.state : "";
	const input = parseProjectVerdictInput(part.input);
	if (state !== "output-available" || !input) {
		return state === "output-error"
			? <Shell testid="project-verdict-card" icon={<CheckCircle2Icon className="size-3.5 text-success" />} title="Verdict">
				<p className="text-sm text-muted-foreground">The verdict was refused — the mentor continued the defense.</p>
			</Shell>
			: null;
	}
	const checks = Array.isArray(part.reveal) ? (part.reveal as unknown[]).map(String) : [];
	return (
		<Shell testid="project-verdict-card" icon={<CheckCircle2Icon className="size-3.5 text-success" />} title="Project passed">
			<ToolContentResponse className="text-sm">{input.demonstrated}</ToolContentResponse>
			{input.repaired.trim() && <>
				<p className="mt-3 text-xs uppercase tracking-wide text-muted-foreground/80">Repaired along the way</p>
				<ToolContentResponse className="mt-1 text-sm text-muted-foreground">{input.repaired}</ToolContentResponse>
			</>}
			{checks.length > 0 && <>
				<p className="mt-3 text-xs uppercase tracking-wide text-muted-foreground/80">What the defense checked</p>
				<ol data-testid="verdict-hidden-checks" className="mt-1 list-decimal space-y-1.5 pl-5 text-sm">
					{checks.map((check, i) => (
						<li key={i}>
							<ToolContentResponse className="text-sm font-medium">{check}</ToolContentResponse>
							{input.checkCoverage[i] && <ToolContentResponse className="text-sm text-muted-foreground">{input.checkCoverage[i]!}</ToolContentResponse>}
						</li>
					))}
				</ol>
			</>}
		</Shell>
	);
}

/** The abandonment marker's card (rendered by chat.tsx from the data part). */
export function ProjectAbandonedCard() {
	return (
		<Shell testid="project-abandoned-card" icon={<FlagIcon className="size-3.5 text-muted-foreground" />} title="Project not completed">
			<p className="text-sm text-muted-foreground">The project was abandoned. This session is now read-only.</p>
		</Shell>
	);
}
