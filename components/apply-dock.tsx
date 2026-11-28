"use client";

import { useCallback, useRef, useState } from "react";
import { SparklesIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { joinDictation, useDictationTarget } from "@/components/dictation";
import { useOptionalInteractionLayers } from "./interaction-layers";
import { isInteractionScopeEligible } from "./plugin-input-focus";

/**
 * THE APPLY PROPOSAL DOCK (Shinka, docs/shinka-vision.md §4): while the
 * teacher's propose_apply waits for the learner, this replaces the composer
 * (the proposal ended the teacher's turn; only the decision is accepted).
 *
 * - Start project → apply-decision {start:true}: the mentor takes over.
 * - Not yet → apply-decision {start:false, text?}: the optional field says
 *   what the learner wants more of; the teacher keeps teaching from it.
 *
 * The optional field claims the dictation target while mounted, like the
 * practice dock's thinking field.
 */
export function ApplyProposalDock({ note, disabled, onStart, onNotYet, onEscape }: {
	note?: string;
	/** A turn, compaction or sync is in the way. */
	disabled: boolean;
	onStart: () => void;
	onNotYet: (text: string) => void;
	onEscape?: () => void;
}) {
	const controller = useOptionalInteractionLayers();
	const [text, setText] = useState("");
	const textRef = useRef(text);
	textRef.current = text;
	useDictationTarget(
		useCallback((t: string) => {
			const v = joinDictation(textRef.current, t);
			textRef.current = v;
			setText(v);
		}, []),
		true,
	);
	const notYet = () => {
		if (disabled) return;
		onNotYet(textRef.current.trim());
	};
	return (
		<div data-testid="apply-proposal-dock" className="flex flex-col gap-2 p-2">
			<div className="flex items-start gap-2 px-1.5 pt-1">
				<SparklesIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-primary" />
				<div className="min-w-0">
					<p className="text-sm font-medium">Apply what you've learned?</p>
					<p className="text-sm text-muted-foreground">
						{note?.trim() || "A mentor will help you design a real project outside the app, then hear you defend it."}
					</p>
				</div>
			</div>
			<textarea
				data-testid="apply-not-yet-input"
				value={text}
				onChange={(e) => { textRef.current = e.target.value; setText(e.target.value); }}
				onKeyDown={(e) => {
					if (!isInteractionScopeEligible(e.currentTarget, controller)) return;
					if (e.key === "Escape" && onEscape) {
						controller?.claimEscape(e);
						e.preventDefault();
						e.stopPropagation();
						onEscape();
						return;
					}
					// Enter with text answers "Not yet" (the field only exists for it).
					if (e.key === "Enter" && (!e.shiftKey || e.metaKey || e.ctrlKey) && textRef.current.trim()) {
						e.preventDefault();
						notYet();
					}
				}}
				placeholder="Not ready? Optionally say what you'd like more of first."
				rows={1}
				className="field-sizing-content lh-input max-h-40 min-h-10 w-full resize-none rounded-[10px] border border-border/60 bg-transparent px-2.5 py-2 outline-none placeholder:text-muted-foreground"
			/>
			<div className="flex items-center justify-end gap-2">
				<Button type="button" variant="ghost" data-testid="apply-not-yet" disabled={disabled} onClick={notYet} className="h-9 rounded-[6px] px-3.5 text-sm">
					Not yet
				</Button>
				<Button type="button" data-testid="apply-start" disabled={disabled} onClick={() => { if (!disabled) onStart(); }} className="h-9 rounded-[6px] px-3.5 text-sm font-medium">
					Start project
				</Button>
			</div>
		</div>
	);
}

/** The read-only footer of a completed Apply session (replaces the composer). */
export function SessionCompleteLine({ passed }: { passed: boolean }) {
	return (
		<div data-testid="session-complete" className="px-4 py-3 text-center font-ui text-xs uppercase tracking-wide text-muted-foreground">
			{passed ? "Session complete — project passed" : "Session complete — project not completed"}
		</div>
	);
}

/** The per-session Apply toggle at creation (Shinka): a small chip after the
 *  Teach/Practice switch, teach mode only. Its default is the global
 *  Settings → Agent → "Apply by default". */
export function ApplyToggleChip({ on, onChange }: { on: boolean; onChange: (next: boolean) => void }) {
	return (
		<button
			type="button"
			role="switch"
			aria-checked={on}
			data-testid="apply-toggle"
			title="Finish with a real-world project and an oral defense"
			onClick={() => onChange(!on)}
			className={
				"ml-1.5 flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] uppercase tracking-wider transition-colors " +
				(on ? "border-border/60 bg-accent text-foreground" : "border-border/60 bg-background text-muted-foreground hover:text-foreground")
			}
		>
			<span aria-hidden>{on ? "✓" : "○"}</span>
			Apply
		</button>
	);
}
