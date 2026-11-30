// The player's build: esbuild with fixed options, so the same source always gives the same bytes.
//
// - `pnpm build` writes `dist/` (ES modules, one per entry, each also as the `"development"`
//   condition's `<entry>.dev.js`, the one with console warnings: `.` as `index.js`, `/file` as `file.js`,
//   `/element` as `element.js`, `/react` as `react.js`, which starts with `"use client"`). An entry other than `.`
//   imports the core from `./index.js` (`./index.dev.js`), and `/element` and `/react` import `/file` from `./file.js`,
//   as external imports, never bundling them again (one core per page, never twice its bytes); `react` stays the
//   page's own.
// - `pnpm build:snippet` writes `src/snippet.ts`, the committed inline copy the export compiler
//   pastes (`src/snippet.ts`): `src/inline.ts` bundled and minified into one classic-script expression, with
//   `PLAYER_VERSION` from `package.json`. Run it after changing the core; `src/snippet.test.ts` rebuilds it in memory and
//   fails while the committed copy is stale.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";

import { buildSync } from "esbuild";
import type { BuildOptions } from "esbuild";

import { MAX_FILE, MAX_JSON } from "../src/file/load";

const ROOT = new URL("../", import.meta.url);

/** The syntax the player's code may use: every browser the snippet runs in reads it. */
export const PLAYER_TARGET = "es2020";

/** The committed inline copy. */
export const SNIPPET_FILE = new URL("src/snippet.ts", ROOT);

/**
 * The short name of each internal field (a property whose name ends in `_`): the sources use readable names, every
 * build writes these. Fixed here, not left to esbuild's choice, so each entry (built on its own) writes the same name
 * for the same field, and a build's bytes do not move when another field is added elsewhere. Two fields share a letter
 * only when no object holds both. A field ending in `_` that is missing here fails the build.
 */
const FIELDS: Record<string, string> = {
	// The core's resume point (`Snap`) and run back (`Rev`), `src/core/mount.ts`.
	state_: "s",
	time_: "e",
	poses_: "v",
	trigger_: "i",
	back_: "b",
	reversed_: "a",
	// The loader's byte count, `src/file/load.ts`.
	bytes_: "v",
	// What `/file` installed for one root class, `src/file/install.ts`.
	players_: "n",
	sheet_: "c",
	documentSheet_: "d",
	roots_: "a",
	faces_: "f",
	links_: "l",
	// One root's loads (`Host`, `src/element/host.ts`) and an element's (`Loads`, `src/element/define.ts`).
	player_: "p",
	flight_: "f",
	wanted_: "k",
	taken_: "c",
	deliver_: "d",
	queued_: "s",
	asked_: "r",
};

/** The options of every build: minified, no comments, UTF-8 as it is, the target, the internal fields shortened. */
const OPTIONS = {
	bundle: true,
	format: "esm",
	platform: "browser",
	minify: true,
	legalComments: "none",
	charset: "utf8",
	target: PLAYER_TARGET,
	write: false,
	mangleProps: /_$/,
} satisfies BuildOptions;

/**
 * The public entries and the file each is built to; `dev`: the `"development"` build, with the console warnings (the
 * global `RUPA_DEV`, `src/core/guard.ts`; `false` drops every warning and its text).
 */
export const ENTRIES = [
	{ entry: "src/index.ts", out: "dist/index.js", dev: false },
	{ entry: "src/index.ts", out: "dist/index.dev.js", dev: true },
	{ entry: "src/file.ts", out: "dist/file.js", dev: false },
	{ entry: "src/file.ts", out: "dist/file.dev.js", dev: true },
	{ entry: "src/element.ts", out: "dist/element.js", dev: false },
	{ entry: "src/element.ts", out: "dist/element.dev.js", dev: true },
	{ entry: "src/react.ts", out: "dist/react.js", dev: false },
	{ entry: "src/react.ts", out: "dist/react.dev.js", dev: true },
] as const;

/** The core's entry: another entry imports it as `./index`, kept external (`ENTRIES`). */
const CORE = "src/index.ts";

/**
 * The entries another one imports, kept external: the import (`./<name>` from `src/`, `../<name>` from a folder under
 * it) is written as the dist file of the same condition. An entry never imports itself.
 */
const SHARED = [
	{ name: "index", entry: CORE },
	{ name: "file", entry: "src/file.ts" },
] as const;

/** The build of `/element` the export's CDN line names (`PLAYER_ELEMENT_PATH` in `src/snippet.ts`). */
const ELEMENT_OUT = "dist/element.js";

/** The React entry: its build starts with `"use client"` (a client module for React Server Components). */
const REACT_ENTRY = "src/react.ts";

/** The entry of the inline copy (`inlineCode`). */
export const INLINE_ENTRY = "src/inline.ts";

/** The version in `package.json`: `PLAYER_VERSION`. */
export function playerVersion(): string {
	return (JSON.parse(readFileSync(new URL("package.json", ROOT), "utf8")) as { version: string }).version;
}

/**
 * `version` without its prerelease part (`0.1.0-rc.1` → `0.1.0`): the build's `RUPA_VERSION`. `/file` compares a file's
 * `player` with it with any prerelease ignored, so a release candidate's suffix would only add bytes to the built
 * `/file` and move its size between candidates; `PLAYER_VERSION` (the CDN line) keeps the whole version.
 */
export const releaseVersion = (version: string): string => version.split("-")[0]!;

/**
 * `entry` bundled; `inline`: the inline copy, whose bundle holds the core itself. Another public entry imports the core
 * (and `/element` and `/react` import `/file`) as its own module (`SHARED`): kept external and pointed at its build of
 * the same condition, `./index.js` or `./index.dev.js`, so a page runs one core. `react` is the page's.
 */
function bundle(entry: string, dev = false, inline = false): string {
	const core = entry === CORE || inline;
	const shared = SHARED.filter((item) => item.entry !== entry);
	const result = buildSync({
		...OPTIONS,
		entryPoints: [fileURLToPath(new URL(entry, ROOT))],
		define: { RUPA_DEV: String(dev), RUPA_VERSION: JSON.stringify(releaseVersion(playerVersion())) },
		external: core ? [] : [...shared.flatMap(({ name }) => [`./${name}`, `../${name}`]), "react"],
		...(entry === REACT_ENTRY ? { banner: { js: '"use client";' } } : {}),
		mangleCache: FIELDS,
	});
	const unnamed = Object.keys(result.mangleCache ?? {}).filter((field) => !(field in FIELDS));
	if (unnamed.length > 0) throw new Error(`No short name in FIELDS (scripts/build.ts) for ${unnamed.join(", ")}`);
	let text = result.outputFiles[0]!.text;
	if (core) return text;
	for (const { name } of shared) {
		const out = `"./${name}${dev ? ".dev" : ""}.js"`;
		text = text.replaceAll(`"./${name}"`, out).replaceAll(`"../${name}"`, out);
	}
	return text;
}

/**
 * The core as one classic-script expression (no `import`, no `export`, no global): the bundle of `src/inline.ts` in a
 * function that returns its `inline`. The export writes `(<it>)(<table>,1);`.
 */
export function inlineCode(): string {
	const module = bundle(INLINE_ENTRY, false, true);
	const end = /export\s*\{\s*([\w$]+) as inline\s*\};\s*$/.exec(module);
	if (end === null) throw new Error("The inline bundle does not end by exporting `inline`");
	return `(()=>{${module.slice(0, end.index)}return ${end[1]}})()`;
}

/** The text of `src/snippet.ts` for `code` and `version`. */
export function snippetSource(code: string, version: string): string {
	return [
		"// Generated by `pnpm build:snippet` (scripts/build.ts) from src/inline.ts: do not edit.",
		"",
		"// The table's and the file's types, from a module without DOM: the export compiler reads them here, so a package",
		"// without the DOM lib that type-checks the compiler never loads the core or `/file`.",
		'export type { PlayerData, PlayerState, RupaFile } from "./data";',
		"",
		"/** The player's version (`package.json`). */",
		`export const PLAYER_VERSION = ${JSON.stringify(version)};`,
		"",
		"/**",
		" * The file of `/element` in the package (its build, `dist/`): the export's CDN line loads",
		" * `https://cdn.jsdelivr.net/npm/@rupamotion/player@<PLAYER_VERSION>/<it>`.",
		" */",
		`export const PLAYER_ELEMENT_PATH = ${JSON.stringify(ELEMENT_OUT)};`,
		"",
		"/**",
		" * What the `/file` loader refuses: a download over `download` bytes, a file that unpacks to over",
		" * `unpacked` bytes. The `.rupaplay` writer warns when it writes one.",
		" */",
		`export const PLAYER_FILE_LIMITS = { download: ${MAX_FILE}, unpacked: ${MAX_JSON} } as const;`,
		"",
		"/**",
		" * The player's core as a classic-script expression: `(<it>)(<PlayerData>,1)` mounts every root of the",
		" * page; without `1` it returns `{ mount, setState }`.",
		" */",
		`export const PLAYER_SNIPPET = ${JSON.stringify(code)};`,
		"",
	].join("\n");
}

/** `dist/`: each public entry as a minified ES module. */
export function distFiles(): { readonly path: string; readonly text: string }[] {
	return ENTRIES.map(({ entry, out, dev }) => ({ path: out, text: bundle(entry, dev) }));
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
	if (process.argv.includes("--snippet")) {
		writeFileSync(SNIPPET_FILE, snippetSource(inlineCode(), playerVersion()));
	} else {
		for (const { path, text } of distFiles()) {
			const file = new URL(path, ROOT);
			mkdirSync(new URL(".", file), { recursive: true });
			writeFileSync(file, text);
		}
	}
}
