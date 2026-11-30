/// <reference types="@vitest/browser/providers/playwright" />
import { readFileSync } from "node:fs";

import type { BrowserCommand } from "vitest/node";
import { configDefaults, defineConfig } from "vitest/config";

/**
 * Three projects: `unit` (Node: `src/**\/*.test.ts`; the wrappers' tests pick jsdom in their first line), `browser`
 * (`*.browser.test.ts` in Chromium) and, with `--mode parity` (`pnpm test:parity`), `parity` (`*.parity.browser.test.ts`
 * in Chromium, Firefox and WebKit; `RUPA_PARITY_BROWSER=<engine>` runs one). Coverage: 100 % of the lines and branches
 * of `src/**`, measured with v8 across `unit` and `browser` (Firefox and WebKit have no v8, so a parity run has none).
 * The tests run the `"development"` build's code: `RUPA_DEV` is `true`; `RUPA_VERSION` is the package's. `RUPA_FUZZ`
 * gives the fuzz another seed or more runs (`RUPA_FUZZ_SEED`, `RUPA_FUZZ_RUNS`).
 */
const BROWSER_TESTS = "src/**/*.browser.test.ts";
const PARITY_TESTS = "src/**/*.parity.browser.test.ts";
const ENGINES = ["chromium", "firefox", "webkit"] as const;

const version = (JSON.parse(readFileSync(new URL("package.json", import.meta.url), "utf8")) as { version: string })
	.version;
const fuzz = { seed: process.env.RUPA_FUZZ_SEED ?? "", runs: process.env.RUPA_FUZZ_RUNS ?? "" };

/** The engines of a parity run: all three, or the one `RUPA_PARITY_BROWSER` names. */
function parityEngines(): (typeof ENGINES)[number][] {
	const only = process.env.RUPA_PARITY_BROWSER;
	if (only === undefined || only === "") return [...ENGINES];
	const engine = ENGINES.find((name) => name === only);
	if (engine === undefined) throw new Error(`RUPA_PARITY_BROWSER must be one of ${ENGINES.join(", ")}, got "${only}"`);
	return [engine];
}

/** `commands.emulateReducedMotion(on)`: Playwright's `page.emulateMedia({ reducedMotion })` for the test's page. */
const emulateReducedMotion: BrowserCommand<[on: boolean]> = async (context, on) => {
	if (context.provider.name !== "playwright") throw new Error("emulateReducedMotion needs the playwright provider");
	await context.page.emulateMedia({ reducedMotion: on ? "reduce" : "no-preference" });
};

/** `commands.parkPointer()`: the real pointer moved outside the page, before each browser test (`vitest.setup.ts`). */
const parkPointer: BrowserCommand<[]> = async (context) => {
	if (context.provider.name !== "playwright") throw new Error("parkPointer needs the playwright provider");
	await context.page.mouse.move(-1, -1);
};

/** What each page asked the network for (its frames included), from Playwright's `request` event. */
const logs = new WeakMap<object, { url: string; frame: object }[]>();

/**
 * `commands.requests()`: every URL the calling test's frame has asked the network for since the last call (Playwright's
 * `request` event: before DNS, so a request to a host that never resolves counts too; another test file's frame on the
 * same page is left out). The `/file` tests read it: the sanitised CSS and markup must ask for nothing.
 */
const requests: BrowserCommand<[]> = async (context) => {
	if (context.provider.name !== "playwright") throw new Error("requests needs the playwright provider");
	const page = context.page;
	const frame = await context.frame();
	let log = logs.get(page);
	if (!log) {
		const seen: { url: string; frame: object }[] = (log = []);
		logs.set(page, seen);
		page.on("request", (request) => seen.push({ url: request.url(), frame: request.frame() }));
	}
	const mine = log.filter((each) => each.frame === frame).map((each) => each.url);
	// Taken out in place: the listener keeps pushing to this array.
	for (let i = log.length; i--;) if (log[i]!.frame === frame) log.splice(i, 1);
	return mine;
};

/** The browser projects' setup file: the real pointer parked outside the page before each test. */
const SETUP = ["./vitest.setup.ts"];

export default defineConfig(({ mode }) => {
	const parity = mode === "parity";
	return {
		define: { RUPA_DEV: "true", RUPA_VERSION: JSON.stringify(version), RUPA_FUZZ: JSON.stringify(fuzz) },
		optimizeDeps: { include: ["fast-check", "react", "react-dom", "react-dom/client"] },
		test: {
			maxWorkers: "25%",
			coverage: {
				enabled: !parity,
				provider: "v8",
				include: ["src/**/*.ts"],
				exclude: ["src/**/*.test.ts", "src/snippet.ts", "src/index.ts", "src/**/*.fixture.ts"],
				thresholds: { lines: 100, branches: 100 },
			},
			projects: [
				{
					extends: true,
					test: {
						name: "unit",
						environment: "node",
						include: ["src/**/*.test.ts"],
						exclude: [...configDefaults.exclude, BROWSER_TESTS],
					},
				},
				{
					extends: true,
					test: {
						name: "browser",
						include: [BROWSER_TESTS],
						exclude: [...configDefaults.exclude, PARITY_TESTS],
						setupFiles: SETUP,
						browser: {
							enabled: true,
							provider: "playwright",
							headless: true,
							instances: [{ browser: "chromium" }],
							commands: { parkPointer, requests },
						},
					},
				},
				...(parity
					? [
							{
								extends: true,
								test: {
									name: "parity",
									testTimeout: 15_000,
									hookTimeout: 15_000,
									include: [PARITY_TESTS],
									setupFiles: SETUP,
									browser: {
										enabled: true,
										provider: "playwright" as const,
										headless: true,
										instances: parityEngines().map((browser) => ({ browser })),
										commands: { emulateReducedMotion, parkPointer, requests },
									},
								},
							},
						]
					: []),
			],
		},
	};
});
