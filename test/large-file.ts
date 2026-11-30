// Large `.rupaplay` files and how long `mountFile` blocks the page installing one: shared by the budget test (its
// limits) and `pnpm bench` (`bench/install.bench.ts`, the table it prints), so both measure the same files the same way.
import type { mountFile, RupaFile } from "../src/file";

let count = 0;

/**
 * A file of a new root class with `elements` elements (half boxes, half the text inside them) and `rules` CSS rules:
 * per box a style rule and an `@keyframes` of two steps (four rules as the validator counts them: each `{`), the rest
 * style rules of the root's states.
 */
export const largeFile = (elements: number, rules: number): RupaFile => {
	const r = `big${++count}`;
	const boxes = elements / 2;
	const html = [`<div class="${r}" data-rupa>`];
	for (let i = 0; i < boxes; i++) {
		html.push(
			`<div class="${r}__b${i}" style="left: ${i % 100}px; top: ${Math.floor(i / 100)}px"><span class="${r}__t${i}">${i}</span></div>`,
		);
	}
	html.push("</div>");
	const css: string[] = [];
	let left = rules;
	for (let i = 0; i < boxes && left >= 4; i++, left -= 4) {
		css.push(
			`.${r}__b${i} { position: absolute; animation: ${r}-k${i} 2s ease-in-out ${i % 10}00ms infinite both }`,
			`@keyframes ${r}-k${i} { 0% { opacity: 0; transform: translate(0px, 0px) } 100% { opacity: 1; transform: translate(10px, 20px) rotate(45deg) } }`,
		);
	}
	for (let i = 0; left > 0; i++, left--) {
		css.push(`:where(.${r}[data-rupa-state="s${i}"]) .${r}__t${i % boxes} { color: rgb(${i % 256}, 0, 0) }`);
	}
	return {
		format: "rupaplay",
		version: 1,
		player: "0.0.1",
		root: r,
		classes: [r],
		html: html.join(""),
		css: css.join("\n"),
		fonts: [],
		data: { v: 1, r, e: null, w: 0, m: 0, s: [["a", null, 0, [], 0]], t: [], p: [] },
	};
};

/** `x` as JSON, gzipped (as the export writes it). */
const gzipped = (x: unknown): Promise<Blob> =>
	new Response(new Blob([JSON.stringify(x)]).stream().pipeThrough(new CompressionStream("gzip"))).blob();

/**
 * `mount` (the `mountFile` under test) of a large file's bytes (`largeFile`) into an empty root: the longest
 * main-thread task meanwhile (the browser's own long tasks, 50 ms and over: none is 0) and the whole load, in ms. The
 * player is destroyed and the page emptied before it returns (what a page holds already slows the next install down);
 * a failed load, or markup that is not the file's, throws.
 */
export const measureInstall = async (
	mount: typeof mountFile,
	elements: number,
	rules: number,
): Promise<{ longest: number; total: number }> => {
	const bytes = await gzipped(largeFile(elements, rules));
	const root = document.body.appendChild(document.createElement("div"));
	const tasks: number[] = [];
	const observer = new PerformanceObserver((list) => {
		for (const entry of list.getEntries()) tasks.push(entry.duration);
	});
	observer.observe({ type: "longtask" });
	const started = performance.now();
	const result = await mount(root, bytes, { markup: "replace" });
	const total = performance.now() - started;
	// The last long task's entry arrives after the task.
	await new Promise((resolve) => setTimeout(resolve, 100));
	observer.disconnect();
	try {
		if (result.error !== undefined) throw new Error(`mountFile failed: ${result.error.message}`);
		// The file's root and its elements.
		const found = root.querySelectorAll("*").length;
		if (found !== elements + 1) throw new Error(`mountFile wrote ${found} elements, not ${elements + 1}`);
	} finally {
		result.player?.destroy();
		document.body.replaceChildren();
	}
	return { longest: Math.max(0, ...tasks), total };
};
