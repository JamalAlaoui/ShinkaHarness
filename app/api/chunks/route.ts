import { listResolvedChunks } from "@/src/server";

/**
 * GET /api/chunks — the learner's chunk library (Shinka §6), each chunk with
 * its derived propositions and chains and its source session's title (null
 * when the session was deleted). Thin transport over src/server/chunks.ts.
 */

export const dynamic = "force-dynamic";

export async function GET() {
	return Response.json({ chunks: listResolvedChunks() });
}
