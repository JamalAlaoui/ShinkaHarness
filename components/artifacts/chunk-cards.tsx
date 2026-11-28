"use client";

import Link from "next/link";
import { DiamondIcon } from "lucide-react";
import { parseRequestChunkInput, type ChunkAttemptDetails } from "@/src/core";

/**
 * THE CHUNK CARDS (Shinka, docs/shinka-vision.md §6): the transcript faces
 * of a node's compression. Each renders PURE from its part — projectView
 * joins the learner's sentence onto the request it answers and onto the
 * accept that saved it. The learner's attempts render as their own lines
 * (ChunkAttemptLine), so a request card only states the ask.
 */

type CardPart = { input?: unknown; output?: unknown; state?: unknown; chunkAttempt?: unknown };

function Shell({ testid, title, aside, children }: { testid: string; title: string; aside?: string; children?: React.ReactNode }) {
	return (
		<div data-testid={testid} className="my-3 rounded-xl border bg-card/60 p-3">
			<div className="flex items-center gap-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
				<DiamondIcon aria-hidden className="size-3.5 text-primary" />
				<span className="min-w-0 truncate">{title}</span>
				{aside && <span className="ml-auto shrink-0 font-normal normal-case tracking-normal text-muted-foreground/70">{aside}</span>}
			</div>
			{children}
		</div>
	);
}

/** request_chunk: the teacher asks for the node's one-sentence chunk. */
export function RequestChunkCard({ part }: { part: CardPart }) {
	const state = typeof part.state === "string" ? part.state : "";
	if (state === "output-error") return null; // a refused request: the teacher retried
	const title = (part.output as { nodeTitle?: unknown } | undefined)?.nodeTitle;
	const nodeTitle = typeof title === "string" && title ? title : parseRequestChunkInput(part.input)?.nodeId ?? "";
	const answered = part.chunkAttempt != null;
	return <Shell testid="request-chunk-card" title={`Compress: ${nodeTitle}`} aside={answered ? undefined : "Waiting for your sentence"} />;
}

/** accept_chunk: the sentence saved to the library, verbatim. */
export function AcceptChunkCard({ part }: { part: CardPart }) {
	const state = typeof part.state === "string" ? part.state : "";
	if (state !== "output-available") return null;
	const attempt = (part.chunkAttempt ?? null) as ChunkAttemptDetails | null;
	return (
		<Shell testid="accept-chunk-card" title="Chunk saved" aside={attempt?.nodeTitle}>
			{attempt?.sentence && <p className="mt-2 text-sm">{attempt.sentence}</p>}
			<Link href="/chunks" className="mt-2 inline-block font-ui text-[11px] uppercase tracking-wide text-muted-foreground hover:text-foreground">
				Open your chunks
			</Link>
		</Shell>
	);
}

/** The learner's chunk sentence in the transcript (a quiet user-side line). */
export function ChunkAttemptLine({ data }: { data: unknown }) {
	const attempt = (data ?? {}) as Partial<ChunkAttemptDetails>;
	return (
		<div data-testid="chunk-attempt-line" className="my-3 flex justify-end">
			<div className="max-w-prose rounded-xl border border-border/60 bg-accent/40 px-3 py-2 text-sm">
				<span className="mr-1.5 inline-flex items-center gap-1 font-ui text-[11px] uppercase tracking-wide text-muted-foreground">
					<DiamondIcon aria-hidden className="size-2.5" /> Chunk
				</span>
				{attempt.sentence}
			</div>
		</div>
	);
}
