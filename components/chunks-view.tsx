"use client";

import Link from "next/link";
import { useState } from "react";
import { ChevronRightIcon, DiamondIcon, PencilIcon, Trash2Icon } from "lucide-react";
import { chunkRoots, type ResolvedChunk } from "@/src/core";
import { TopBar } from "@/components/top-bar";
import { HostDialog } from "@/components/host-dialog";
import { Button } from "@/components/ui/button";
import { ChunkDetail } from "@/components/chunk-peek";
import { useChunkLibrary } from "@/components/chunk-library";

/**
 * THE CHUNKS VIEW (Shinka, docs/shinka-vision.md §6): the learner's chunk
 * library as a tree — the learner's sentences, foldable to the chunks each
 * contains and to the propositions and chains it packs, linked to the
 * source session. Sentences are freely editable (no agent check); a chunk
 * can be deleted after confirmation. The graph view is unchanged.
 */
export function ChunksScreen() {
	const library = useChunkLibrary();
	return (
		<div className="flex h-dvh min-w-0 flex-col">
			<TopBar>
				<h1 className="min-w-0 truncate font-title text-3xl tracking-tight">Chunks</h1>
			</TopBar>
			<div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto">
				<ChunksView chunks={library.chunks} failure={library.failure} onEdit={library.edit} onDelete={library.remove} />
			</div>
		</div>
	);
}

export function ChunksView({ chunks, failure, onEdit, onDelete }: {
	chunks: ResolvedChunk[] | undefined;
	failure?: string;
	onEdit: (id: string, sentence: string) => Promise<boolean>;
	onDelete: (id: string) => Promise<boolean>;
}) {
	const [deleting, setDeleting] = useState<ResolvedChunk | null>(null);
	if (chunks === undefined) return <p role="status" className="px-5 py-4 text-xs text-muted-foreground">Loading your chunks…</p>;
	const byId = new Map(chunks.map((c) => [c.id, c]));
	const roots = chunkRoots(chunks).slice().reverse(); // newest first
	return (
		<div data-testid="chunks-view" className="mx-auto w-full max-w-3xl px-5 py-4">
			<p className="mb-4 text-sm text-muted-foreground">
				Each chunk is a plan node you compressed into one sentence, in your own words. Later lessons build on them.
			</p>
			{failure && <p role="alert" className="mb-3 text-xs text-destructive">{failure}</p>}
			{chunks.length === 0 ? (
				<p data-testid="chunks-empty" className="text-sm text-muted-foreground">
					No chunks yet — they form as you finish the nodes of a teaching session.
				</p>
			) : (
				<ul className="flex flex-col gap-2">
					{roots.map((c) => (
						<li key={c.id}><ChunkNode chunk={c} byId={byId} trail={[]} onEdit={onEdit} onAskDelete={setDeleting} /></li>
					))}
				</ul>
			)}
			{deleting && (
				<HostDialog open onClose={() => { setDeleting(null); return "closed"; }}
					backdropProps={{ className: "fixed inset-0 z-50 flex items-center justify-center bg-background/80" }}
					frame={<div role="dialog" aria-modal="true" aria-label="Delete chunk" data-testid="delete-chunk-dialog"
						onClick={(e) => e.stopPropagation()} className="w-[28rem] max-w-[calc(100vw-2rem)] rounded-xl border bg-card p-5 shadow-xl" />}>
					<h2 className="text-sm font-semibold text-destructive">Delete this chunk?</h2>
					<p className="mt-2 text-sm text-muted-foreground">
						It is removed from your library and from any chunk that contains it.
					</p>
					<div className="mt-4 flex justify-end gap-2">
						<Button type="button" variant="ghost" onClick={() => setDeleting(null)}>Cancel</Button>
						<Button type="button" variant="destructive" data-testid="delete-chunk-confirm"
							onClick={() => { const id = deleting.id; setDeleting(null); void onDelete(id); }}>
							Delete
						</Button>
					</div>
				</HostDialog>
			)}
		</div>
	);
}

function ChunkNode({ chunk, byId, trail, onEdit, onAskDelete }: {
	chunk: ResolvedChunk;
	byId: ReadonlyMap<string, ResolvedChunk>;
	/** Ancestors on this path (a cycle guard: a chunk never renders inside itself). */
	trail: readonly string[];
	onEdit: (id: string, sentence: string) => Promise<boolean>;
	onAskDelete: (chunk: ResolvedChunk) => void;
}) {
	const [open, setOpen] = useState(false);
	const [editing, setEditing] = useState(false);
	const [draft, setDraft] = useState(chunk.sentence);
	const [saving, setSaving] = useState(false);
	const children = chunk.contains.filter((id) => !trail.includes(id)).map((id) => byId.get(id)).filter((c): c is ResolvedChunk => !!c);
	const save = async () => {
		const sentence = draft.trim();
		if (!sentence || saving) return;
		setSaving(true);
		const ok = await onEdit(chunk.id, sentence);
		setSaving(false);
		if (ok) setEditing(false);
	};
	return (
		<div data-testid="chunk-node" data-chunk-id={chunk.id} className="rounded-xl border bg-card/60 p-3">
			<div className="flex items-center gap-2 text-xs text-muted-foreground">
				<DiamondIcon aria-hidden className="size-3 shrink-0 text-primary" />
				<span className="min-w-0 truncate font-ui uppercase tracking-wide">{chunk.label}</span>
				<span className="ml-auto shrink-0">
					{chunk.sessionTitle !== null
						? <Link href={`/chat/${encodeURIComponent(chunk.chatId)}`} className="hover:text-foreground hover:underline">{chunk.sessionTitle}</Link>
						: <span className="italic">deleted session</span>}
				</span>
				{!editing && (
					<Button type="button" size="icon" variant="ghost" aria-label="Edit sentence" data-testid="edit-chunk" className="size-6" onClick={() => { setDraft(chunk.sentence); setEditing(true); }}>
						<PencilIcon className="size-3" />
					</Button>
				)}
				<Button type="button" size="icon" variant="ghost" aria-label="Delete chunk" data-testid="delete-chunk" className="size-6 hover:text-destructive" onClick={() => onAskDelete(chunk)}>
					<Trash2Icon className="size-3" />
				</Button>
			</div>
			<div className="mt-2">
				{editing ? (
					<div className="flex flex-col gap-2">
						<textarea
							data-testid="edit-chunk-input"
							autoFocus
							value={draft}
							onChange={(e) => setDraft(e.target.value)}
							onKeyDown={(e) => {
								if (e.key === "Escape") { e.preventDefault(); setEditing(false); }
								if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void save(); }
							}}
							rows={2}
							className="field-sizing-content lh-input w-full resize-none rounded-[10px] border border-border/60 bg-transparent px-2.5 py-2 text-sm outline-none"
						/>
						<div className="flex justify-end gap-2">
							<Button type="button" size="sm" variant="ghost" onClick={() => setEditing(false)}>Cancel</Button>
							<Button type="button" size="sm" data-testid="save-chunk-edit" disabled={!draft.trim() || saving} onClick={() => void save()}>Save</Button>
						</div>
					</div>
				) : (
					<ChunkDetail chunk={chunk} />
				)}
			</div>
			{children.length > 0 && (
				<div className="mt-2">
					<button
						type="button"
						data-testid="chunk-children-fold"
						aria-expanded={open}
						onClick={() => setOpen((o) => !o)}
						className="flex items-center gap-1 font-ui text-[11px] uppercase tracking-wide text-muted-foreground hover:text-foreground"
					>
						<ChevronRightIcon className={"size-3 transition-transform " + (open ? "rotate-90" : "")} />
						Contains {children.length} chunk{children.length === 1 ? "" : "s"}
					</button>
					{open && (
						<ul className="mt-2 flex flex-col gap-2 border-l border-border pl-3">
							{children.map((c) => (
								<li key={c.id}><ChunkNode chunk={c} byId={byId} trail={[...trail, chunk.id]} onEdit={onEdit} onAskDelete={onAskDelete} /></li>
							))}
						</ul>
					)}
				</div>
			)}
		</div>
	);
}
