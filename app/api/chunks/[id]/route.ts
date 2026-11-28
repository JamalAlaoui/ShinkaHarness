import { deleteChunk, editChunkSentence } from "@/src/server";

/**
 * PATCH /api/chunks/[id] {sentence} — the learner's free edit of a chunk's
 * sentence (no agent check). DELETE /api/chunks/[id] — remove one chunk; it
 * leaves every chunk that contained it. Both announce chunks-changed.
 */

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
	const { id } = await params;
	const body = (await req.json().catch(() => ({}))) as { sentence?: unknown };
	const outcome = editChunkSentence(id, body.sentence);
	if (!outcome.ok) return Response.json({ error: outcome.error }, { status: outcome.status });
	return Response.json({ chunk: outcome.chunk });
}

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
	const { id } = await params;
	if (!deleteChunk(id)) return Response.json({ error: "No such chunk" }, { status: 404 });
	return Response.json({ ok: true });
}
