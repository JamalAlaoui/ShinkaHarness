/**
 * THE ABANDON ROUTE (Shinka, the Apply phase — docs/shinka-vision.md §4):
 * the project brief card's "Abandon project" button. Turn-less like the
 * silent dismissal route: it writes the project-abandoned marker and wakes
 * NOTHING — no beginTurn, no agent, no tokens. The marker completes the
 * session (read-only from here on).
 *
 *   POST { lockCallId } → 200 { ok: true }
 *
 * Guards: 404 unknown chat; 400 malformed body or a target that is not the
 * active lock; 409 while a turn or compaction runs (the learner retries once
 * it settles — the brief card stays) or when the session is already complete.
 */
import { abandonAppends, ChatInputError, emit, sessionComplete, SESSION_COMPLETE_ERROR } from "@/src/core";
import { compactionInFlight, getChat, isTurnRunning, stores } from "@/src/server";

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
	const { id } = await ctx.params;
	if (!getChat(id)) return Response.json({ error: "Unknown chat" }, { status: 404 });

	const body = (await req.json().catch(() => null)) as { lockCallId?: unknown } | null;
	const lockCallId = typeof body?.lockCallId === "string" ? body.lockCallId : "";
	if (!lockCallId) return Response.json({ error: "abandon requires lockCallId" }, { status: 400 });

	// Body parsing yields: validate against current truth.
	const chat = getChat(id);
	if (!chat) return Response.json({ error: "Unknown chat" }, { status: 404 });
	if (sessionComplete(chat.messages)) return Response.json({ error: SESSION_COMPLETE_ERROR }, { status: 409 });
	if (isTurnRunning(id) || compactionInFlight(id)) {
		return Response.json({ error: "A turn is running for this session — try again when it finishes" }, { status: 409 });
	}

	let appends;
	try {
		appends = abandonAppends(chat, lockCallId);
	} catch (err) {
		if (err instanceof ChatInputError) return Response.json({ error: err.message }, { status: 400 });
		throw err;
	}

	stores.chatStore.saveMessages(id, [...chat.messages, ...appends]);
	emit("record-changed", { chatId: id });
	return Response.json({ ok: true });
}
