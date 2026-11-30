// The `.rupaplay` loader, in Node (which has `fetch`, `Response`,
// `DecompressionStream` and `crypto.subtle`): sources, size limits, integrity, gzip, JSON, validation, the errors. It
// never rejects (an unhandled rejection fails the run).
import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";

import { afterEach, describe, expect, it, vi } from "vitest";

import { loadFile, mountFile } from "../file";
import type { LoadResult, RupaFile } from "../file";
import { MAX_FILE, MAX_JSON, MAX_RULES } from "./load";

const VERSION = (RUPA_VERSION as string).split(".");

/** A valid file (`over`: fields replaced). */
const file = (over: Record<string, unknown> = {}): RupaFile =>
	({
		format: "rupaplay",
		version: 1,
		player: "0.0.1",
		root: "g",
		classes: ["g", "g__box"],
		html: '<div class="g" data-rupa><div class="g__box"></div></div>',
		css: ".g{color:red}",
		fonts: ["https://cdn.jsdelivr.net/fontsource/css/inter:vf@5.3.0/index.css"],
		data: { v: 1, r: "g", e: null, w: 0, m: 0, s: [], t: [], p: [] },
		...over,
	}) as RupaFile;

const gz = (x: unknown): Uint8Array<ArrayBuffer> =>
	Uint8Array.from(gzipSync(typeof x == "string" ? x : JSON.stringify(x)));

/** The error code and message of `result`, or the file. */
const outcome = (result: LoadResult) => (result.error ? [result.error.code, result.error.message] : result.file);

/** The error code of `result`. */
const code = (result: LoadResult) => result.error?.code;

/** A stream of `n` chunks of `size` zero bytes. */
const zeros = (n: number, size: number): ReadableStream<Uint8Array> => {
	const chunk = new Uint8Array(size);
	let i = 0;
	return new ReadableStream({
		pull(c) {
			if (i++ < n) c.enqueue(chunk);
			else c.close();
		},
	});
};

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe("loadFile's sources", () => {
	it("reads an ArrayBuffer, a view, a Blob, a Response and a file already loaded", async () => {
		const bytes = gz(file());
		for (const src of [bytes.buffer, bytes, new Blob([bytes]), new Response(bytes), file()]) {
			expect(await loadFile(src as ArrayBuffer)).toEqual({ file: file() });
		}
	});

	it("fetches a URL without credentials to another origin, and tells a failed or refused request", async () => {
		const fetch = vi.fn(() => Promise.resolve(new Response(gz(file()))));
		vi.stubGlobal("fetch", fetch);
		expect(await loadFile("/hero.rupaplay")).toEqual({ file: file() });
		expect(await loadFile(new URL("https://e.invalid/hero.rupaplay"))).toEqual({ file: file() });
		expect(fetch.mock.calls).toEqual([
			["/hero.rupaplay", { credentials: "same-origin" }],
			[new URL("https://e.invalid/hero.rupaplay"), { credentials: "same-origin" }],
		]);
		fetch.mockImplementation(() => Promise.resolve(new Response("", { status: 404 })));
		expect(outcome(await loadFile("/x"))).toEqual(["network", "@rupamotion/player: could not load (HTTP 404)"]);
		fetch.mockImplementation(() => Promise.reject(new TypeError("Failed to fetch")));
		expect(outcome(await loadFile("/x"))).toEqual(["network", "@rupamotion/player: could not load"]);
		// A body that fails while it streams.
		const failing = new ReadableStream({ pull: (c) => c.error(new Error("reset")) });
		expect(outcome(await loadFile(new Response(failing)))).toEqual(["network", "@rupamotion/player: could not load"]);
		// No body at all (a 204): nothing to unpack.
		expect(outcome(await loadFile(new Response(null, { status: 204 })))).toEqual([
			"gzip",
			"@rupamotion/player: not gzip, or truncated",
		]);
	});
});

describe("loadFile's limits", () => {
	it("refuses a download over 25 MB as it streams, and cancels it", async () => {
		let pulled = 0;
		const chunk = new Uint8Array(1 << 20);
		let canceled = false;
		const big = new ReadableStream<Uint8Array>({
			pull(c) {
				pulled++;
				c.enqueue(chunk);
			},
			cancel() {
				canceled = true;
			},
		});
		expect(outcome(await loadFile(new Response(big)))).toEqual(["size", "@rupamotion/player: over 25 MB"]);
		await new Promise((resolve) => setTimeout(resolve, 10));
		expect(canceled).toBe(true);
		expect(pulled).toBeLessThan(MAX_FILE / (1 << 20) + 4);
		// At the limit: read (and then not gzip).
		expect(code(await loadFile(new Response(zeros(25, 1 << 20))))).toBe("gzip");
	});

	it("refuses a file whose gzip trailer says over 50 MB before it unpacks, and a bomb that lies as it unpacks", async () => {
		const small = gz(file());
		const lying = small.slice();
		new DataView(lying.buffer).setUint32(lying.length - 4, MAX_JSON + 1, true);
		expect(outcome(await loadFile(lying))).toEqual(["size", "@rupamotion/player: over 50 MB"]);
		// 60 MB of zeros whose trailer says 1 KB: stopped by the count, past 50 MB.
		const bomb = Uint8Array.from(gzipSync(new Uint8Array(60 << 20), { level: 9 }));
		expect(bomb.length).toBeLessThan(MAX_FILE);
		new DataView(bomb.buffer).setUint32(bomb.length - 4, 1024, true);
		expect(outcome(await loadFile(bomb))).toEqual(["size", "@rupamotion/player: over 50 MB"]);
	});

	it("tells truncated, corrupt, non-gzip and non-JSON files apart", async () => {
		const good = gz(file());
		const gzip = ["gzip", "@rupamotion/player: not gzip, or truncated"];
		// Cut short: its last bytes read as a trailer (refused as over 50 MB, or as not gzip).
		expect(["size", "gzip"]).toContain(code(await loadFile(good.slice(0, good.length - 6))));
		// A gap with a whole trailer: the decoder fails.
		expect(outcome(await loadFile(new Uint8Array([...good.slice(0, 20), ...good.slice(-8)])))).toEqual(gzip);
		expect(outcome(await loadFile(good.slice(0, 10)))).toEqual(gzip);
		expect(outcome(await loadFile(new TextEncoder().encode(JSON.stringify(file()))))).toEqual(gzip);
		expect(outcome(await loadFile(new Uint8Array(0)))).toEqual(gzip);
		const corrupt = good.slice();
		corrupt[corrupt.length - 6]! ^= 0xff;
		expect(outcome(await loadFile(corrupt))).toEqual(gzip);
		const deflate = good.slice();
		deflate[1] = 0x9c;
		expect(outcome(await loadFile(deflate))).toEqual(gzip);
		expect(outcome(await loadFile(gz("{not json")))).toEqual(["json", "@rupamotion/player: not JSON"]);
		expect(outcome(await loadFile(gz("")))).toEqual(["json", "@rupamotion/player: not JSON"]);
	});
});

describe("loadFile's integrity", () => {
	const bytes = gz(file());
	const sha = `sha256-${createHash("sha256").update(bytes).digest("base64")}`;

	it("checks sha256 before it reads the file", async () => {
		expect(await loadFile(bytes, { integrity: sha })).toEqual({ file: file() });
		expect(await loadFile(bytes, { integrity: ` ${sha} ` })).toEqual({ file: file() });
		const other = `sha256-${createHash("sha256").update("x").digest("base64")}`;
		const mismatch = ["integrity", "@rupamotion/player: integrity mismatch"];
		expect(outcome(await loadFile(bytes, { integrity: other }))).toEqual(mismatch);
		// Checked first: a file that is not even gzip fails on its integrity.
		expect(outcome(await loadFile(new Uint8Array([1, 2, 3]), { integrity: sha }))).toEqual(mismatch);
		for (const integrity of ["", "sha256", "md5-AAAA", "sha256-!!", `${sha} sha256-AAAA`]) {
			expect(outcome(await loadFile(bytes, { integrity }))).toEqual([
				"integrity",
				"@rupamotion/player: malformed integrity",
			]);
		}
		// A digest that fails.
		vi.spyOn(crypto.subtle, "digest").mockReturnValueOnce(Promise.reject(new Error("x")));
		expect(outcome(await loadFile(bytes, { integrity: sha }))).toEqual(mismatch);
	});

	it("needs crypto.subtle (a secure context) only for an integrity", async () => {
		vi.stubGlobal("crypto", {});
		expect(outcome(await loadFile(bytes, { integrity: sha }))).toEqual([
			"unsupported",
			"@rupamotion/player: integrity needs https",
		]);
		expect(await loadFile(bytes)).toEqual({ file: file() });
	});
});

describe("loadFile's validation", () => {
	const bad = (what: string) => ["format", `@rupamotion/player: not a .rupaplay file (${what})`];

	it("checks the schema by hand", async () => {
		const cases: [Record<string, unknown> | unknown, unknown][] = [
			[null, bad("format")],
			[[], bad("format")],
			[{ ...file(), format: "lottie" }, bad("format")],
			[file({ player: 1 }), bad("player")],
			[file({ player: "1.0" }), bad("player")],
			[file({ root: "g h" }), bad("root")],
			[file({ root: "" }), bad("root")],
			[file({ classes: "g" }), bad("classes")],
			[file({ classes: ["g", ".x"] }), bad("classes")],
			[file({ html: 1 }), bad("html, css")],
			[file({ css: null }), bad("html, css")],
			[file({ fonts: "x" }), bad("fonts")],
			[file({ fonts: [1] }), bad("fonts")],
			[file({ fonts: ["https://e.invalid/a.css"] }), bad("fonts")],
			[file({ data: null }), bad("data")],
			[file({ data: { ...file().data, v: 2 } }), bad("data")],
			[file({ data: { ...file().data, r: "h" } }), bad("data")],
		];
		for (const [x, expected] of cases) expect(outcome(await loadFile(gz(x))), JSON.stringify(x)).toEqual(expected);
		// The table's own parts are `mount`'s to check: a bad trigger passes here.
		const loose = file({ data: { ...file().data, t: [["hover", "img[src=x]", "a", 0]] } });
		expect(await loadFile(gz(loose))).toEqual({ file: loose });
	});

	it("refuses a CSS of over MAX_RULES rules before the sanitiser walks it (the walk is quadratic)", async () => {
		// Small gzipped, as the review's file: a rule the walk keeps beside one it deletes.
		const css = (n: number) => ".g{}@layer b;".repeat(n);
		expect(MAX_RULES).toBe(20000);
		expect(outcome(await loadFile(gz(file({ css: css(MAX_RULES + 1) }))))).toEqual([
			"size",
			"@rupamotion/player: too many CSS rules",
		]);
		// A `{` counts, wherever it is (a string's too): at the bound, read.
		expect(code(await loadFile(gz(file({ css: `.g{content:"${"{".repeat(MAX_RULES - 1)}"}` }))))).toBeUndefined();
		expect(code(await loadFile(gz(file({ css: `.g{content:"${"{".repeat(MAX_RULES)}"}` }))))).toBe("size");
	});

	it("counts the selectors with the rules against MAX_RULES: one rule of a huge selector list is refused", async () => {
		// One `{`, MAX_RULES + 1 selectors (a million froze the page for 730 ms in Chromium).
		const list = (n: number) => `${".w,".repeat(n - 1)}.w{color:red}`;
		expect(outcome(await loadFile(gz(file({ css: list(MAX_RULES + 1) }))))).toEqual([
			"size",
			"@rupamotion/player: too many CSS rules",
		]);
		// At the bound: read. The rules and the selectors count together; a `,` in a declaration does not.
		expect(code(await loadFile(gz(file({ css: list(MAX_RULES) }))))).toBeUndefined();
		const declarations = `.a{color:rgb(${"1,".repeat(MAX_RULES)}1);x:y}`;
		expect(code(await loadFile(gz(file({ css: `${list(MAX_RULES - 1)}${declarations}` }))))).toBeUndefined();
		expect(code(await loadFile(gz(file({ css: `${list(MAX_RULES)}${declarations}` }))))).toBe("size");
		// Counted in one pass: long runs that end in no `{` (read again from each of their characters, they would not end
		// within the test's time).
		expect(code(await loadFile(gz(file({ css: `${".w".repeat(1 << 20)};${"x".repeat(1 << 20)}` }))))).toBeUndefined();
	});

	it("refuses a newer format or a file for a newer player, with the version it needs", async () => {
		expect(outcome(await loadFile(gz(file({ version: 2 }))))).toEqual([
			"version",
			"@rupamotion/player: the file needs a newer player",
		]);
		const newer = [+VERSION[0]!, +VERSION[1]! + 1, 0].join(".");
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		expect(outcome(await loadFile(gz(file({ player: newer }))))).toEqual([
			"version",
			`@rupamotion/player: the file needs player ${newer}`,
		]);
		// The dev build tells it in the console too.
		expect(warn).toHaveBeenCalledWith(`@rupamotion/player: a file for ${newer}, this player is ${RUPA_VERSION}`);
		// Numeric, not text: 0.10.0 is newer than 0.9.0; a pre-release of this version, the same.
		expect(code(await loadFile(gz(file({ player: `${VERSION[0]}.${+VERSION[1]! + 10}.0` }))))).toBe("version");
		for (const player of [RUPA_VERSION, `${RUPA_VERSION}-rc.1`, "0.0.0", "0.0.9"]) {
			expect(await loadFile(gz(file({ player }))), player).toEqual({ file: file({ player }) });
		}
	});
});

describe("loadFile and mountFile never throw", () => {
	it("tells a browser without DecompressionStream, and an internal error, as an error", async () => {
		vi.stubGlobal("DecompressionStream", undefined);
		expect(outcome(await loadFile(gz(file())))).toEqual(["unsupported", "@rupamotion/player: no DecompressionStream"]);
		// A file already loaded needs none.
		expect(await loadFile(file())).toEqual({ file: file() });
		vi.unstubAllGlobals();
		// Options that are not an object: caught, an internal error, its cause kept.
		const result = await loadFile(gz(file()), null as never);
		expect(outcome(result)).toEqual(["internal", "@rupamotion/player: internal error"]);
		expect(result.error!.cause).toBeInstanceOf(TypeError);
	});

	it("mounts nothing without a DOM: an error, the caller's TypeError only for no root", async () => {
		expect(outcome((await mountFile({} as Element, file())) as LoadResult)).toEqual([
			"unsupported",
			"@rupamotion/player: unsupported browser or document",
		]);
		expect(() => mountFile(null as unknown as Element, file())).toThrow(TypeError);
		expect(() => mountFile(1 as unknown as Element, file())).toThrow(TypeError);
	});

	it("mountFile given options that are not an object still resolves to an error, never to undefined", async () => {
		// As loadFile does (an internal error): `const { player, error } = await mountFile(…)` must not throw.
		const result = await mountFile({} as Element, file(), null as never);
		expect(result?.error).toBeInstanceOf(Error);
	});
});

describe("an integrity with a file already loaded", () => {
	it("cannot be checked: an integrity error, never the file taken unchecked", async () => {
		// `<RupaPlayer src={file} integrity={hash}>` with a file from an earlier loadFile: no bytes to hash.
		expect(code(await loadFile(file(), { integrity: "sha256-AAAA" }))).toBe("integrity");
		expect(code(await loadFile(file(), { integrity: "md5-malformed" }))).toBe("integrity");
	});
});
