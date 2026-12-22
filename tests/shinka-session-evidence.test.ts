/**
 * Shinka's records in the saved-session search (query_sessions and
 * grep_sessions): chunks, the explain mode's novice and the Apply phase.
 * The law: a lock's hidden checks are never searchable before a passed
 * verdict reveals them, and the mentor gets no session tools.
 */
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { createFauxCore } from "@earendil-works/pi-ai";
import type { ChatRecord } from "../src/core/contracts/chat.ts";
import { newApplyDecisionMessage, newChunkAttemptMessage, newProjectAbandonedMarker, newThinkingMessage, type LhMessage } from "../src/core/native-messages.ts";
import { projectSessionEvidence } from "../src/core/session-evidence.ts";
import { newSession } from "./helpers/session-query-fixtures.ts";

const data = await mkdtemp(path.join(tmpdir(), "lh-shinka-evidence-"));
process.env.LH_DATA_DIR = data;
const { grepSavedSessions, querySavedSessions, savedSessionMemory } = await import("../src/server/session-query/evidence.ts");
const { chatStore } = await import("../src/store/chats.ts");
const { jobStore } = await import("../src/store/jobs.ts");
const { createMentorAgent, createTeacherAgent } = await import("../src/agent/teacher-agent.ts");
test.after(() => rm(data, { recursive: true, force: true }));
await mkdir(path.join(data, "chats"));

let seq = 0;
const call = (name: string, args: Record<string, unknown>, id = `c${++seq}`, stopReason = "toolUse"): LhMessage =>
	({ id: `a${++seq}`, role: "assistant", content: [{ type: "toolCall", id, name, arguments: args }], stopReason, timestamp: ++seq }) as unknown as LhMessage;
const result = (of: LhMessage, details: unknown = { ok: true }, isError = false): LhMessage => {
	const block = (of as unknown as { content: Array<{ id: string; name: string }> }).content[0]!;
	return { id: `r${++seq}`, role: "toolResult", toolCallId: block.id, toolName: block.name, content: [{ type: "text", text: "ok" }], details, isError, timestamp: ++seq } as LhMessage;
};
const callId = (m: LhMessage) => (m as unknown as { content: Array<{ id: string }> }).content[0]!.id;
const record = (id: string, messages: LhMessage[], kind?: "practice"): ChatRecord => ({ ...newSession, id, title: id, ...(kind ? { kind } : {}), messages });
const events = (messages: LhMessage[]) => {
	const evidence = projectSessionEvidence(record("chat_fixture", messages));
	assert.ok(evidence);
	return evidence.events;
};

const OLD_SECRET = "SECRET-CHECK-superseded";
const SECRET = "SECRET-CHECK-why-the-ratio-holds";
const lock = (title: string, secret: string) => call("project_lock", { title, brief: "Build one.", deliverables: ["A photo"], hiddenChecks: [secret] });

function applySession(end?: "passed" | "refused" | "aborted" | "abandoned"): LhMessage[] {
	const proposal = call("propose_apply", { note: "Ready?" });
	const first = lock("First divider", OLD_SECRET);
	const second = lock("Better divider", SECRET);
	const out = [proposal, result(proposal), newApplyDecisionMessage(callId(proposal), true), first, result(first), second, result(second)];
	const verdict = call("project_verdict", { demonstrated: "Measured the loaded output", repaired: "Loading", checkCoverage: ["Explained it"] }, undefined, end === "aborted" ? "aborted" : "toolUse");
	if (end === "passed" || end === "aborted") out.push(verdict, result(verdict));
	if (end === "refused") out.push(verdict, result(verdict, {}, true));
	if (end === "abandoned") out.push(newProjectAbandonedMarker(callId(second)));
	return out;
}

test("chunk attempts are work, and a save links to the attempt it accepted", () => {
	const r1 = call("request_chunk", { nodeId: "ohm" });
	const r2 = call("request_chunk", { nodeId: "ohm" });
	const accept = call("accept_chunk", {});
	const rows = events([
		r1, result(r1), newChunkAttemptMessage(callId(r1), "ohm", "Ohm's law", "Voltage is current"),
		r2, result(r2), newChunkAttemptMessage(callId(r2), "ohm", "Ohm's law", "Voltage pushes current through resistance"),
		accept, result(accept),
	]);
	assert.deepEqual(rows.map(row => [row.kind, row.text, row.nodeId, row.outcome]), [
		["work", "Voltage is current", "ohm", undefined],
		["work", "Voltage pushes current through resistance", "ohm", undefined],
		["outcome", "Voltage pushes current through resistance", "ohm", "chunk-saved"],
	]);
	assert.equal(rows[0]!.context, "Ohm's law");
	assert.equal(rows[2]!.pose?.messageIndex, rows[1]!.messageIndex);
});

test("a novice reply is marked as the novice's, linked to its explain problem, and never duplicates the learner's text", () => {
	const pose = call("problem", { statement: "Explain DI to a novice.", mode: "explain", noviceProfile: "PRIVATE-PROFILE", modelSolution: "PRIVATE-SOLUTION" });
	const thinking = newThinkingMessage(callId(pose), "A container builds objects.");
	const relay = call("novice", {});
	const failed = call("novice", {});
	const rows = events([
		pose, result(pose, null), thinking,
		relay, result(relay, { problemCallId: callId(pose), submissionId: thinking.id, forwarded: "A container builds objects.", reply: "What is a container?", understood: false }),
		failed, result(failed, {}, true),
	]);
	assert.deepEqual(rows.map(row => [row.kind, row.tool, row.text]), [
		["problem", "problem", "Explain DI to a novice."],
		["work", undefined, "A container builds objects."],
		["tutor_text", "novice", "What is a container?"],
	]);
	assert.equal(rows[2]!.pose?.messageIndex, 0);
	assert.doesNotMatch(JSON.stringify(rows), /PRIVATE/);
});

test("project briefs, decisions and endings are evidence; hidden checks only appear in a passed verdict", () => {
	for (const end of [undefined, "refused", "aborted", "abandoned"] as const) {
		const rows = events(applySession(end));
		assert.doesNotMatch(JSON.stringify(rows), /SECRET-CHECK/, `no hidden check when ${end ?? "open"}`);
		assert.deepEqual(rows.map(row => row.kind), ["learner_text", "problem", "problem", ...(end === "abandoned" ? ["outcome"] : [])]);
		if (end === "abandoned") assert.equal(rows.at(-1)!.outcome, "abandoned");
	}
	const passed = events(applySession("passed"));
	const verdict = passed.at(-1)!;
	assert.deepEqual([verdict.kind, verdict.outcome], ["outcome", "passed"]);
	assert.equal(verdict.pose?.messageIndex, passed[2]!.messageIndex, "the verdict ends the newest lock");
	assert.ok(verdict.text?.includes(SECRET) && verdict.text.includes("Explained it"));
	assert.doesNotMatch(JSON.stringify(passed), new RegExp(OLD_SECRET), "a superseded lock's checks were never shown");
	assert.doesNotMatch(JSON.stringify(passed.slice(0, -1)), /SECRET-CHECK/);
});

test("both session tools find Shinka's evidence and neither finds an open project's hidden checks", async () => {
	for (const saved of [record("chat_open", applySession()), record("chat_passed", applySession("passed"))]) {
		await writeFile(path.join(data, "chats", `${saved.id}.json`), JSON.stringify(saved));
	}
	const found = await grepSavedSessions({ pattern: "SECRET-CHECK" });
	assert.deepEqual([...new Set(found.hits.map(hit => hit.session_id))], ["chat_passed"]);
	const rows = await querySavedSessions("SELECT session_id FROM events WHERE text LIKE '%SECRET-CHECK%' OR context LIKE '%SECRET-CHECK%' OR reveal_text LIKE '%SECRET-CHECK%'");
	assert.deepEqual(rows.rows, [["chat_passed"]]);
	const briefs = await querySavedSessions("SELECT count(*) FROM events WHERE tool='project_lock'");
	assert.deepEqual(briefs.rows, [[4]]);
	assert.equal(briefs.coverage.skipped, 0);
});

test("the mentor gets neither session tool nor their prompt fragment", () => {
	const faux = createFauxCore({});
	const engine = { model: faux.getModel(), level: "off" as const, streamFn: faux.streamSimple };
	const options = { engine, chatId: "chat_open", sessionMemory: savedSessionMemory, toolToggles: { query_sessions: true } };
	const names = (agent: { state: { tools: Array<{ name: string }> } }) => agent.state.tools.map(tool => tool.name).filter(name => name.endsWith("_sessions") && name !== "list_sessions");
	const teacher = createTeacherAgent(undefined, options);
	const mentor = createMentorAgent({ chatId: "chat_open", chatStore, jobStore, spawn: () => {} }, options);
	assert.deepEqual(names(teacher), ["query_sessions", "grep_sessions"]);
	assert.match(teacher.state.systemPrompt, /## Evidence from saved sessions/);
	assert.deepEqual(names(mentor), []);
	assert.doesNotMatch(mentor.state.systemPrompt, /## Evidence from saved sessions/);
});
