/**
 * `@rupamotion/player/file`: loads a `.rupaplay` file and mounts the player on its markup.
 *
 * - `loadFile(src, options?)` resolves to `{ file }` or `{ error }`: never a rejection, never a throw. `src` is a URL
 *   (fetched without credentials to another origin), a `Blob`, an `ArrayBuffer` (or a view), a `Response`, or a file
 *   already loaded; `options.integrity` (`sha256-…`) is checked before the bytes are read.
 * - `mountFile(root, src, options?)` resolves to `{ player }` or `{ error }`: the file loaded, its CSS and fonts
 *   installed (released by the player's `destroy`), its markup kept or written (`markup`), sanitised, then mounted. A
 *   failure leaves `root` as it was (nothing injected, nothing installed, never hidden) and the root sends `rupaerror`
 *   (`detail.error`, and `detail.src`: the `src` given, so a page tells a load it replaced from the one it wants) as
 *   well. `root` not an object is the caller's `TypeError`.
 *
 * @module @rupamotion/player/file
 */

// CSS and fonts are counted per root class. The core's `mount` is imported from the root entry, which the build keeps
// external (`./index.js`): a page that loads both runs one core.

import { guard } from "./core/guard";
import type { Root } from "./core/mount";
import { install } from "./file/install";
import { fail, load, task } from "./file/load";
import type { FileError, FileSource, LoadOptions, LoadResult } from "./file/load";
import { markup } from "./file/sanitize";
import { mount } from "./index";
import type { Player } from "./index";

export type { FileError, FileErrorCode, FileSource, LoadOptions, LoadResult, RupaFile } from "./file/load";

/**
 * What `mountFile` does with the markup already in the root:
 *
 * - `keep`: the root's markup stays (written by you, or rendered on the server) and the elements that carry the file's
 *   classes are animated. The development build warns about each class it does not find.
 * - `replace`: the root's content becomes the file's markup (sanitised).
 * - `auto`: an empty root gets the file's markup, a root that holds every class of the file keeps its own, any other
 *   is replaced.
 */
export type MarkupChoice = "auto" | "keep" | "replace";

/** The options of `mountFile`: the loader's (`integrity`) and how the file meets the root. */
export interface MountFileOptions extends LoadOptions {
	/** What to do with the root's own markup (see `MarkupChoice`); `keep` by default. */
	readonly markup?: MarkupChoice;
	/**
	 * Hides the root (`visibility: hidden`) until the file's CSS is installed, or the load failed, so the page never
	 * shows the markup unstyled. The root's own `visibility` comes back afterwards.
	 */
	readonly cloak?: boolean;
}

/**
 * What `mountFile` resolves to: `{ player }`, the mounted player, or `{ error }` (the root left as it was). Exactly one
 * of the two is set.
 */
export type MountFileResult<S extends string = string> =
	| { readonly player: Player<S>; readonly error?: undefined }
	| { readonly player?: undefined; readonly error: FileError };

/** The index of each field of a cloak (`CLOAKS`). */
const enum CloakAt {
	Value,
	Priority,
	Call,
}

/** Each cloaked root: its own visibility (value, priority) and the call that gives it back (made at the first call). */
let CLOAKS: WeakMap<Element, [value: string, priority: string, call: object]> | 0 = 0;

/** An error caught by the guard, as the loader's (its `cause`). */
const internal = (error: unknown): FileError =>
	Object.assign(fail("internal", "internal error"), { cause: error as Error });

/**
 * Loads a `.rupaplay` file and validates it, without touching the page (to read a file, or check one before mounting
 * it with `mountFile`).
 *
 * @param src Where the file comes from: a URL, its bytes, a `Response` or a file already parsed (see `FileSource`).
 * @param options `integrity`: the file's `sha256-…` hash, checked before the bytes are read.
 * @returns A promise of `{ file }` or `{ error }` (see `FileErrorCode`). It never rejects, and the call never throws.
 * @example
 * ```ts
 * import { loadFile } from "@rupamotion/player/file";
 *
 * const { file, error } = await loadFile("/animations/hero.rupaplay");
 * if (error) console.warn(error.code, error.message);
 * else console.log(file.data.s.map(([name]) => name));
 * ```
 */
export const loadFile = guard(0, (src: FileSource, options: LoadOptions = {}) =>
	task<LoadResult>(
		(done, life) =>
			load(
				life,
				src,
				options,
				(file) => done({ file }),
				(error) => done({ error }),
			),
		(error) => ({ error: internal(error) }),
	),
) as (src: FileSource, options?: LoadOptions) => Promise<LoadResult>;

/**
 * Loads a `.rupaplay` file and mounts its player on `root`: the file's CSS and fonts installed (once per root class,
 * taken away when the last of its players is destroyed), its markup kept or written into `root` (`options.markup`,
 * sanitised), then `mount`.
 *
 * The player's root is `root` itself when it has the file's root class, else its first element with that class, else
 * `root` (where the file's markup is written). A root a player holds already resolves to that player, the file installed
 * once. A failure leaves `root` as it was (nothing written or installed, not hidden) and `root` dispatches the event
 * `rupaerror` (`detail.error`, `detail.src`) as well. The root must be in the player's own document (not an iframe's).
 *
 * @param root The element to mount into (the export's root, or a container for its markup).
 * @param src Where the file comes from: a URL, its bytes, a `Response` or a file already parsed (see `FileSource`).
 * @param options `markup`, `cloak`, `integrity` (see `MountFileOptions`).
 * @returns A promise of `{ player }` or `{ error }` (see `FileErrorCode`). It never rejects.
 * @throws {TypeError} When `root` is not an object (thrown by the call itself, not a rejection).
 * @example
 * ```ts
 * import { mountFile } from "@rupamotion/player/file";
 *
 * const { player, error } = await mountFile(document.querySelector("#hero")!, "/hero.rupaplay", {
 * 	markup: "auto",
 * 	cloak: true,
 * });
 * if (error) console.warn(error.code, error.message);
 * else player.play("intro");
 * ```
 */
export const mountFile = guard(
	0,
	(root: Element, src: FileSource, options: MountFileOptions = {}) => {
		const style = (root as HTMLElement).style as CSSStyleDeclaration | undefined;
		// This call: the last one made on a cloaked root gives back its own value, once, when it ends (overlapping calls
		// hide it once; a load replaced while in flight keeps it hidden until the last one ends).
		const call = {};
		const cloaks = CLOAKS || (CLOAKS = new WeakMap());
		const show = guard(0, (): void => {
			const cloak = cloaks.get(root);
			if (cloak?.[CloakAt.Call] == call) {
				cloaks.delete(root);
				style!.setProperty("visibility", cloak[CloakAt.Value], cloak[CloakAt.Priority]);
			}
		});
		// What a failure takes back: what was installed, the root's children before the markup was written.
		let release = (): void => {};
		let old: Node[] | undefined;
		const tell = (error: FileError): MountFileResult => {
			show();
			guard(0, () => root.dispatchEvent(new CustomEvent("rupaerror", { detail: { error, src } })))();
			return { error };
		};
		return task<MountFileResult>(
			(done, life) => {
				const refuse = (error: FileError): void => done(tell(error));
				const doc = root.ownerDocument as Document | undefined;
				// The sheets are made in the module's document: a root of another (an iframe's) is not supported.
				if (
					typeof DOMParser != "function" ||
					typeof FontFace != "function" ||
					doc != document ||
					!("adoptedStyleSheets" in doc)
				) {
					return refuse(fail("unsupported", "unsupported browser or document"));
				}
				// Read here, not before the run: options that are not an object are an error of the load, never a throw.
				const cloak = cloaks.get(root);
				if (style && (cloak || options.cloak)) {
					if (cloak) cloak[CloakAt.Call] = call;
					else cloaks.set(root, [style.getPropertyValue("visibility"), style.getPropertyPriority("visibility"), call]);
					style.setProperty("visibility", "hidden", "important");
				}
				load(
					life,
					src,
					options,
					(file) => {
						const rootClass = file.root;
						const classes = [rootClass, ...file.classes];
						const has = (name: string): unknown =>
							root.classList.contains(name) || root.getElementsByClassName(name)[0];
						const self = root.classList.contains(rootClass);
						// The player's root under `keep`: the root, its first element of the root class, else the root itself.
						const at = (self ? root : root.getElementsByClassName(rootClass)[0] || root) as Root;
						// Mounted already (this file or another copy of the player, on that element or on the root itself): its
						// player, its file counted once, its accessor never defined again.
						if (at.rupa) {
							show();
							return done({ player: at.rupa });
						}
						const choice = options.markup ?? "keep";
						const empty = !root.firstElementChild && !root.textContent!.trim();
						const write = choice == "replace" || (choice == "auto" && (empty || !classes.every(has)));
						const written = write ? markup(file.html, rootClass) : 0;
						if (written === null) return refuse(fail("unsupported", "Trusted Types refused rupa-player"));
						if (written === undefined) return refuse(fail("format", "not a .rupaplay file (html)"));
						if (RUPA_DEV && !written) {
							const missing = classes.filter((name) => !has(name));
							if (missing[0]) console.warn(`@rupamotion/player: markup "keep" found no ${missing.join(", ")}`);
						}
						release = install(doc, root, file);
						let target: Element = at;
						if (written) {
							old = [...root.childNodes];
							if (self) root.replaceChildren(...written.childNodes);
							else root.replaceChildren((target = written));
						}
						// What was installed is the player's to release: when the core lets go of the root (`root.rupa = 0`: its
						// `destroy`, or the root taken out of the page), not when an error made it inert (its CSS plays on).
						// The core is not changed for it (the inline copy's bytes): `root.rupa` becomes an accessor of the root.
						let held: object | 0 | undefined;
						Object.defineProperty(target, "rupa", {
							configurable: true,
							get: guard(0, () => held),
							set: guard(0, (player: object | 0) => {
								held = player;
								if (!player) release();
							}),
						});
						const player = mount(target, file.data);
						// No player: the table's own check failed inside (a hostile getter), taken back as an internal error.
						if (!player) throw Error("mount");
						show();
						done({ player });
					},
					refuse,
				);
			},
			(error) => {
				// Guarded: a throw here would leave the promise unsettled.
				guard(0, () => {
					release();
					if (old) root.replaceChildren(...old);
				})();
				return tell(internal(error));
			},
		);
	},
	(root: unknown) => {
		if (!root || typeof root != "object") throw TypeError();
	},
) as <S extends string = string>(
	root: Element,
	src: FileSource,
	options?: MountFileOptions,
) => Promise<MountFileResult<S>>;
