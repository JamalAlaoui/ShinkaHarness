/**
 * THE `novice` TOOL (Shinka explain mode, docs/shinka-vision.md §7): the
 * practice agent's relay to the isolated novice. It takes no arguments —
 * the server forwards the learner's LATEST thinking submission on the
 * active explain problem verbatim, so the expert can never reword what
 * the learner said. The novice's reply comes back as this call's result
 * (details: NoviceResultDetails), rendered as a Novice card.
 *
 * A question ends the turn (terminate; the stopper also stops on it). A
 * closing summary does NOT: the doctrine has the expert conclude in the
 * same reply.
 */

import { Type } from "typebox";
import type { AgentTool, AgentToolResult } from "@earendil-works/pi-agent-core";
import { activeProblemOf, type LhMessage } from "../../core/native-messages.ts";
import { latestSubmissionOf, NOVICE_TOOL, noviceExchangesOf, type NoviceResultDetails } from "../../core/novice.ts";
import { runNovice } from "../novice.ts";
import type { PiEngine } from "../models.ts";
import { invalidInputResult } from "../tool-execute.ts";

export interface NoviceToolContext {
	chatId: string;
	chatStore: { getChat(id: string): { messages: LhMessage[] } | null };
	/** The novice role's engine, resolved fresh per call; a string is the
	 *  honest reason none is available (no cheap slot, no key, …). */
	engine: () => Promise<PiEngine | string>;
}

export const noviceInputObject = Type.Object({});

function errorResult(text: string): AgentToolResult<null> {
	return { content: [{ type: "text", text }], details: null, isError: true };
}

export function noviceTool(ctx: NoviceToolContext): AgentTool<typeof noviceInputObject> {
	// Turn-scoped: the record only lands at turn end, so a second relay of
	// the same submission within one turn is caught here.
	const forwardedThisTurn = new Set<string>();
	return {
		name: NOVICE_TOOL,
		label: NOVICE_TOOL,
		description:
			"Relay the learner's latest thinking submission, verbatim, to the novice of the active explain problem and get " +
			"the novice's reply. No arguments — you cannot reword what is sent. A question from the novice ends the turn; the " +
			"learner answers it. A reply marked as the novice's summary does not: conclude the problem in the same reply. " +
			"Do not call it for a hint request — answer that yourself.",
		parameters: noviceInputObject,
		executionMode: "sequential",
		execute: async (_toolCallId, _input, signal) => {
			const messages = ctx.chatStore.getChat(ctx.chatId)?.messages ?? [];
			const active = activeProblemOf(messages);
			const input = active?.input as { mode?: unknown; noviceProfile?: unknown } | undefined;
			if (!active || active.pluginProblem || input?.mode !== "explain") {
				return invalidInputResult(NOVICE_TOOL, ["no active explain problem — the novice exists only while an explain problem is active"]);
			}
			const profile = typeof input.noviceProfile === "string" ? input.noviceProfile : "";
			const { exchanges, forwardedIds } = noviceExchangesOf(messages, active.toolCallId);
			const latest = latestSubmissionOf(messages, active.toolCallId);
			if (!latest || forwardedIds.has(latest.id) || forwardedThisTurn.has(latest.id)) {
				return invalidInputResult(NOVICE_TOOL, ["there is no new learner submission to forward — end your turn and wait for the learner"]);
			}
			const engine = await ctx.engine();
			if (typeof engine === "string") {
				return errorResult(`The novice is unavailable: ${engine} Tell the learner in one line, then end your turn.`);
			}
			forwardedThisTurn.add(latest.id);
			const result = await runNovice({ engine, profile, exchanges, latest, signal, chatId: ctx.chatId });
			if (!result.ok) {
				forwardedThisTurn.delete(latest.id);
				return { ...errorResult(`The novice could not reply: ${result.error} Tell the learner in one line that they can send it again, then end your turn.`), ...(result.usage ? { usage: result.usage } : {}) };
			}
			const details: NoviceResultDetails = {
				problemCallId: active.toolCallId,
				submissionId: latest.id,
				forwarded: latest.text,
				reply: result.reply,
				understood: result.understood,
			};
			const text = result.understood
				? `The novice's summary:\n${result.reply}\n\nThe novice believes it understands. Conclude the problem now, in this reply: judge the learner's explanation for correctness and completeness against your committed key points, and say whether the novice's summary holds.`
				: `The novice replied:\n${result.reply}\n\nThe learner sees this reply. Your turn ends here; the learner answers the novice.`;
			return {
				content: [{ type: "text", text }],
				details: details as unknown as null,
				...(result.understood ? {} : { terminate: true }),
				...(result.usage ? { usage: result.usage } : {}),
			};
		},
	};
}
