/**
 * THE NOVICE MODEL CALL (Shinka explain mode, docs/shinka-vision.md §7):
 * one tool-less text generation on the novice role (cheap slot). The
 * novice sees only its profile, the learner's forwarded explanations and
 * its own earlier replies — never the material, the committed solution,
 * or the expert's hints. The call reuses the side-question stream, so a
 * Claude Code novice never retains or reuses the lesson's live process.
 *
 * Instructions: the novice base, then the shared formatting guide (its
 * replies render through the same markdown/LaTeX pipeline), then the
 * profile. Neither novice fragment is an editable segment.
 */

import fs from "node:fs";
import path from "node:path";
import { PATHS } from "../../config.ts";
import type { Usage } from "@earendil-works/pi-ai";
import { parseNoviceReply, type NoviceExchange } from "../core/novice.ts";
import type { SideModelTurn } from "../core/side-chat.ts";
import type { PiEngine } from "./models.ts";
import { streamSideAnswer } from "./side-chat.ts";

const PROMPTS_DIR = path.join(PATHS.root, "src", "agent", "prompts");
const NOVICE_BASE = path.join(PROMPTS_DIR, "novice", "00-base.md");
const FORMATTING = path.join(PROMPTS_DIR, "shared", "40-formatting.md");

/** Appended to a forwarded explanation that carried images. */
export const NOVICE_IMAGE_NOTE = "[The explainer attached an image here that you cannot see.]";

function readSource(file: string): string {
	try {
		return fs.readFileSync(file, "utf-8");
	} catch {
		return "";
	}
}

export function composeNoviceInstructions(profile: string): string {
	return [readSource(NOVICE_BASE), readSource(FORMATTING), `## Your profile\n\n${profile.trim()}`]
		.map((s) => s.trim())
		.filter(Boolean)
		.join("\n\n---\n\n");
}

/** The novice's turns: earlier exchanges, then the new explanation. */
export function noviceTurns(exchanges: readonly NoviceExchange[], latest: { text: string; hasImages: boolean }): SideModelTurn[] {
	const turns: SideModelTurn[] = [];
	for (const exchange of exchanges) {
		turns.push({ role: "user", text: exchange.learner }, { role: "assistant", text: exchange.novice });
	}
	const text = latest.hasImages ? `${latest.text.trim()}\n\n${NOVICE_IMAGE_NOTE}`.trim() : latest.text;
	turns.push({ role: "user", text });
	return turns;
}

export type NoviceCallResult =
	| { ok: true; reply: string; understood: boolean; usage?: Usage }
	| { ok: false; error: string; usage?: Usage };

export async function runNovice(opts: {
	engine: PiEngine;
	profile: string;
	exchanges: readonly NoviceExchange[];
	latest: { text: string; hasImages: boolean };
	signal?: AbortSignal;
	chatId?: string;
}): Promise<NoviceCallResult> {
	const result = await streamSideAnswer({
		engine: opts.engine,
		instructions: composeNoviceInstructions(opts.profile),
		turns: noviceTurns(opts.exchanges, opts.latest),
		signal: opts.signal,
		chatId: opts.chatId,
		role: "novice",
	});
	const usage = result.usage ? { usage: result.usage } : {};
	if (result.outcome === "aborted") return { ok: false, error: "The novice's reply was stopped.", ...usage };
	if (result.outcome === "error") return { ok: false, error: result.errorMessage ?? "The novice's model call failed.", ...usage };
	const parsed = parseNoviceReply(result.text);
	if (!parsed.reply) return { ok: false, error: "The novice returned an empty reply.", ...usage };
	return { ok: true, ...parsed, ...usage };
}
