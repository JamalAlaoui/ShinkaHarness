"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ResolvedChunk } from "@/src/core";
import { useServerEvent, useServerResync } from "@/components/server-events";

/**
 * The learner's chunk library (Shinka, docs/shinka-vision.md §6), read
 * through GET /api/chunks and refreshed on chunks-changed. The Chunks view,
 * the in-lesson "builds on" handles and the practice picker share it.
 *
 * A failed read keeps the last good library (undefined before the first).
 */
export function useChunkLibrary(enabled = true) {
	const [chunks, setChunks] = useState<ResolvedChunk[]>();
	const [failure, setFailure] = useState("");
	const version = useRef(0);

	const read = useCallback(async () => {
		const current = ++version.current;
		try {
			const response = await fetch("/api/chunks", { cache: "no-store" });
			if (!response.ok) throw new Error("Could not read your chunks.");
			const body = (await response.json()) as { chunks?: ResolvedChunk[] };
			if (current === version.current) setChunks(body.chunks ?? []);
		} catch {
			// Keep the last good library.
		}
	}, []);

	useEffect(() => {
		if (!enabled) return;
		void read();
		return () => { version.current++; };
	}, [enabled, read]);
	useServerEvent("chunks-changed", () => { if (enabled) void read(); });
	// Session titles and graph down-links move with chats and extraction.
	useServerEvent("chats-changed", () => { if (enabled) void read(); });
	useServerEvent("turn-settled", () => { if (enabled) void read(); });
	useServerResync(() => { if (enabled) void read(); });

	const byId = useMemo(() => new Map((chunks ?? []).map((c) => [c.id, c])), [chunks]);

	const edit = useCallback(async (id: string, sentence: string): Promise<boolean> => {
		const response = await fetch(`/api/chunks/${encodeURIComponent(id)}`, {
			method: "PATCH",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ sentence }),
		}).catch(() => null);
		if (!response?.ok) {
			setFailure("Could not save the sentence.");
			return false;
		}
		setFailure("");
		await read();
		return true;
	}, [read]);

	const remove = useCallback(async (id: string): Promise<boolean> => {
		const response = await fetch(`/api/chunks/${encodeURIComponent(id)}`, { method: "DELETE" }).catch(() => null);
		if (!response?.ok) {
			setFailure("Could not delete the chunk.");
			return false;
		}
		setFailure("");
		await read();
		return true;
	}, [read]);

	return { chunks, byId, failure, clearFailure: () => setFailure(""), edit, remove };
}
