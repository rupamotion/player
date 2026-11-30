// The file fuzz (random bytes, truncated files, random JSON / data: always `error`, never an
// exception) and the sanitiser's, one model for Chromium (`src/file-fuzz.browser.test.ts`, a normal `test`)
// and the three engines (`src/file-fuzz.parity.browser.test.ts`, `test:parity`, more runs). Five properties, each over
// seeded random cases:
//
// - random bytes (some behind a gzip header) given to `loadFile`;
// - a valid file's bytes cut short at a random length, or one of its bytes changed;
// - valid gzip of random JSON;
// - a valid file with random fields replaced (any value, or strings of the corpus's pieces), loaded as bytes or as an
//   object, then mounted with a random markup choice;
// - random markup and CSS strings of the corpus's pieces (`xssFile`'s, a payload a line) and the parser's own characters, as
//   a file's markup and CSS, mounted.
//
// After each case: the promise resolved (never rejected) to `{ error }` with a known code, or to `{ file }` /
// `{ player }`; nothing thrown, no `error` or `unhandledrejection` event in the page; a mounted player's root and sheets
// hold nothing the rules refuse (`leaks`), its every element poked (style read, events sent) runs no payload
// (`__xss`), the page around it looks as it did (`pageLook`), no request went to a host the rules refuse (`blocked`,
// Playwright's `requests`), and `destroy` takes back every sheet. Seeded: `RUPA_FUZZ_SEED` / `RUPA_FUZZ_RUNS` run
// another seed or more runs; a failure names its seed.
import { commands } from "@vitest/browser/context";
import fc from "fast-check";
import { expect } from "vitest";

import { loadFile, mountFile } from "../src/file";
import type { FileErrorCode, LoadResult, MountFileResult, RupaFile } from "../src/file";
import { blocked, leaks, PAGE, pageLook, xssFile } from "../src/file/xss.fixture";

/** The corpus's markup and CSS payloads, one a line of its file (`xssFile`). */
const CORPUS = xssFile("0.0.1");
const XSS_MARKUP = CORPUS.html.split("\n");
const XSS_CSS = CORPUS.css.split("\n");

declare module "@vitest/browser/context" {
	interface BrowserCommands {
		/** What the page asked the network for since the last call (`vitest.config.ts`). */
		requests: () => Promise<string[]>;
	}
}

declare global {
	// The corpus's payloads push here when they run.
	var __xss: unknown[];
}

/** What a fuzz runs: the runs of each property and the seed (the environment's when set). */
export interface FileFuzzOptions {
	readonly runs: number;
	readonly seed: number;
}

const CODES: readonly FileErrorCode[] = [
	"unsupported",
	"network",
	"size",
	"integrity",
	"gzip",
	"json",
	"format",
	"version",
	"internal",
];

/** A valid file of root class `f` (small: its markup has an SVG, a picture, SMIL; its CSS the exporter's forms). */
const BASE: RupaFile = {
	format: "rupaplay",
	version: 1,
	player: "0.0.1",
	root: "f",
	classes: ["f", "f__box", "f__r"],
	html: `<div class="f" data-rupa><p class="f__box" style="color: rgb(1, 2, 3)">f</p><svg viewBox="0 0 10 10"><rect class="f__r" id="f--r" width="10" height="10" fill="url(#f--g)"><set attributeName="opacity" to="0.5" begin="0s"/></rect><image href="data:image/png;base64,AA"/></svg></div>`,
	css: `@property --rp-fz { syntax: "<number>"; inherits: false; initial-value: 1 }
.f, .f :where(*) { box-sizing: border-box }
.f__box { color: rgb(1, 2, 3); background: url(data:image/png;base64,AA) }
:where(.f[data-rupa-state="a"]) .f__box { animation: f-a 1s both }
@keyframes f-a { from { opacity: 0 } }
@media (prefers-reduced-motion: reduce) { .f, .f * { animation: none } }`,
	fonts: [],
	data: {
		v: 1,
		r: "f",
		e: "a",
		w: 0,
		m: 1,
		s: [["a", 1000, 0, [["a", 0]], 1000]],
		t: [["click", ".f__box", "a", 1]],
		p: [],
	},
};

/** The parser's own characters and words, beside the corpus's pieces. */
const SYNTAX = [
	"<",
	">",
	"</",
	"/>",
	'"',
	"'",
	"=",
	"{",
	"}",
	";",
	":",
	"(",
	")",
	"\\",
	"&",
	"&lt;",
	"<!--",
	"-->",
	"<![CDATA[",
	"]]>",
	"\u0000",
	"\n",
	" ",
	"@media all{",
	"@keyframes f-x{from{",
	"@property --brand{syntax:'<length>';inherits:false;initial-value:0px}",
	"url(",
	"https://e.invalid/fz.png",
	"var(--z,)",
	"\\75 rl(",
	".f ",
	".f__box",
	"body",
	"~",
	"+",
	",",
	"<svg>",
	"</svg>",
	"<math>",
	"<style>",
	"</style>",
	"<set href=#page-rect attributeName=fill to=red fill=freeze />",
	'<p class="f__box" id="f--x" style="background:url(https://e.invalid/fz2.png) var(--z,)">',
	"<img src=x onerror=__xss.push('fz')>",
	"javascript:__xss.push('fz2')",
];

/** A string of `pieces` (and random text). */
const piecesOf = (pieces: readonly string[]) =>
	fc
		.array(fc.oneof({ weight: 4, arbitrary: fc.constantFrom(...pieces) }, fc.string({ maxLength: 8 })), {
			maxLength: 24,
		})
		.map((parts) => parts.join(""));

/** Gzip of `x` (a string, or JSON). */
const gzip = (x: unknown): Promise<Uint8Array> =>
	new Response(
		new Blob([typeof x == "string" ? x : JSON.stringify(x)]).stream().pipeThrough(new CompressionStream("gzip")),
	)
		.arrayBuffer()
		.then((buffer) => new Uint8Array(buffer));

const frame = (): Promise<void> => new Promise((resolve) => requestAnimationFrame(() => resolve()));

/** What the page reported (an error, an unhandled rejection) since the fuzz began. */
const reported: string[] = [];
const report = (event: Event) =>
	reported.push(
		`${event.type}: ${String((event as ErrorEvent).error ?? (event as PromiseRejectionEvent).reason ?? event)}`,
	);

/** `result` a `{ error }` with a known code, or the other side (`ok`). */
const settled = (result: LoadResult | MountFileResult, ok: "file" | "player"): void => {
	if (result.error) {
		expect(CODES).toContain(result.error.code);
		expect(result.error.message).toMatch(/^@rupamotion\/player: /);
	} else expect(result[ok as keyof typeof result]).toBeDefined();
};

/** `src` mounted on a container in a page (`PAGE`): every invariant of the module's comment. */
async function mounts(src: RupaFile | Uint8Array, markup: "auto" | "keep" | "replace", seed: number): Promise<void> {
	globalThis.__xss = [];
	document.body.insertAdjacentHTML("beforeend", PAGE);
	const root = document.body.appendChild(document.createElement("div"));
	const look = pageLook(root);
	const before = document.adoptedStyleSheets.length;
	const result = await mountFile(root, src as Uint8Array<ArrayBuffer>, { markup, cloak: true });
	settled(result, "player");
	if (result.player) {
		const el = result.player.root;
		expect(leaks(el, document.adoptedStyleSheets.slice(before), "f"), `seed ${seed}`).toEqual([]);
		for (const node of [el, ...el.querySelectorAll("*")]) {
			void getComputedStyle(node).backgroundImage;
			for (const type of ["click", "mouseover", "focus", "load", "error"]) node.dispatchEvent(new Event(type));
		}
		await frame();
		expect(pageLook(root), `seed ${seed}`).toEqual(look);
		result.player.destroy();
	}
	expect(document.adoptedStyleSheets.length).toBe(before);
	expect(root.getAttribute("style") ?? "").toBe("");
	expect(globalThis.__xss, `seed ${seed}`).toEqual([]);
	expect(blocked(await commands.requests()), `seed ${seed}`).toEqual([]);
	document.body.replaceChildren();
}

/** The seed and the runs: the options', or the environment's (`RUPA_FUZZ_SEED`, `RUPA_FUZZ_RUNS`). */
const settings = (options: FileFuzzOptions) => ({
	seed: Number(RUPA_FUZZ.seed || options.seed),
	runs: Number(RUPA_FUZZ.runs || options.runs),
});

/** The fuzz: each property `runs` times from `seed`. */
export async function fileFuzz(options: FileFuzzOptions): Promise<void> {
	const { seed, runs } = settings(options);
	const params = { seed, numRuns: runs, endOnFailure: true };
	addEventListener("error", report);
	addEventListener("unhandledrejection", report);
	await commands.requests();
	try {
		const good = await gzip(BASE);
		const corpus = await gzip(xssFile("0.0.1"));
		// Random bytes, some behind a gzip header.
		await fc.assert(
			fc.asyncProperty(fc.uint8Array({ maxLength: 400 }), fc.boolean(), async (bytes, header) => {
				const src = header ? new Uint8Array([0x1f, 0x8b, 8, 0, 0, 0, 0, 0, 0, 3, ...bytes]) : bytes;
				settled(await loadFile(src), "file");
			}),
			params,
		);
		// A valid file cut short, or a byte of it changed.
		await fc.assert(
			fc.asyncProperty(
				fc.constantFrom(good, corpus),
				fc.nat(),
				fc.option(fc.integer({ min: 0, max: 255 })),
				async (bytes, at, value) => {
					const src = bytes.slice(0, value == null ? at % bytes.length : bytes.length);
					if (value != null) src[at % src.length] = value;
					const result = await loadFile(src);
					settled(result, "file");
					if (value == null) expect(result.error).toBeDefined();
				},
			),
			params,
		);
		// Valid gzip of random JSON.
		await fc.assert(
			fc.asyncProperty(fc.jsonValue(), async (x) => settled(await loadFile(await gzip(x)), "file")),
			params,
		);
		// A valid file with random fields: loaded as bytes or an object, mounted.
		const fields = ["format", "version", "player", "root", "classes", "html", "css", "fonts", "data"] as const;
		await fc.assert(
			fc.asyncProperty(
				fc.dictionary(
					fc.constantFrom(...fields),
					fc.oneof(
						fc.anything(),
						piecesOf([...SYNTAX, ...XSS_MARKUP, ...XSS_CSS]),
						fc.constantFrom("f", "x", ["f"], 1),
					),
					{ maxKeys: 3 },
				),
				fc.boolean(),
				fc.constantFrom<"auto" | "keep" | "replace">("auto", "keep", "replace"),
				async (over, bytes, markup) => {
					const file = { ...BASE, ...over } as RupaFile;
					await mounts(bytes ? await gzip(file) : file, markup, seed);
				},
			),
			params,
		);
		// Random markup and CSS of the corpus's pieces.
		await fc.assert(
			fc.asyncProperty(piecesOf([...SYNTAX, ...XSS_MARKUP]), piecesOf([...SYNTAX, ...XSS_CSS]), async (html, css) => {
				await mounts(
					{ ...BASE, html: `<div class="f" data-rupa>${html}</div>`, css: `${BASE.css}\n${css}` },
					"replace",
					seed,
				);
			}),
			params,
		);
		await frame();
		expect(reported).toEqual([]);
	} finally {
		removeEventListener("error", report);
		removeEventListener("unhandledrejection", report);
	}
}
