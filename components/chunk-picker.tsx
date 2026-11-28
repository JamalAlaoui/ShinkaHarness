"use client";

import { createContext, useContext } from "react";
import { DiamondIcon, XIcon } from "lucide-react";
import { TopBar } from "@/components/top-bar";
import { chunkRoots, type ResolvedChunk } from "@/src/core";
import { Button } from "@/components/ui/button";
import { useChunkLibrary } from "@/components/chunk-library";

/**
 * THE PRACTICE PICKER'S CHUNKS TAB (Shinka, docs/shinka-vision.md §6): the
 * learner's chunk tree with checkboxes, beside the Map tab. A picked chunk
 * rides the session's creation as a unit (its sentence plus the
 * propositions it packs). The selection is caller-owned through this
 * context, so the pick flows (home, /chat/new) need no prop threading
 * through the graph view.
 */
export interface ChunkPick {
	selected: ReadonlySet<string>;
	onChange: (next: ReadonlySet<string>) => void;
}

export const ChunkPickContext = createContext<ChunkPick | null>(null);

export function useChunkPick(): ChunkPick | null {
	return useContext(ChunkPickContext);
}

export function ChunkPickerBody({ pick, onDone, chunks: given, sidebarToggle = true }: { pick: ChunkPick; onDone: () => void; chunks?: ResolvedChunk[]; sidebarToggle?: boolean }) {
	const library = useChunkLibrary(given === undefined);
	const chunks = given ?? library.chunks;
	const toggle = (id: string) => {
		const next = new Set(pick.selected);
		if (next.has(id)) next.delete(id);
		else next.add(id);
		pick.onChange(next);
	};
	return (
		<div data-testid="chunk-picker" className="flex h-full min-h-0 flex-1 flex-col">
			<TopBar sidebarToggle={sidebarToggle}>
				<span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
					{chunks?.length ?? 0} {chunks?.length === 1 ? "chunk" : "chunks"}
				</span>
				<button
					type="button"
					data-testid="chunk-picker-close"
					onClick={onDone}
					aria-label="Close chunks"
					className="lh-no-drag flex size-8 shrink-0 items-center justify-center rounded-lg border border-border/70 bg-card/80 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
				>
					<XIcon className="size-4" />
				</button>
			</TopBar>
			<div className="min-h-0 flex-1 overflow-y-auto px-5 py-3">
				{chunks === undefined ? (
					<p role="status" className="text-xs text-muted-foreground">Loading your chunks…</p>
				) : chunks.length === 0 ? (
					<p className="text-sm text-muted-foreground">No chunks yet — they form as you finish the nodes of a teaching session.</p>
				) : (
					<ChunkChecklist chunks={chunks} selected={pick.selected} onToggle={toggle} />
				)}
			</div>
			<div className="flex items-center justify-end gap-2 border-t border-border/60 px-5 py-2">
				<span className="mr-auto text-xs text-muted-foreground">{pick.selected.size} selected</span>
				{pick.selected.size > 0 && <Button type="button" size="sm" variant="ghost" onClick={() => pick.onChange(new Set())}>Clear</Button>}
				<Button type="button" size="sm" data-testid="chunk-picker-done" onClick={onDone}>Done</Button>
			</div>
		</div>
	);
}

function ChunkChecklist({ chunks, selected, onToggle }: { chunks: ResolvedChunk[]; selected: ReadonlySet<string>; onToggle: (id: string) => void }) {
	const byId = new Map(chunks.map((c) => [c.id, c]));
	const row = (c: ResolvedChunk, trail: readonly string[]): React.ReactNode => (
		<li key={`${trail.join("/")}/${c.id}`}>
			<label className="flex cursor-pointer items-start gap-2 rounded-md px-1.5 py-1 hover:bg-accent/50">
				<input type="checkbox" data-testid="chunk-pick" data-chunk-id={c.id} checked={selected.has(c.id)} onChange={() => onToggle(c.id)} className="mt-1" />
				<span className="min-w-0">
					<span className="flex items-center gap-1 font-ui text-[11px] uppercase tracking-wide text-muted-foreground">
						<DiamondIcon aria-hidden className="size-2.5" /> {c.label}
						<span className="normal-case tracking-normal text-muted-foreground/70">· {c.propositions.length} proposition{c.propositions.length === 1 ? "" : "s"}</span>
					</span>
					<span className="block text-sm">{c.sentence}</span>
				</span>
			</label>
			{c.contains.length > 0 && (
				<ul className="ml-5 border-l border-border pl-2">
					{c.contains.filter((id) => !trail.includes(id)).map((id) => byId.get(id)).filter((x): x is ResolvedChunk => !!x).map((x) => row(x, [...trail, c.id]))}
				</ul>
			)}
		</li>
	);
	return <ul className="flex flex-col gap-1">{chunkRoots(chunks).slice().reverse().map((c) => row(c, []))}</ul>;
}
