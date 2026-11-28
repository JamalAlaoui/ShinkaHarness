/**
 * Apply-phase faces (Shinka, docs/shinka-vision.md §4): the cards, the
 * docks, the phase chip/divider, and the Apply default setting. A lock's
 * hidden checks never render — only a PASSED verdict reveals them.
 */
import React from "react";
(globalThis as Record<string, unknown>).React = React;

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { LhMessage } from "../src/core/native-messages.ts";
import { newApplyDecisionMessage } from "../src/core/native-messages.ts";
import { projectView } from "../src/core/view.ts";
import { ProjectBriefCard, ProjectVerdictCard, ProposeApplyCard, ProjectAbandonedCard } from "../components/artifacts/apply-cards.tsx";
import { ApplyProposalDock, ApplyToggleChip, SessionCompleteLine } from "../components/apply-dock.tsx";
import { PhaseChip, PhaseDivider } from "../components/phase-divider.tsx";

let seq = 0;
function call(name: string, args: Record<string, unknown>, id = `c${++seq}`): LhMessage {
	return { id: `a${++seq}`, role: "assistant", content: [{ type: "toolCall", id, name, arguments: args }], stopReason: "toolUse", timestamp: 0 } as unknown as LhMessage;
}
function ok(of: LhMessage): LhMessage {
	const b = (of as { content: Array<{ id: string; name: string }> }).content[0]!;
	return { id: `r${++seq}`, role: "toolResult", toolCallId: b.id, toolName: b.name, content: [{ type: "text", text: "ok" }], details: { ok: true }, isError: false, timestamp: 0 } as LhMessage;
}
function prose(text: string): LhMessage {
	return { id: `p${++seq}`, role: "assistant", content: [{ type: "text", text }], stopReason: "stop", timestamp: 0 } as unknown as LhMessage;
}
const SECRET = "SECRET-CHECK-why-the-ratio-holds";
const LOCK = { title: "Divider", brief: "Build one.", deliverables: ["A photo"], hiddenChecks: [SECRET, "loading"] };
const callId = (m: LhMessage) => (m as { content: Array<{ id: string }> }).content[0]!.id;

/** probe → teach prose → proposal → Start → mentor prose → lock (+ optional re-lock / verdict). */
function applySession(opts: { relock?: boolean; verdict?: boolean } = {}): LhMessage[] {
	const pd = call("probe_done", { assessment: { strands: [{ strand: "s", assessment: "a" }] } });
	const q = call("quiz", { question: "q", nodeId: "n", type: "check" });
	const p = call("propose_apply", { note: "Ready to build one?" });
	const first = call("project_lock", { ...LOCK, title: "First" });
	const out: LhMessage[] = [pd, ok(pd), q, ok(q), prose("Teaching prose about dividers."), p, ok(p), newApplyDecisionMessage(callId(p), true), prose("Mentor prose that must never be extracted."), first, ok(first)];
	if (opts.relock) { const second = call("project_lock", LOCK); out.push(second, ok(second)); }
	if (opts.verdict) { const v = call("project_verdict", { demonstrated: "Built it", repaired: "Loading", checkCoverage: ["Explained", "Repaired"] }); out.push(v, ok(v)); }
	return out;
}

function partOf(messages: LhMessage[], type: string, index = 0) {
	return projectView(messages).flatMap((m) => m.parts).filter((p) => p.type === type)[index];
}

describe("cards and docks", () => {
	it("the brief card never renders hidden checks; Abandon shows only on the active lock with an action", () => {
		const messages = applySession();
		const part = partOf(messages, "tool-project_lock")!;
		const html = renderToStaticMarkup(<ProjectBriefCard part={part} />);
		assert.ok(html.includes("First") && html.includes("A photo"));
		assert.ok(!html.includes(SECRET), "hidden checks stay hidden");
		assert.ok(!html.includes('data-testid="abandon-project"'), "no action provided → no button");
		const superseded = renderToStaticMarkup(<ProjectBriefCard part={{ ...part, lockState: "superseded" }} />);
		assert.ok(superseded.includes("Superseded"));
	});

	it("the verdict card reveals the hidden checks with their coverage", () => {
		const part = partOf(applySession({ verdict: true }), "tool-project_verdict")!;
		const html = renderToStaticMarkup(<ProjectVerdictCard part={part} />);
		assert.ok(html.includes("Project passed") && html.includes(SECRET) && html.includes("Explained"));
	});

	it("the proposal card states the learner's choice; the abandon/complete faces render", () => {
		const waiting = renderToStaticMarkup(<ProposeApplyCard part={{ state: "output-available", input: { note: "Now?" }, applyDecision: null }} />);
		assert.ok(waiting.includes("Waiting for your choice") && waiting.includes("Now?"));
		const notYet = renderToStaticMarkup(<ProposeApplyCard part={{ state: "output-available", input: {}, applyDecision: { proposalCallId: "p", start: false, text: "more X" } }} />);
		assert.ok(notYet.includes("Not yet") && notYet.includes("more X"));
		assert.ok(renderToStaticMarkup(<ProjectAbandonedCard />).includes("Project not completed"));
		assert.ok(renderToStaticMarkup(<SessionCompleteLine passed />).includes("project passed"));
		assert.ok(renderToStaticMarkup(<SessionCompleteLine passed={false} />).includes("not completed"));
	});

	it("the proposal dock offers Start project and Not yet; the toggle chip is a switch", () => {
		const dock = renderToStaticMarkup(<ApplyProposalDock note="Build it?" disabled={false} onStart={() => {}} onNotYet={() => {}} />);
		assert.ok(dock.includes('data-testid="apply-start"') && dock.includes('data-testid="apply-not-yet"') && dock.includes("Build it?"));
		const chip = renderToStaticMarkup(<ApplyToggleChip on onChange={() => {}} />);
		assert.ok(chip.includes('role="switch"') && chip.includes('aria-checked="true"'));
	});

	it("the Apply phase chip and divider", () => {
		assert.ok(renderToStaticMarkup(<PhaseChip phase="apply" />).includes("Apply"));
		assert.ok(renderToStaticMarkup(<PhaseDivider phase="apply" />).includes('data-testid="phase-divider-apply"'));
	});
});
