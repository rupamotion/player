// The `.rupaplay` loader: a file's bytes from a URL, a `Blob`, an `ArrayBuffer` (or a view), a `Response`, within 25 MB
// (counted as they stream), its `integrity` checked before anything reads it, gunzipped (`DecompressionStream`, fed
// 4 KB at a time, its output counted to 50 MB, the gzip trailer's size read first as a fast refusal), parsed and
// validated by hand. It never throws and never leaves a rejection: every promise is continued by
// `then(guard(life, …), guard(life, …))`, and an error caught by the guard ends the load as one too (`task`). The
// messages are the player's own, in every build: each browser words its stream errors differently.

import { guard, inert } from "../core/guard";
import type { Life } from "../core/guard";
import type { RupaFile } from "../data";
import { fontSheet } from "./allow";

declare global {
	/**
	 * The package's version (`package.json`), set at build time (`scripts/build.ts`, the tests' `define`): what a file's
	 * `player` is compared with. Declared here, not in the core, so the inline copy's bytes stay as they are.
	 */
	const RUPA_VERSION: string;
}

export type { RupaFile };

/**
 * What a load can be given:
 *
 * - a URL (`string` or `URL`): fetched, with credentials only to the page's own origin (`credentials: "same-origin"`);
 *   from another origin the server must allow it (CORS);
 * - the file's bytes: a `Blob` (a `File` from an `<input type="file">`), an `ArrayBuffer` or a view of one;
 * - a `Response` (from your own `fetch`), whose body is read;
 * - a `RupaFile` already parsed (validated again; an `integrity` cannot be checked on it).
 *
 * @example
 * ```ts
 * await loadFile("/animations/hero.rupaplay");
 * await loadFile(new URL("./hero.rupaplay", import.meta.url));
 * await loadFile(input.files![0]!);
 * ```
 */
export type FileSource = string | URL | Blob | ArrayBuffer | ArrayBufferView | Response | RupaFile;

/**
 * What a failed load or mount tells (`error.code`), and what to do:
 *
 * - `unsupported`: the browser or the page lacks what the player needs (`DecompressionStream`, `DOMParser`,
 *   `FontFace`, constructable stylesheets), the root is in another document than the player's (an iframe's), an
 *   `integrity` was given outside a secure context (it needs `crypto.subtle`: serve the page over https), or the
 *   page's Trusted Types refused the `rupa-player` policy (allow it in `trusted-types`).
 * - `network`: the file could not be fetched, or the server answered with an error status (in the message): check the
 *   URL, and that another origin allows the request (CORS).
 * - `size`: the download is over 25 MB, the file unpacks to over 50 MB, or its CSS holds over 20000 rules and
 *   selectors: export a smaller file.
 * - `integrity`: the `integrity` option is malformed (it must be `sha256-<base64>`), does not match the file's bytes,
 *   or was given with a file already parsed (`RupaFile`), whose bytes are gone.
 * - `gzip`: the bytes are not gzip, or are cut short: the file is damaged or is not a `.rupaplay` file.
 * - `json`: the bytes unpack to text that is not JSON.
 * - `format`: the JSON is not a `.rupaplay` file (the message names the field that fails), or its markup has no root
 *   element of its root class.
 * - `version`: the file is of a newer format, or needs a newer player (its `player` field): update the player.
 * - `internal`: an unexpected error inside the player (in `error.cause`); `mountFile` left the root as it was.
 */
export type FileErrorCode =
	| "unsupported"
	| "network"
	| "size"
	| "integrity"
	| "gzip"
	| "json"
	| "format"
	| "version"
	| "internal";

/**
 * The error of a failed load or mount: an `Error` whose message (`@rupamotion/player: …`) says what failed, in every
 * build, with its `code`. An `internal` one holds what was thrown as its `cause`.
 *
 * @example
 * ```ts
 * const { error } = await loadFile(url);
 * if (error?.code === "network") showRetryButton();
 * ```
 */
export interface FileError extends Error {
	/** What failed (see `FileErrorCode`). */
	readonly code: FileErrorCode;
}

/** The options of `loadFile` (and of `mountFile`, which adds its own). */
export interface LoadOptions {
	/**
	 * The file's hash, as in a `<script integrity>`: `sha256-<base64>` of the bytes as downloaded (the gzipped file),
	 * checked before anything reads them; spaces around it are allowed. A mismatch is an `integrity` error. It needs
	 * a secure context (https or localhost), and the file's bytes (not a `RupaFile` already parsed).
	 */
	readonly integrity?: string;
}

/**
 * What `loadFile` resolves to: `{ file }`, the validated file, or `{ error }`. Exactly one of the two is set.
 *
 * @example
 * ```ts
 * const result = await loadFile(url);
 * if (result.error) console.warn(result.error.code, result.error.message);
 * else console.log(result.file.root);
 * ```
 */
export type LoadResult =
	| { readonly file: RupaFile; readonly error?: undefined }
	| { readonly file?: undefined; readonly error: FileError };

/** The most a download may weigh: 25 MB. */
export const MAX_FILE = 26214400;

/** The most a file may unpack to: 50 MB. */
export const MAX_JSON = 52428800;

/**
 * The most rules a file's CSS may hold: the sanitiser's walk is quadratic in them (about 130 ms at this
 * bound in Chromium when every other rule is deleted); the largest golden export holds 143.
 */
export const MAX_RULES = 20000;

/** An error of the loader. */
export const fail = (code: FileErrorCode, message: string): FileError =>
	Object.assign(Error(`@rupamotion/player: ${message}`), { code });

/**
 * A promise that never rejects: `run(done, life)` settles it once with `done`; an error caught by a `guard(life, …)`
 * of the run settles it with `failed(error)`. Once settled, `life` is inert (every guarded callback left is a no-op).
 */
export const task = <T>(run: (done: (result: T) => void, life: Life) => void, failed: (error: unknown) => T) => {
	const life: Life = { o: [] };
	return new Promise<T>(
		guard(life, (resolve: (result: T) => void) => {
			let end = 0;
			const done = (result: T): void => {
				if (!end) {
					end = 1;
					inert(life);
					resolve(result);
				}
			};
			life.o.push((error) => error && done(failed(error[0])));
			run(done, life);
		}),
	);
};

const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value == "object";
const isName = (value: unknown): boolean => typeof value == "string" && /^[\w-]+$/.test(value);
const isStrings = (value: unknown, ok: (item: unknown) => boolean): boolean => Array.isArray(value) && value.every(ok);

/**
 * `input` as a file, or the error: the schema checked by hand, the version known, the player new
 * enough (`x.y.z` compared numerically, a pre-release ignored), the classes class names, the fonts Fontsource
 * stylesheets, the table's version and class. The table's own parts are checked by `mount` (`clean`, which leaves out
 * a part that fails).
 */
const validate = (input: unknown): RupaFile | FileError => {
	const file = Object(input) as Record<string, unknown>;
	const bad = (what: string): FileError => fail("format", `not a .rupaplay file (${what})`);
	const player = file.player;
	if (file.format !== "rupaplay") return bad("format");
	if (file.version !== 1) return fail("version", "the file needs a newer player");
	if (typeof player != "string" || !/^\d+\.\d+\.\d+/.test(player)) return bad("player");
	if (player.split("-")[0]!.localeCompare(RUPA_VERSION, "en", { numeric: true }) > 0) {
		if (RUPA_DEV) console.warn(`@rupamotion/player: a file for ${player}, this player is ${RUPA_VERSION}`);
		return fail("version", `the file needs player ${player}`);
	}
	if (!isName(file.root)) return bad("root");
	if (!isStrings(file.classes, isName)) return bad("classes");
	if (typeof file.html != "string" || typeof file.css != "string") return bad("html, css");
	// A bound on the sanitiser's walk (it deletes rules in place: quadratic in the rules kept and deleted) and on the
	// selectors (a list of millions in one rule froze the page): each `{` of the text with the selectors of the
	// prelude before it, `,` + 1 (a `{` or a `,` in a string counts too). Read in one pass: every run of the text ends
	// at its `{`, `}` or `;` (a pattern that may fail after a long run would retry it from each of its characters).
	let rules = 0;
	for (const run of file.css.match(/[^{};]*[{};]?/g)!)
		if (run.endsWith("{")) rules += run.split(",", MAX_RULES + 1).length;
	if (rules > MAX_RULES) return fail("size", "too many CSS rules");
	if (!isStrings(file.fonts, (url) => typeof url == "string" && !!fontSheet(url))) return bad("fonts");
	const data = file.data;
	if (!isObject(data) || data.v !== 1 || data.r !== file.root) return bad("data");
	return file as unknown as RupaFile;
};

/** The bytes counted so far (`cap`). */
interface Count {
	bytes_: number;
}

/** `stream` counted in `count`: past `max` bytes it errors (the pipe cancels its source), the count then above `max`. */
const cap = (life: Life, stream: ReadableStream<Uint8Array>, max: number, count: Count) =>
	stream.pipeThrough(
		new TransformStream<Uint8Array, Uint8Array>({
			transform: guard(life, (chunk: Uint8Array, controller: TransformStreamDefaultController<Uint8Array>) =>
				(count.bytes_ += chunk.length) > max ? controller.error() : controller.enqueue(chunk),
			),
		}),
	);

/** Loads `src`: `ok` with the validated file, `ko` with the error. */
export const load = (
	life: Life,
	src: FileSource,
	options: LoadOptions,
	ok: (file: RupaFile) => void,
	ko: (error: FileError) => void,
): void => {
	const checked = (input: unknown): void => {
		const file = validate(input);
		return file instanceof Error ? ko(file) : ok(file);
	};
	const sri = options.integrity == null ? 0 : /^\s*sha256-([\w+/]+={0,2})\s*$/.exec(options.integrity);
	if (sri === null) return ko(fail("integrity", "malformed integrity"));
	// A file already loaded (an object with a `format`), not bytes or a `Response`: an integrity given cannot be checked
	// on it, so it is refused, never taken unchecked.
	if (isObject(src) && "format" in src)
		return sri ? ko(fail("integrity", "integrity needs the file's bytes")) : checked(src);
	if (typeof DecompressionStream != "function") return ko(fail("unsupported", "no DecompressionStream"));
	if (sri && !globalThis.crypto?.subtle) return ko(fail("unsupported", "integrity needs https"));
	const size = (what: string): void => ko(fail("size", `over ${what} MB`));
	const broken = (): void => ko(fail("gzip", "not gzip, or truncated"));
	const network = (status?: number): void => ko(fail("network", `could not load${status ? ` (HTTP ${status})` : ""}`));
	// The bytes, unpacked: the trailer's size first (a fast refusal), then the decoder fed 4 KB at a time (WebKit hands
	// its whole output in one chunk otherwise, past any count), its output counted. A stream's error is the browser's
	// own and words differ: what failed is told by the count.
	const unpack = (bytes: Uint8Array): void => {
		const length = bytes.length;
		const count: Count = { bytes_: 0 };
		const huge = (): void => size("50");
		if (length < 18 || bytes[0] != 0x1f || bytes[1] != 0x8b) return broken();
		if (new DataView(bytes.buffer).getUint32(length - 4, true) > MAX_JSON) return huge();
		let offset = 0;
		const input = new ReadableStream<BufferSource>(
			{
				pull: guard(life, (controller: ReadableStreamDefaultController<BufferSource>) =>
					offset < length ? controller.enqueue(bytes.slice(offset, (offset += 4096))) : controller.close(),
				),
			},
			{ highWaterMark: 0 },
		);
		new Response(cap(life, input.pipeThrough(new DecompressionStream("gzip")), MAX_JSON, count)).text().then(
			guard(life, (text: string) => {
				let parsed: unknown;
				try {
					parsed = JSON.parse(text);
				} catch {
					return ko(fail("json", "not JSON"));
				}
				checked(parsed);
			}),
			guard(life, () => (count.bytes_ > MAX_JSON ? huge() : broken())),
		);
	};
	const body = (response: Response): void => {
		const count: Count = { bytes_: 0 };
		if (!response.ok) return network(response.status);
		new Response(response.body && cap(life, response.body, MAX_FILE, count)).arrayBuffer().then(
			guard(life, (buffer: ArrayBuffer) => {
				const bytes = new Uint8Array(buffer);
				if (!sri) return unpack(bytes);
				const mismatch = (): void => ko(fail("integrity", "integrity mismatch"));
				crypto.subtle.digest("SHA-256", buffer).then(
					guard(life, (hash: ArrayBuffer) =>
						btoa(String.fromCharCode(...new Uint8Array(hash))) == sri[1] ? unpack(bytes) : mismatch(),
					),
					guard(life, mismatch),
				);
			}),
			guard(life, () => (count.bytes_ > MAX_FILE ? size("25") : network())),
		);
	};
	// Without credentials to another origin (`same-origin`): a file is public data, never the user's.
	if (typeof src == "string" || src instanceof URL) {
		fetch(src, { credentials: "same-origin" }).then(
			guard(life, body),
			guard(life, () => network()),
		);
	} else body(src instanceof Response ? src : new Response(src as BodyInit));
};
