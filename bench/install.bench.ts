// `pnpm bench`: how long `mountFile` blocks the page while it installs a large `.rupaplay` file, in Chromium, with the
// built `dist/file.js` (what npm and the CDN serve). Each size is installed once to warm up, then `RUNS` times; every
// run's longest main-thread task and whole load go to `bench/results.json`, which `scripts/bench-table.mjs` turns into
// the table (the medians, the browser, the machine, the commit and the date). It only measures: a crash or a failed
// install fails it, a slow run does not.
import { commands } from "@vitest/browser/context";
import { it } from "vitest";

import type * as File from "../src/file";
import { measureInstall } from "../test/large-file";

/** The files measured: elements, CSS rules (20,000 is the most a file may hold). */
const SIZES: readonly (readonly [elements: number, rules: number])[] = [
	[500, 2000],
	[1000, 4000],
	[2000, 8000],
	[5000, 20_000],
];

/** The runs of each size after its warm-up (the table shows their median). */
const RUNS = 7;

it("installs large .rupaplay files", async () => {
	const { mountFile } = (await import(
		/* @vite-ignore */ new URL("../dist/file.js", import.meta.url).href
	)) as typeof File;
	const files = [];
	for (const [elements, rules] of SIZES) {
		await measureInstall(mountFile, elements, rules);
		const longest: number[] = [];
		const load: number[] = [];
		for (let run = 0; run < RUNS; run++) {
			const measured = await measureInstall(mountFile, elements, rules);
			longest.push(measured.longest);
			load.push(measured.total);
		}
		files.push({ elements, rules, longest, load });
		const ms = (values: number[]) => values.map((value) => value.toFixed(1)).join(", ");
		console.log(`${elements} elements, ${rules} rules: longest task ${ms(longest)} ms; load ${ms(load)} ms`);
	}
	const results = { browser: navigator.userAgent, date: new Date().toISOString(), runs: RUNS, files };
	await commands.writeFile("bench/results.json", `${JSON.stringify(results, null, "\t")}\n`);
});
