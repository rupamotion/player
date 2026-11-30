// The table of `pnpm bench`: `node scripts/bench-table.mjs <results.json> [--readme <file>] [--summary <file>]`.
//
// It reads what `bench/install.bench.ts` measured and prints a Markdown table (per file: the median and the range of
// the longest main-thread task, the median of the whole load) and a line that says where it was measured (the Chromium
// version, the machine or the GitHub Actions runner image, the commit, the date, the runs).
//   --readme   replaces the block between `<!-- bench-table -->` and `<!-- /bench-table -->` in that file with the
//              table (the release does it to the README it packs, so each version's npm page carries its own numbers);
//              a file without exactly one such block fails, so the table is never silently dropped.
//   --summary  appends the table to that file (the release passes `$GITHUB_STEP_SUMMARY`).
// Results that are missing a size or hold a run that is not a number fail as well.
import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { arch, cpus, release, type } from "node:os";

const BLOCK = /<!-- bench-table -->\r?\n[\s\S]*?\r?\n<!-- \/bench-table -->/g;

const [input, ...args] = process.argv.slice(2);
const option = (name) => {
	const at = args.indexOf(name);
	if (at < 0) return undefined;
	const value = args[at + 1];
	if (value === undefined || value === "") throw new Error(`${name} needs a file`);
	return value;
};
if (input === undefined)
	throw new Error("usage: node scripts/bench-table.mjs <results.json> [--readme <file>] [--summary <file>]");

const results = JSON.parse(readFileSync(input, "utf8"));
const runs = (values) =>
	Array.isArray(values) &&
	values.length === results.runs &&
	values.every((value) => typeof value === "number" && Number.isFinite(value) && value >= 0);
if (
	!Number.isInteger(results.runs) ||
	results.runs < 1 ||
	!Array.isArray(results.files) ||
	results.files.length === 0 ||
	!results.files.every(
		(file) => Number.isInteger(file.elements) && Number.isInteger(file.rules) && runs(file.longest) && runs(file.load),
	) ||
	typeof results.browser !== "string" ||
	Number.isNaN(Date.parse(results.date))
) {
	throw new Error(`${input}: not the results of a whole bench run`);
}

/** The upper middle of the sorted runs: always a run that happened. */
const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
const count = (n) => n.toLocaleString("en-US");
/** A longest task: 0 means none reached 50 ms (the browser reports long tasks only). */
const task = (ms) => (ms === 0 ? "under 50" : String(Math.round(ms)));

const rows = results.files.map(({ elements, rules, longest, load }) => {
	const low = Math.min(...longest);
	const high = Math.max(...longest);
	const blocked = high === 0 ? "none over 50 ms" : `${task(median(longest))} ms (${task(low)} to ${task(high)} ms)`;
	return `| ${count(elements)} elements, ${count(rules)} CSS rules | ${blocked} | ${Math.round(median(load))} ms |`;
});

const browser = /Chrome\/([\d.]+)/.exec(results.browser);
const env = process.env;
const machine =
	env.GITHUB_ACTIONS === "true"
		? `GitHub Actions (${[
				env.ImageOS ?? env.RUNNER_OS,
				env.ImageVersion && `image ${env.ImageVersion}`,
				env.RUNNER_ARCH,
			]
				.filter(Boolean)
				.join(", ")})`
		: `${type()} ${release()} ${arch()} (${cpus()[0]?.model.trim() ?? "unknown processor"})`;
const head = () => {
	try {
		return execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
	} catch {
		return "";
	}
};
const commit = (env.GITHUB_SHA || head()).slice(0, 7);
const where = [
	`Measured in ${browser === null ? results.browser : `Chromium ${browser[1]}`} on ${machine}`,
	...(commit === "" ? [] : [`commit ${commit}`]),
	results.date.slice(0, 10),
].join(", ");

const table = [
	"| File | Longest task, median (range) | Load, median |",
	"| --- | --- | --- |",
	...rows,
	"",
	`${where}: each file installed ${results.runs} times after a warm-up, with \`mountFile\` of \`dist/file.js\`; a task ` +
		"under 50 ms is not a long task.",
].join("\n");

const readme = option("--readme");
if (readme !== undefined) {
	const text = readFileSync(readme, "utf8");
	const blocks = text.match(BLOCK)?.length ?? 0;
	if (blocks !== 1) throw new Error(`${readme}: ${blocks} <!-- bench-table --> blocks, not one`);
	writeFileSync(
		readme,
		text.replace(BLOCK, () => table),
	);
}
const summary = option("--summary");
if (summary !== undefined) appendFileSync(summary, `## Large animations\n\n${table}\n`);
console.log(table);
