/**
 * The Apply default (Shinka, docs/shinka-vision.md §4): Settings → Agent →
 * "Apply by default" seeds the per-session Apply toggle at creation.
 */
import React from "react";
(globalThis as Record<string, unknown>).React = React;

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { applyDefaultEnabled, resolveSettings } from "../src/core/settings-resolution.ts";
import { sanitizeUserSettings } from "../src/core/settings.ts";
import { parseAgentSettingsBody } from "../src/server/settings-body.ts";
import { composeApplyDefault } from "../components/settings/agent-section.tsx";

describe("the Apply default setting", () => {
	it("absent = ON; read side lenient, write side strict; the compose helper writes the key", () => {
		assert.equal(applyDefaultEnabled(resolveSettings(null)), true);
		assert.equal(applyDefaultEnabled(resolveSettings({ agent: { apply: { defaultEnabled: false } } } as never)), false);
		assert.deepEqual(sanitizeUserSettings({ agent: { apply: { defaultEnabled: "no" } } })?.agent?.apply, undefined);
		const good = parseAgentSettingsBody({ apply: { defaultEnabled: false } });
		assert.equal(good.ok, true);
		assert.equal(parseAgentSettingsBody({ apply: { defaultEnabled: 1 } }).ok, false);
		assert.deepEqual(composeApplyDefault({ tools: { pdf: false } }, false), { tools: { pdf: false }, apply: { defaultEnabled: false } });
	});
});
