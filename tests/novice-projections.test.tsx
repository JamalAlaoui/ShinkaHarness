/**
 * THE NOVICE'S FACES (Shinka explain mode): the transcript card, the
 * markdown export and the side-chat lesson document all show the
 * novice's reply, and its closing summary under its own heading.
 */

import React from "react";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";

import { NoviceCard } from "../components/artifacts/novice-card.tsx";
import { artifactRenderers } from "../components/artifacts/index.ts";
import { newThinkingMessage, type LhMessage } from "../src/core/native-messages.ts";
import { NOVICE_TOOL, type NoviceResultDetails } from "../src/core/novice.ts";
import { sideChatLessonDocument } from "../src/core/side-chat.ts";
import { sessionMarkdown } from "../src/core/session-markdown.ts";

const question: NoviceResultDetails = { problemCallId: "call_p1", submissionId: "t1", forwarded: "DI is …", reply: "What is a container?", understood: false };
const summary: NoviceResultDetails = { ...question, submissionId: "t2", reply: "A container builds my objects for me.", understood: true };

describe("the Novice card", () => {
	it("is the registered renderer for the novice tool", () => {
		assert.equal(artifactRenderers[NOVICE_TOOL], NoviceCard);
	});

	it("shows a question under 'Novice'", () => {
		const html = renderToStaticMarkup(<NoviceCard part={{ state: "output-available", output: question }} />);
		assert.match(html, /data-testid="novice-card"/);
		assert.match(html, />Novice</);
		assert.match(html, /What is a container\?/);
	});

	it("shows the closing summary under 'Novice's summary'", () => {
		const html = renderToStaticMarkup(<NoviceCard part={{ state: "output-available", output: summary }} />);
		assert.match(html, /Novice(&#x27;|')s summary/);
		assert.match(html, /A container builds my objects for me\./);
	});

	it("shows a quiet pending line while the novice reads, and nothing for a failed relay", () => {
		assert.match(renderToStaticMarkup(<NoviceCard part={{ state: "input-available" }} />), /The novice is reading your explanation/);
		assert.equal(renderToStaticMarkup(<NoviceCard part={{ state: "output-error", output: null }} />), "");
	});
});

let seq = 0;
function call(name: string, args: Record<string, unknown>, id = `c${++seq}`): LhMessage {
	return { id: `a${++seq}`, role: "assistant", content: [{ type: "toolCall", id, name, arguments: args }], stopReason: "toolUse", timestamp: 0 } as unknown as LhMessage;
}
function ok(of: LhMessage, details: unknown): LhMessage {
	const b = (of as { content: Array<{ id: string; name: string }> }).content[0]!;
	return { id: `r${++seq}`, role: "toolResult", toolCallId: b.id, toolName: b.name, content: [{ type: "text", text: "ok" }], details, isError: false, timestamp: 0 } as LhMessage;
}

function explainSession(): LhMessage[] {
	const pose = call("problem", { statement: "Explain DI to a novice who knows basic C#.", mode: "explain", noviceProfile: "You know basic C#.", modelSolution: "Key points." }, "call_p1");
	const n1 = call(NOVICE_TOOL, {});
	const n2 = call(NOVICE_TOOL, {});
	return [
		pose, ok(pose, null),
		newThinkingMessage("call_p1", "DI is …"), n1, ok(n1, question),
		newThinkingMessage("call_p1", "The container builds objects."), n2, ok(n2, summary),
	];
}

describe("the novice in the export and the side-chat document", () => {
	it("both carry the novice's question and its summary under their own headings", () => {
		for (const doc of [sideChatLessonDocument(explainSession()), sessionMarkdown(explainSession(), { anchors: false })]) {
			assert.match(doc, /### Novice\n\nWhat is a container\?/);
			assert.match(doc, /### Novice's summary\n\nA container builds my objects for me\./);
		}
	});
});
