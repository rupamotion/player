// What the wrappers' browser tests share (`/element`, `/react`): a small `.rupaplay` file of a new root class, and its
// bytes as a `blob:` URL (gzipped by the engine, as the export writes it). Outside `src/`: neither the fence nor the
// coverage reads it.
import type { RupaFile } from "../src/file";

let count = 0;

/** A file of a new root class `w<n>` whose box is coloured `rgb(1, 2, 3)` by its CSS (`over`: fields replaced). */
export const rupaFile = (over: Partial<RupaFile> = {}): RupaFile => {
	const r = over.root ?? `w${++count}`;
	return {
		format: "rupaplay",
		version: 1,
		player: "0.0.1",
		root: r,
		classes: [r, `${r}__box`],
		html: `<div class="${r}" data-rupa><p class="${r}__box">file</p></div>`,
		css: `.${r}__box { color: rgb(1, 2, 3) }`,
		fonts: [],
		data: { v: 1, r, e: null, w: 0, m: 0, s: [["a", null, 0, [], 0]], t: [], p: [] },
		...over,
	};
};

/** `x` as JSON, gzipped, behind a `blob:` URL. */
export const rupaUrl = async (x: unknown): Promise<string> => {
	const stream = new Blob([JSON.stringify(x)]).stream().pipeThrough(new CompressionStream("gzip"));
	return URL.createObjectURL(await new Response(stream).blob());
};

/** The colour of `el`'s box. */
export const boxColor = (el: Element, r: string): string => getComputedStyle(el.querySelector(`.${r}__box`)!).color;
