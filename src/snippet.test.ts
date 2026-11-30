// The committed inline copy the export pastes: fresh, within its size, no syntax above the
// target, and the dist build. Runs in Node.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { gzipSync } from "node:zlib";

import { transformSync } from "esbuild";
import { describe, expect, it, vi } from "vitest";

import {
	distFiles,
	ENTRIES,
	inlineCode,
	PLAYER_TARGET,
	playerVersion,
	releaseVersion,
	SNIPPET_FILE,
	snippetSource,
} from "../scripts/build";
import { MAX_FILE, MAX_JSON } from "./file/load";
import { PLAYER_ELEMENT_PATH, PLAYER_FILE_LIMITS, PLAYER_SNIPPET, PLAYER_VERSION } from "./snippet";

// The tests bundle the entries with esbuild (`distFiles`, `inlineCode`): under `pnpm check`, every package at once, one
// went past vitest's 5 s Sizes are bytes, never a time.
vi.setConfig({ testTimeout: 30_000 });

/**
 * The most the core may weigh gzipped (level 9), in bytes. It started at 3 KB (3072). Fixes for edge cases and the real
 * environments measured 3315 with every saving applied, so (robustness first, over size) the limit was that size
 * rounded up to a multiple of 128 (3328). Later hardening (the animations it owns, its root's own timeline, a destroy
 * from a listener, SMIL written once, a queued `play(state)` still set by a destroy) measured 3410 after their savings,
 * so the limit became that size rounded up to a multiple of 16, at most 3456. The run back ended on the clock too
 * (Chromium's `finished` that never settled left a hover state on) measured 3437, rounded up to a multiple of 16 the
 * same way.
 * Never raised otherwise.
 */
const CORE_BUDGET = 3440;

describe("the inline copy", () => {
	it("is the core built now (run build:snippet after changing the core)", () => {
		const rebuilt = snippetSource(inlineCode(), playerVersion());
		expect(
			readFileSync(SNIPPET_FILE, "utf8"),
			"src/snippet.ts is stale: run pnpm build:snippet",
		).toBe(rebuilt);
	});

	it("names the package's version", () => {
		expect(PLAYER_VERSION).toBe(playerVersion());
		expect(PLAYER_VERSION).toMatch(/^\d+\.\d+\.\d+/);
	});

	it("builds with the version's release part only, so a release candidate weighs what its release does", () => {
		expect(releaseVersion("0.1.0-rc.1")).toBe("0.1.0");
		expect(releaseVersion("1.2.3")).toBe("1.2.3");
		expect(releaseVersion(playerVersion())).toMatch(/^\d+\.\d+\.\d+$/);
	});

	it(`weighs at most ${CORE_BUDGET} bytes gzipped`, () => {
		const size = gzipSync(PLAYER_SNIPPET, { level: 9 }).length;
		console.info(`PLAYER-SNIPPET-GZIP ${size}`);
		expect(CORE_BUDGET).toBe(3440);
		expect(size).toBeLessThanOrEqual(CORE_BUDGET);
	});

	it(`uses no syntax above ${PLAYER_TARGET}: esbuild lowers nothing for it`, () => {
		const statement = `(${PLAYER_SNIPPET})({},1);`;
		const at = (target: string) => transformSync(statement, { target, minifyWhitespace: true }).code;
		expect(at(PLAYER_TARGET)).toBe(at("esnext"));
		// The check bites: a newer syntax is lowered for the target.
		const newer = "a.b??=c;";
		expect(transformSync(newer, { target: PLAYER_TARGET, minifyWhitespace: true }).code).not.toBe(
			transformSync(newer, { target: "esnext", minifyWhitespace: true }).code,
		);
	});

	it("carries no dev warning: the build drops every one with its text", () => {
		expect(PLAYER_SNIPPET).not.toMatch(/console|warn|@rupamotion\/player:|ignored|RUPA_DEV/);
		// The check bites: the same source built as the "development" build keeps them.
		const dev = distFiles().find((file) => file.path === "dist/index.dev.js")!.text;
		expect(dev).toMatch(/console\.warn/);
		expect(dev).toContain("@rupamotion/player: ");
		expect(dev).toContain("mount without a table");
	});

	it("is one expression: no import, export or global of its own", () => {
		expect(PLAYER_SNIPPET.startsWith("(()=>{")).toBe(true);
		expect(PLAYER_SNIPPET.endsWith("})()")).toBe(true);
		expect(PLAYER_SNIPPET).not.toMatch(/\bimport\b|\bexport\b/);
		const inline = new Function(`"use strict";return (${PLAYER_SNIPPET});`)() as unknown;
		expect(typeof inline).toBe("function");
	});
});

/**
 * The most `/file` may weigh gzipped (level 9) beyond the core, in bytes. Its bundle holds no core: it imports it from
 * `./index.js`. It started at 4 KB (4096); the sanitiser, the CSS install, the
 * `FontFace`s, the limits and Trusted Types measured 4530, so the limit became that size rounded up to a multiple of
 * 128, as for the core (robustness first, over size): 4608. Later hardening (a cloak kept for the last load, options
 * read in the load, an integrity on a file loaded, the selector bound) measured 4719 after their savings, so the limit
 * became that size rounded up to a multiple of 16, at most 4736. Never raised otherwise.
 */
const FILE_BUDGET = 4720;

/**
 * The most `/element` and `/react` may weigh gzipped (level 9) beyond the entries they import (the core, `/file`,
 * React), in bytes: 1 KB each to start with.
 */
const ELEMENT_BUDGET = 1024;
const REACT_BUDGET = 1232;

describe("the dist build", () => {
	it("writes each entry and its development build as ES modules, importable without a DOM", async () => {
		const files = distFiles();
		expect(files.map((file) => file.path)).toEqual([
			"dist/index.js",
			"dist/index.dev.js",
			"dist/file.js",
			"dist/file.dev.js",
			"dist/element.js",
			"dist/element.dev.js",
			"dist/react.js",
			"dist/react.dev.js",
		]);
		const manifest = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
			exports: Record<string, Record<string, string>>;
			sideEffects: unknown;
			peerDependencies: unknown;
			peerDependenciesMeta: unknown;
		};
		expect(manifest.exports["."]).toEqual({
			types: "./src/index.ts",
			development: "./dist/index.dev.js",
			default: "./dist/index.js",
		});
		for (const name of ["file", "element", "react"]) {
			expect(manifest.exports[`./${name}`]).toEqual({
				types: `./src/${name}.ts`,
				development: `./dist/${name}.dev.js`,
				default: `./dist/${name}.js`,
			});
		}
		// Only /element has effects (it defines <rupa-player> and mounts the page's roots when imported).
		expect(manifest.sideEffects).toEqual(["./dist/element.js", "./dist/element.dev.js"]);
		// React >= 18, optional: a page without React never needs it.
		expect(manifest.peerDependencies).toEqual({ react: ">=18" });
		expect(manifest.peerDependenciesMeta).toEqual({ react: { optional: true } });
		// Only the development builds warn.
		const text = (path: string) => files.find((file) => file.path === path)!.text;
		expect(text("dist/index.js")).not.toMatch(/console/);
		expect(text("dist/file.js")).not.toMatch(/console/);
		expect(text("dist/index.dev.js")).toMatch(/console\.warn/);
		expect(text("dist/file.dev.js")).toMatch(/console\.warn/);
		// `/react`'s warnings and its log of what a component's guard caught: the development build's only.
		expect(text("dist/element.js")).not.toMatch(/console/);
		expect(text("dist/react.js")).not.toMatch(/console|@rupamotion\/player:/);
		expect(text("dist/react.dev.js")).toMatch(/console\.warn/);
		expect(text("dist/react.dev.js")).toMatch(/console\.error/);
		// Under the package's node_modules, so `react` (the React entry's import) resolves from there.
		const modules = fileURLToPath(new URL("../node_modules/.cache/", import.meta.url));
		mkdirSync(modules, { recursive: true });
		const dir = mkdtempSync(join(modules, "rupa-player-dist-"));
		try {
			writeFileSync(join(dir, "package.json"), '{"type":"module"}');
			for (const file of files) writeFileSync(join(dir, file.path.slice("dist/".length)), file.text);
			const exports: Record<string, string[]> = {};
			for (const file of files) {
				const module = (await import(/* @vite-ignore */ pathToFileURL(join(dir, file.path.slice(5))).href)) as Record<
					string,
					unknown
				>;
				exports[file.path] = Object.keys(module);
				// A function, or a component React renders (`forwardRef` keeps the function as `render`).
				for (const value of Object.values(module)) {
					expect(typeof value === "function" || typeof (value as { render?: unknown }).render === "function").toBe(
						true,
					);
				}
			}
			expect(exports).toEqual({
				"dist/index.js": ["mount"],
				"dist/index.dev.js": ["mount"],
				"dist/file.js": ["loadFile", "mountFile"],
				"dist/file.dev.js": ["loadFile", "mountFile"],
				// <rupa-player> and the auto mount are its effect, run in Node without a DOM: nothing thrown.
				"dist/element.js": [],
				"dist/element.dev.js": [],
				"dist/react.js": ["RupaPlayer", "usePlayerState", "useRupaPlayer"],
				"dist/react.dev.js": ["RupaPlayer", "usePlayerState", "useRupaPlayer"],
			});
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it("imports the core into /file from the core's build of the same condition, never bundling it again", () => {
		const text = (path: string) => distFiles().find((file) => file.path === path)!.text;
		const imports = (path: string) => text(path).match(/(?:from|import)\s*\(?\s*"[^"]*"/g);
		expect(imports("dist/file.js")).toEqual(['from"./index.js"']);
		expect(imports("dist/file.dev.js")).toEqual(['from"./index.dev.js"']);
		// The core's own code (its state attribute, its clock) is not in it.
		for (const path of ["dist/file.js", "dist/file.dev.js"]) {
			expect(text(path)).not.toMatch(/data-rupa-state|data-rupa-wait|getAnimations/);
		}
	});

	it("imports into /element and /react the core and /file of the same condition, and React as the page's", () => {
		const text = (path: string) => distFiles().find((file) => file.path === path)!.text;
		// Every import: `from"…"`, a bare `import"…"` and an `import("…")`.
		const imports = (path: string) => [...new Set(text(path).match(/(?:from|import)\s*\(?\s*"[^"]*"/g))].sort();
		expect(imports("dist/element.js")).toEqual(['from"./file.js"', 'from"./index.js"']);
		expect(imports("dist/element.dev.js")).toEqual(['from"./file.dev.js"', 'from"./index.dev.js"']);
		expect(imports("dist/react.js")).toEqual(['from"./file.js"', 'from"./index.js"', 'from"react"']);
		expect(imports("dist/react.dev.js")).toEqual(['from"./file.dev.js"', 'from"./index.dev.js"', 'from"react"']);
		// Neither bundles the core or the loader again.
		for (const path of ["dist/element.js", "dist/react.js"]) {
			expect(text(path)).not.toMatch(/data-rupa-state|getAnimations|DecompressionStream|adoptedStyleSheets/);
		}
		// The React build is a client module (React Server Components): its first statement.
		expect(text("dist/react.js").startsWith('"use client";')).toBe(true);
		expect(text("dist/react.dev.js").startsWith('"use client";')).toBe(true);
		expect(text("dist/element.js")).not.toContain("use client");
	});

	it("builds /element at the path the export's CDN line names", () => {
		expect(PLAYER_ELEMENT_PATH).toBe("dist/element.js");
		expect(distFiles().map((file) => file.path)).toContain(PLAYER_ELEMENT_PATH);
		expect(ENTRIES.find((item) => item.out === PLAYER_ELEMENT_PATH)).toEqual({
			entry: "src/element.ts",
			out: PLAYER_ELEMENT_PATH,
			dev: false,
		});
	});

	it("tells the export the loader's limits (the writer warns past them)", () => {
		expect(PLAYER_FILE_LIMITS).toEqual({ download: MAX_FILE, unpacked: MAX_JSON });
	});

	for (const [name, budget] of [
		["element", ELEMENT_BUDGET],
		["react", REACT_BUDGET],
	] as const) {
		it(`weighs /${name} at most ${budget} bytes gzipped beyond what it imports`, () => {
			const size = gzipSync(distFiles().find((file) => file.path === `dist/${name}.js`)!.text, { level: 9 }).length;
			console.info(`PLAYER-${name.toUpperCase()}-GZIP ${size}`);
			// Raised only by a recorded decision: /react carries the ref and usePlayerState since 0.1.0.
			expect(budget).toBe(name === "react" ? 1232 : 1024);
			expect(size).toBeLessThanOrEqual(budget);
		});
	}

	it(`weighs /file at most ${FILE_BUDGET} bytes gzipped beyond the core`, () => {
		const size = gzipSync(distFiles().find((file) => file.path === "dist/file.js")!.text, { level: 9 }).length;
		console.info(`PLAYER-FILE-GZIP ${size}`);
		expect(FILE_BUDGET).toBe(4720);
		expect(size).toBeLessThanOrEqual(FILE_BUDGET);
	});
});
