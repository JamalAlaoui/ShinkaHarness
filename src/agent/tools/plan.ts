import { Type } from "typebox";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import { serverExecute } from "../tool-execute.ts";
import type { PlanToolResult, PlanTree } from "../../core/contracts.ts";
import type { ChatStore, ChunkStore } from "../../core/ports.ts";
import { createTree, PlanTreeError } from "../../core/plan-tree.ts";
import { parseMermaidPlan } from "./mermaid-plan.ts";
import { milestoneIds } from "../../core/chunks.ts";

/** The binding-id reminder riding plan_init's slim content (owner,
 *  2026-10-09): plan_init is the exact moment the node ids become
 *  load-bearing — every later quiz/explain call must reference one. The
 *  field-drop incidents (tools_fails_2) showed the turn's tail is where
 *  discipline slips; the reminder lands right there. */
const PLAN_NODE_IDS_REMINDER =
	"These are the plan's node ids — the only valid nodeId values for every quiz and explain call from here on. Reference them exactly.";

/** What the plan tools close over (the plan-tree half of the tool context). */
export interface PlanToolContext {
	chatId: string;
	/** The storage port plan tools persist through. */
	chatStore: ChatStore;
	/** The chunk library (Shinka §6): `buildsOn` ids validate against it.
	 *  Absent = any buildsOn is refused. */
	chunkStore?: Pick<ChunkStore, "list">;
}

/**
 * The plan tool — AUTHOR-ONCE protocol (2026-09-03 design pass): the teacher
 * WRITES the map and never tracks progress. One tool, plan_init, takes the
 * whole dependency map as a mermaid `graph TD` block:
 *
 *   - call it ONCE right after the probe concludes, to present the map (the
 *     LEARNER'S ACCEPTANCE of the presented plan, not this call, ends
 *     planning — docs/archive/probe-teach-split.md §4)
 *   - statuses (current / visited / upcoming) are DERIVED from the quiz
 *     nodeId tags the teacher fires (contracts.ts derivePlanStatuses) — the
 *     teacher never declares them, and there is no "done" bookkeeping
 *   - re-call it any time the map is wrong: the new block replaces the tree
 *     wholesale. Node slugs are permanent — the map tracks nothing between
 *     rewrites
 *   - checks name the node they assess (quiz nodeId, validated against the
 *     live tree at the call boundary) — that tag is the only thing statuses
 *     derive from
 *
 * The former mutation tools (add/update/remove node/edge, set_current,
 * mark_done) are gone by design: restructuring is a rewrite, tracking is
 * derived. SERVER-SIDE with execute: parse → validate → persist. The
 * result is CONTEXT-SLIM (owner, context diet 2026-10-09): the model
 * WROTE the mermaid one message ago, so content never echoes the tree —
 * it carries the validated nodeIds + the binding-nodeId reminder (the
 * exact moment the ids become load-bearing); `details` keeps the full
 * tree for the record and the plan popup (latestTree reads it — the
 * agent-invisible channel, serializer-verified).
 */
const planInitInput = Type.Object({
	mermaid: Type.String({
		minLength: 1,
		description:
			"A mermaid graph block (any direction), e.g.:\ngraph TD\n  primitives[Number primitives] --> operators[Arithmetic operators] --> expressions[Evaluating expressions]\n" +
			"The only strict rule: ids are permanent lowercase slugs (a-z, 0-9, hyphens/underscores) — checks reference them via nodeId. " +
			"Titles are free single-line text; `-->` means 'from = prerequisite' (chains fine); no subgraphs, styles, or classes.",
	}),
	buildsOn: Type.Optional(
		Type.Array(
			Type.Object({
				node: Type.String({ minLength: 1, description: "A node slug of this map." }),
				chunks: Type.Array(Type.String({ minLength: 1 }), { minItems: 1, description: "Chunk ids from list_chunks that this node builds on." }),
			}),
			{
				description:
					"Optional: the learner's earlier chunks (ids from list_chunks) each node builds on — shown to the learner as 'builds on' handles, " +
					"and contained by the chunk that packs the node once it is saved. Omit nodes that build on none.",
			},
		),
	),
	milestones: Type.Optional(
		Type.Array(Type.String({ minLength: 1 }), {
			description:
				"Optional: the few node slugs where an idea closes and the learner compresses it into a chunk (typically 2–4). " +
				"End nodes are always milestones; omit them freely.",
		}),
	),
});

/** Why a milestones declaration is invalid against the parsed map, or []
 *  (exported for tests). */
export function milestonesProblems(milestones: readonly string[], nodeIds: ReadonlySet<string>): string[] {
	return milestones.filter((m) => !nodeIds.has(m)).map((m) => `milestones: "${m}" is not a node of this map`);
}

/** Why a buildsOn declaration is invalid against the parsed map and the
 *  library, or [] (exported for tests). */
export function buildsOnProblems(
	buildsOn: ReadonlyArray<{ node: string; chunks: readonly string[] }>,
	nodeIds: ReadonlySet<string>,
	library: ReadonlySet<string>,
): string[] {
	const problems: string[] = [];
	const seen = new Set<string>();
	for (const { node, chunks } of buildsOn) {
		if (!nodeIds.has(node)) problems.push(`buildsOn: "${node}" is not a node of this map`);
		if (seen.has(node)) problems.push(`buildsOn: "${node}" is listed twice — merge its chunks into one entry`);
		seen.add(node);
		for (const id of chunks) if (!library.has(id)) problems.push(`buildsOn: "${id}" is not a chunk in the learner's library (list_chunks shows the ids)`);
	}
	return problems;
}

export function planTools(ctx: PlanToolContext): Record<string, AgentTool<any>> {
	return {
		plan_init: {
			name: "plan_init",
			label: "plan_init",
			description:
				"Write or REWRITE this session's plan map — the dependency graph the learner follows live in the plan window. " +
				"Call once right after the probe concludes, to present the map; re-call whenever the map is wrong (the new block replaces the old tree). " +
				"A mermaid graph block (any direction): one node per line (`slug[Short Title]` — slugs are permanent lowercase ids: a-z, 0-9, hyphens/underscores), " +
				"`-->` edges meaning 'from must be understood before to' (chains fine). 5–15 nodes: a map, not a syllabus — one reasoning step per node, compress. " +
				"Every check you fire names the node it assesses via `nodeId`; where the lesson stands derives from those tags. " +
				"Mark the few `milestones` where an idea closes — the learner compresses each into a chunk; end nodes always are.",
			parameters: planInitInput,
			execute: serverExecute("plan_init", planInitInput, async ({ mermaid, buildsOn, milestones }) => {
				const { chatId, chatStore } = ctx;
				const record = chatStore.getChat(chatId);
				if (!record) return { ok: false, error: `Chat not found: ${chatId}` };

				const parsed = parseMermaidPlan(mermaid);
				if (!parsed.ok || !parsed.plan) {
					// The parser collects every problem; the teacher fixes and retries.
					// No tree echo — the model needs the problems, not a restatement of
					// the map it is rewriting (owner, context diet 2026-10-09).
					return { ok: false, error: parsed.problems.join("\n") };
				}
				// Shinka §6: the earlier chunks each node builds on.
				const declared = buildsOn ?? [];
				if (declared.length > 0) {
					const problems = buildsOnProblems(
						declared,
						new Set(parsed.plan.nodes.map((n) => n.id)),
						new Set((ctx.chunkStore?.list() ?? []).map((c) => c.id)),
					);
					if (problems.length > 0) return { ok: false, error: problems.join("\n") };
				}
				const nodeIds = new Set(parsed.plan.nodes.map((n) => n.id));
				const milestoneProblems = milestonesProblems(milestones ?? [], nodeIds);
				if (milestoneProblems.length > 0) return { ok: false, error: milestoneProblems.join("\n") };
				const marked = new Set(milestones ?? []);
				const byNode = new Map(declared.map((d) => [d.node, [...new Set(d.chunks)]]));
				const nodes = parsed.plan.nodes.map((n) => ({
					...n,
					...(byNode.has(n.id) ? { buildsOn: byNode.get(n.id)! } : {}),
					...(marked.has(n.id) ? { milestone: true as const } : {}),
				}));
				try {
					// createTree validates the structure (duplicate ids, missing
					// edge endpoints, self-loops, cycles → PlanTreeError).
					const next = createTree(nodes, parsed.plan.edges);
					chatStore.saveTree(chatId, next);
					// Context diet: content = the validated nodeIds + the reminder (the
				// ids just became binding for every quiz/explain call); details =
					// the full tree for the record/UI — the plan popup's latestTree
					// seam, agent-invisible (the serializer sends content only).
					return {
						text: JSON.stringify({
							ok: true,
							nodeIds: next.nodes.map((n) => n.id),
							...(byNode.size > 0 ? { buildsOn: Object.fromEntries(byNode) } : {}),
							// Shinka §6: where chunks form (declared + end nodes).
							milestones: [...milestoneIds(next)],
							reminder: PLAN_NODE_IDS_REMINDER,
						}),
						details: { ok: true, tree: next },
					};
				} catch (err) {
					if (err instanceof PlanTreeError) return { ok: false, error: err.message };
					throw err;
				}
			}),
		},
	};
}