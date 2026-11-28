"use client";

import { useRef, useState } from "react";
import { ChevronRightIcon, DiamondIcon } from "lucide-react";
import type { ResolvedChunk } from "@/src/core";
import { INTERACTION_LAYER_Z_BASE } from "@/components/host-dialog";
import { usePopoverDismiss } from "@/components/popover-dismiss";

/**
 * THE CHUNK FACES (Shinka, docs/shinka-vision.md §6).
 *
 * - ChunkDetail: the learner's sentence, shown at once, foldable to the
 *   propositions and reasoning chains it packs (derived down-links).
 * - BuildsOnChip: the in-lesson handle, "builds on: X". Opening it is an
 *   INSTANT LOOKUP — no retrieval gate (a handle is opened in a moment of
 *   doubt).
 */

export function ChunkDetail({ chunk }: { chunk: ResolvedChunk }) {
	const [open, setOpen] = useState(false);
	const links = chunk.propositions.length + chunk.chains.length;
	return (
		<div data-testid="chunk-detail" className="text-sm">
			<p className="text-foreground">{chunk.sentence}</p>
			{links > 0 ? (
				<>
					<button
						type="button"
						data-testid="chunk-detail-fold"
						aria-expanded={open}
						onClick={() => setOpen((o) => !o)}
						className="mt-2 flex items-center gap-1 font-ui text-[11px] uppercase tracking-wide text-muted-foreground hover:text-foreground"
					>
						<ChevronRightIcon className={"size-3 transition-transform " + (open ? "rotate-90" : "")} />
						{chunk.propositions.length} proposition{chunk.propositions.length === 1 ? "" : "s"}
						{chunk.chains.length > 0 && `, ${chunk.chains.length} chain${chunk.chains.length === 1 ? "" : "s"}`}
					</button>
					{open && (
						<div className="mt-1.5 space-y-2 border-l border-border pl-2.5">
							<ul className="space-y-1">
								{chunk.propositions.map((p) => (
									<li key={p.id}>
										<span className="font-medium">{p.name}</span>
										<span className="text-muted-foreground"> — {p.statement}</span>
									</li>
								))}
							</ul>
							{chunk.chains.length > 0 && (
								<ul className="space-y-0.5 text-muted-foreground">
									{chunk.chains.map((c) => (
										<li key={c.id}>{c.premises.join(", ")} → {c.conclusion}</li>
									))}
								</ul>
							)}
						</div>
					)}
				</>
			) : (
				<p className="mt-1.5 text-xs text-muted-foreground">Its propositions appear once the session's teaching is mapped.</p>
			)}
		</div>
	);
}

/** A "builds on" handle. `chunk` undefined = deleted (or not loaded yet). */
export function BuildsOnChip({ chunk, loaded = true }: { chunk: ResolvedChunk | undefined; loaded?: boolean }) {
	const [open, setOpen] = useState(false);
	const rootRef = useRef<HTMLSpanElement>(null);
	const panelRef = useRef<HTMLDivElement>(null);
	const layer = usePopoverDismiss(rootRef, open && !!chunk, () => setOpen(false), { layerRootRef: panelRef });
	if (!chunk) {
		return (
			<span data-testid="builds-on-chip" data-deleted className="inline-flex items-center gap-1 rounded-md border border-dashed border-border/60 px-1.5 py-0.5 text-[11px] text-muted-foreground/70">
				builds on: {loaded ? "deleted chunk" : "…"}
			</span>
		);
	}
	return (
		<span ref={rootRef} className="relative inline-flex">
			<button
				type="button"
				data-testid="builds-on-chip"
				aria-expanded={open}
				onClick={() => setOpen((o) => !o)}
				className="inline-flex max-w-[16rem] items-center gap-1 rounded-md border border-border/60 bg-background px-1.5 py-0.5 text-[11px] text-muted-foreground transition-colors hover:text-foreground"
			>
				<DiamondIcon aria-hidden className="size-2.5 shrink-0" />
				<span className="truncate">builds on: {chunk.label}</span>
			</button>
			{open && (
				<div
					ref={panelRef}
					data-testid="chunk-peek"
					style={{ zIndex: INTERACTION_LAYER_Z_BASE + layer.order }}
					className="absolute bottom-full left-0 mb-1.5 w-80 max-w-[calc(100vw-2rem)] rounded-xl border bg-card p-3 shadow-xl"
				>
					<p className="mb-1.5 font-ui text-[11px] uppercase tracking-wide text-muted-foreground">{chunk.label}</p>
					<ChunkDetail chunk={chunk} />
				</div>
			)}
		</span>
	);
}

/** The handles for one plan node's buildsOn. */
export function BuildsOnChips({ ids, byId, loaded }: { ids: readonly string[]; byId: ReadonlyMap<string, ResolvedChunk>; loaded: boolean }) {
	if (ids.length === 0) return null;
	return (
		<div data-testid="builds-on-chips" className="flex flex-wrap items-center gap-1">
			{ids.map((id) => <BuildsOnChip key={id} chunk={byId.get(id)} loaded={loaded} />)}
		</div>
	);
}
