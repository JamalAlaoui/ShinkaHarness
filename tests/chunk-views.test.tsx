/**
 * Chunk faces (Shinka, docs/shinka-vision.md §6): the chunk dock, the
 * transcript cards and attempt line, the lookup detail and "builds on"
 * chips, the Chunks view, the picker's Chunks tab, the pick pill and the
 * graph-context card's chunks.
 */
import React from "react";
(globalThis as Record<string, unknown>).React = React;

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { ResolvedChunk } from "../src/core/contracts/chunks.ts";
import { ChunkDock } from "../components/chunk-dock.tsx";
import { AcceptChunkCard, ChunkAttemptLine, RequestChunkCard } from "../components/artifacts/chunk-cards.tsx";
import { BuildsOnChips, ChunkDetail } from "../components/chunk-peek.tsx";
import { ChunksView } from "../components/chunks-view.tsx";
import { ChunkPickerBody } from "../components/chunk-picker.tsx";
import { NodePickerControl } from "../components/composer-actions.tsx";
import { GraphContextCard } from "../components/graph-context-card.tsx";
import { InteractionLayersProvider } from "../components/interaction-layers.tsx";
import { ServerEventsProvider } from "../components/server-events.tsx";
import { PlanPopup } from "../components/plan-block.tsx";

const wrap = (node: React.ReactNode) =>
	renderToStaticMarkup(<ServerEventsProvider><InteractionLayersProvider>{node}</InteractionLayersProvider></ServerEventsProvider>);

function resolved(id: string, extra: Partial<ResolvedChunk> = {}): ResolvedChunk {
	return {
		id, label: `Label ${id}`, sentence: `Sentence ${id}`, chatId: "chat_1", nodeId: "n", messageIds: [], contains: [], createdAt: "t",
		sessionTitle: "Source session", propositions: [{ id: "n_a", name: "Charge", statement: "charge flows" }], chains: [], ...extra,
	};
}

describe("chunk faces", () => {
	it("the dock asks for one sentence about the node, with Save chunk", () => {
		const html = wrap(<ChunkDock nodeTitle="Ohm's law" disabled={false} onSubmit={() => {}} />);
		assert.ok(html.includes("Compress: Ohm&#x27;s law") && html.includes("in one sentence, in your own words") && html.includes('data-testid="chunk-save"'));
		assert.ok(html.includes("Save chunk"));
		assert.ok(!html.includes("chunk-dock-covers"), "a one-node chunk names no pack");
		const packed = wrap(<ChunkDock nodeTitle="KVL" covers={["Ohm's law", "KVL"]} disabled={false} onSubmit={() => {}} />);
		assert.ok(packed.includes("Packs: Ohm&#x27;s law, KVL"));
	});

	it("cards: the request waits, then states only the ask; the accept shows the saved sentence; attempts are lines", () => {
		const waiting = renderToStaticMarkup(<RequestChunkCard part={{ state: "output-available", input: { nodeId: "ohm" }, output: { ok: true, nodeTitle: "Ohm's law" }, chunkAttempt: null }} />);
		assert.ok(waiting.includes("Compress: Ohm&#x27;s law") && waiting.includes("Waiting for your sentence"));
		const answered = renderToStaticMarkup(<RequestChunkCard part={{ state: "output-available", input: { nodeId: "ohm" }, output: {}, chunkAttempt: { sentence: "x" } }} />);
		assert.ok(answered.includes("Compress: ohm") && !answered.includes("Waiting"));
		assert.equal(renderToStaticMarkup(<RequestChunkCard part={{ state: "output-error", input: {} }} />), "");
		const saved = renderToStaticMarkup(<AcceptChunkCard part={{ state: "output-available", chunkAttempt: { requestCallId: "r", nodeId: "ohm", nodeTitle: "Ohm's law", sentence: "V = IR" } }} />);
		assert.ok(saved.includes("Chunk saved") && saved.includes("V = IR") && saved.includes('href="/chunks"'));
		assert.ok(renderToStaticMarkup(<ChunkAttemptLine data={{ sentence: "my words" }} />).includes("my words"));
	});

	it("lookup: the sentence shows at once with a fold to its propositions; a missing chunk reads as deleted", () => {
		const detail = renderToStaticMarkup(<ChunkDetail chunk={resolved("ck_a")} />);
		assert.ok(detail.includes("Sentence ck_a") && detail.includes("1 proposition"));
		const chips = wrap(<BuildsOnChips ids={["ck_a", "ck_gone"]} byId={new Map([["ck_a", resolved("ck_a")]])} loaded />);
		assert.ok(chips.includes("builds on: Label ck_a") && chips.includes("builds on: deleted chunk"));
	});

	it("the Chunks view: roots with their sentence, source link and actions; nested chunks fold; empty library", () => {
		const a = resolved("ck_a");
		const b = resolved("ck_b", { contains: ["ck_a"], sessionTitle: null });
		const html = wrap(<ChunksView chunks={[a, b]} onEdit={async () => true} onDelete={async () => true} />);
		assert.equal((html.match(/data-testid="chunk-node"/g) ?? []).length, 1, "ck_a is contained by ck_b, so only ck_b is a root");
		assert.ok(html.includes("Sentence ck_b") && html.includes("deleted session") && html.includes("Contains 1 chunk"));
		assert.ok(html.includes('data-testid="edit-chunk"') && html.includes('data-testid="delete-chunk"'));
		assert.ok(wrap(<ChunksView chunks={[]} onEdit={async () => true} onDelete={async () => true} />).includes('data-testid="chunks-empty"'));
	});

	it("the picker's Chunks tab checks chunks; the pill counts chunks apart from nodes", () => {
		const html = wrap(<ChunkPickerBody pick={{ selected: new Set(["ck_a"]), onChange: () => {} }} onDone={() => {}} chunks={[resolved("ck_a"), resolved("ck_b")]} />);
		assert.equal((html.match(/data-testid="chunk-pick"/g) ?? []).length, 2);
		assert.ok(html.includes("1 selected"));
		assert.ok(renderToStaticMarkup(<NodePickerControl count={2} chunkCount={1} />).includes("2 nodes, 1 chunk selected"));
		assert.ok(renderToStaticMarkup(<NodePickerControl count={0} chunkCount={0} />).includes("Pick nodes"));
	});

	it("the graph-context card counts picked chunks", () => {
		const html = renderToStaticMarkup(<GraphContextCard data={{ propositions: [], chains: [], chunks: [{ id: "ck_a", label: "Ohm", sentence: "V = IR", propositionIds: [] }] }} />);
		assert.ok(html.includes("1 chunk"));
	});

	it("the plan marks nodes that build on chunks (◆) and milestones (◇); the popup's legend names them", () => {
		const tree = { nodes: [{ id: "a", title: "Ohm", buildsOn: ["ck_a"] }, { id: "b", title: "Dividers" }], edges: [{ from: "a", to: "b" }], version: 1 };
		const messages = [{ parts: [{ type: "tool-plan_init", state: "output-available", input: {}, output: { ok: true, tree } }] }];
		const html = wrap(<PlanPopup messages={messages} onClose={() => {}} />);
		assert.ok(html.includes("Ohm ◆"), "the label carries the mark");
		assert.ok(html.includes("Dividers ◇") && !html.includes("Ohm ◆ ◇"), "the end node is a milestone; a step is not");
		assert.ok(html.includes('data-testid="plan-milestone-legend"') && html.includes("a chunk forms here"));
		assert.ok(html.includes('data-testid="plan-builds-on-legend"') && html.includes('data-testid="builds-on-chip"'));
		const plain = wrap(<PlanPopup messages={[{ parts: [{ type: "tool-plan_init", state: "output-available", input: {}, output: { ok: true, tree: { ...tree, nodes: [{ id: "a", title: "Ohm" }] } } }] }]} onClose={() => {}} />);
		assert.ok(!plain.includes("plan-builds-on-legend"));
	});
});
