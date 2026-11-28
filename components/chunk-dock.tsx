"use client";

import { useCallback, useRef, useState } from "react";
import { DiamondIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { joinDictation, useDictationTarget } from "@/components/dictation";
import { useOptionalInteractionLayers } from "./interaction-layers";
import { isInteractionScopeEligible } from "./plugin-input-focus";

/**
 * THE CHUNK DOCK (Shinka, docs/shinka-vision.md §6): while the teacher's
 * request_chunk waits, this replaces the composer — it takes only the
 * learner's one sentence (no skip: "I don't know" is an attempt too). The
 * sentence is saved verbatim once the teacher finds it holds.
 *
 * The field claims the dictation target while mounted, like the Apply
 * dock's Not-yet field.
 */
export function ChunkDock({ nodeTitle, covers = [], disabled, onSubmit, onEscape }: {
	nodeTitle: string;
	/** The titles of the nodes this chunk packs (the milestone's group). */
	covers?: readonly string[];
	/** A turn, compaction or sync is in the way. */
	disabled: boolean;
	onSubmit: (sentence: string) => void;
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
	const submit = () => {
		const sentence = textRef.current.trim();
		if (disabled || !sentence) return;
		onSubmit(sentence);
	};
	return (
		<div data-testid="chunk-dock" className="flex flex-col gap-2 p-2">
			<div className="flex items-start gap-2 px-1.5 pt-1">
				<DiamondIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-primary" />
				<div className="min-w-0">
					<p className="text-sm font-medium">Compress: {nodeTitle}</p>
					{covers.length > 1 && <p data-testid="chunk-dock-covers" className="text-xs text-muted-foreground">Packs: {covers.join(", ")}</p>}
					<p className="text-sm text-muted-foreground">Say what you now understand, in one sentence, in your own words.</p>
				</div>
			</div>
			<textarea
				data-testid="chunk-dock-input"
				autoFocus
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
					if (e.key === "Enter" && (!e.shiftKey || e.metaKey || e.ctrlKey)) {
						e.preventDefault();
						submit();
					}
				}}
				rows={2}
				className="field-sizing-content lh-input max-h-40 min-h-12 w-full resize-none rounded-[10px] border border-border/60 bg-transparent px-2.5 py-2 outline-none placeholder:text-muted-foreground"
			/>
			<div className="flex items-center justify-end">
				<Button type="button" data-testid="chunk-save" disabled={disabled || !text.trim()} onClick={submit} className="h-9 rounded-[6px] px-3.5 text-sm font-medium">
					Save chunk
				</Button>
			</div>
		</div>
	);
}
