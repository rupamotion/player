// The security review of `/file`, in Chromium: each finding, a test that failed before its fix (some findings are in Node: `file/load.test.ts`, `file/allow.test.ts`; the ones the review saw in three
// engines also in `file.parity.browser.test.ts`). What the page asked the network for is Playwright's (`requests`).
import { commands } from "@vitest/browser/context";
import { afterEach, describe, expect, it, vi } from "vitest";

import { mountFile } from "./file";
import type { MountFileOptions, MountFileResult, RupaFile } from "./file";
import { blocked, PAGE, pageLook } from "./file/xss.fixture";
import type { Player } from "./index";

declare module "@vitest/browser/context" {
	interface BrowserCommands {
		/** What the page asked the network for since the last call (`vitest.config.ts`). */
		requests: () => Promise<string[]>;
	}
}

let count = 0;
const players: Player[] = [];

/** A file of a new root class (`over`: fields replaced). */
const fileOf = (over: Partial<RupaFile> = {}): RupaFile => {
	const r = over.root ?? `v${++count}`;
	return {
		format: "rupaplay",
		version: 1,
		player: "0.0.1",
		root: r,
		classes: [r, `${r}__box`],
		html: `<div class="${r}" data-rupa><p class="${r}__box">file</p></div>`,
		css: `.${r}__box { color: rgb(1, 2, 3) }`,
		fonts: [],
		data: { v: 1, r, e: null, w: 0, m: 0, s: [], t: [], p: [] },
		...over,
	};
};

/** An element in the page holding `html`. */
const host = (html = ""): HTMLElement => {
	const el = document.createElement("div");
	el.innerHTML = html;
	document.body.append(el);
	return el;
};

/** The page around a container (`PAGE`: its sentinels), the container in it. */
const page = (): HTMLElement => {
	document.body.insertAdjacentHTML("beforeend", PAGE);
	return host();
};

/** `mountFile`, its player kept to destroy after the test. */
const mounted = async (
	root: Element,
	src: Parameters<typeof mountFile>[1],
	o?: MountFileOptions,
): Promise<MountFileResult> => {
	const result = await mountFile(root, src, o);
	if (result.player) players.push(result.player);
	return result;
};

const frames = (n = 2): Promise<void> =>
	new Promise((resolve) => {
		const step = () => (n-- ? requestAnimationFrame(step) : resolve());
		step();
	});

/** `file` gzipped, its bytes sent when `send` is called (a load in flight). */
const later = async (file: RupaFile) => {
	const bytes = await new Response(
		new Blob([JSON.stringify(file)]).stream().pipeThrough(new CompressionStream("gzip")),
	).arrayBuffer();
	let send!: () => void;
	const body = new ReadableStream({
		start(c) {
			send = () => {
				c.enqueue(new Uint8Array(bytes));
				c.close();
			};
		},
	});
	return { response: new Response(body), send: () => send() };
};

/** The rules of the sheets adopted after the first `before`, as the CSSOM writes them. */
const installed = (before: number): string[] =>
	document.adoptedStyleSheets.slice(before).flatMap((sheet) => [...sheet.cssRules].map((rule) => rule.cssText));

afterEach(() => {
	for (const player of players.splice(0)) player.destroy();
	document.body.replaceChildren();
	vi.restoreAllMocks();
});

describe("the security review of /file", () => {
	it("C1: a shorthand with var() hides no URL, in a rule, a keyframe or a style attribute", async () => {
		await commands.requests();
		const r = `v${++count}`;
		const short = (u: string) => `url(https://e.invalid/${u}.png) var(--z,)`;
		const css = [
			`.${r}__box { background: ${short("sheet")} }`,
			`.${r}__box { list-style: ${short("list")}; border-image: ${short("border")} 30 }`,
			`.${r}__box { mask: ${short("mask")}; -webkit-mask: ${short("wmask")} }`,
			`@keyframes ${r}-k { from { background: ${short("frame")} } }`,
			`.${r} { color: rgb(1, 2, 3); background: url(data:image/png;base64,AA) var(--z,) }`,
		].join("\n");
		const html = `<div class="${r}" data-rupa><p class="${r}__box" style="background: ${short("attr")}">x</p></div>`;
		const root = page();
		const before = document.adoptedStyleSheets.length;
		await mounted(root, fileOf({ root: r, css, html }), { markup: "replace" });
		const text = installed(before).join("\n");
		expect(text).not.toContain("e.invalid");
		// What loads nothing the rules refuse stays (a `data:` URL with its `var()`).
		expect(text).toContain("data:image/png;base64,AA");
		expect(root.querySelector("p")!.getAttribute("style")).toBe("");
		for (const el of root.querySelectorAll("*")) void getComputedStyle(el).backgroundImage;
		await frames(4);
		expect(blocked(await commands.requests())).toEqual([]);
	});

	it("I2: the file's CSS stays in its root: no page restyled, its keyframes, custom properties, inputs untouched", async () => {
		const r = `v${++count}`;
		const css = [
			`body { outline: 7px solid rgb(255, 0, 0) }`,
			`html { display: none }`,
			`#page-sentinel::after { content: "pwned" }`,
			`input[value^="s"] { background-image: url(data:image/png;base64,AA) }`,
			`.${r}, body { background-color: rgb(255, 0, 0) }`,
			`.${r} ~ p, .${r}__box ~ * { color: rgb(255, 0, 0) }`,
			`:where(.${r}, body) * { opacity: 0.5 }`,
			`@media all { body { visibility: hidden } }`,
			`@keyframes page-spin { from { opacity: 0.25 } to { opacity: 0.25 } }`,
			`@property --brand { syntax: "<length>"; inherits: false; initial-value: 0px }`,
			`.${r}__box { :root & { outline: 9px solid red } }`,
			`.${r}__box { color: rgb(1, 2, 3) }`,
			`@keyframes ${r}-k { from { opacity: 1 } }`,
			`@property --${r}-n { syntax: "<number>"; inherits: false; initial-value: 7 }`,
			`@property --rp-${r} { syntax: "<number>"; inherits: false; initial-value: 7 }`,
		].join("\n");
		const root = page();
		const look = pageLook(root);
		const before = document.adoptedStyleSheets.length;
		await mounted(root, fileOf({ root: r, css }), { markup: "replace" });
		expect(pageLook(root)).toEqual(look);
		// The file's own rules apply, and only they are installed (a group rule left empty).
		expect(getComputedStyle(root.querySelector(`.${r}__box`)!).color).toBe("rgb(1, 2, 3)");
		const text = installed(before).join("\n");
		for (const name of [`--${r}-n`, `--rp-${r}`, `.${r}__box { color: rgb(1, 2, 3)`, `${r}-k`]) {
			expect(text).toContain(name);
		}
		for (const name of ["body", "html", "page", "--brand", "input", ":root", "~", "where"]) {
			expect(text).not.toContain(name);
		}
	});

	it("I3: an id is never a page global, a class never one of the page's behaviour", async () => {
		const html = `<div class="x" data-rupa><p id="__clob__" class="js-delete x__box">a</p><p id="x__clob" class="x__box">b</p><p id="x--ok" class="x__box x-ok">c</p></div>`;
		const root = page();
		await mounted(root, fileOf({ root: "x", html, classes: ["x", "x__box"] }), { markup: "replace" });
		const win = window as unknown as Record<string, unknown>;
		expect([win.__clob__, win.x__clob]).toEqual([undefined, undefined]);
		expect([...root.querySelectorAll("p")].map((p) => [p.id, p.className])).toEqual([
			["", ""],
			["", "x__box"],
			["x--ok", "x__box x-ok"],
		]);
		// Only the page's own sentinel has the page's class.
		expect(document.querySelectorAll(".js-delete")).toHaveLength(1);
	});

	it("I4: two cloaked loads in flight on one root hide it once and give its own value back, whichever ends first", async () => {
		for (const first of ["a", "b"]) {
			const root = host();
			const file = fileOf();
			const a = await later(file);
			const b = await later(file);
			const both = Promise.all([
				mounted(root, a.response, { markup: "replace", cloak: true }),
				mounted(root, b.response, { markup: "replace", cloak: true }),
			]);
			await frames();
			expect(root.style.getPropertyPriority("visibility")).toBe("important");
			(first == "a" ? a : b).send();
			await frames(4);
			(first == "a" ? b : a).send();
			const [x, y] = await both;
			expect(x.player).toBe(y.player);
			expect(root.getAttribute("style"), first).toBe("");
			expect(getComputedStyle(root).visibility).toBe("visible");
		}
	});

	it("M1: two keep loads in flight on a root without the root class mount one player, installed once and released", async () => {
		const root = host("<p>mine</p>");
		const file = fileOf();
		const before = document.adoptedStyleSheets.length;
		const a = await later(file);
		const b = await later(file);
		const both = Promise.all([mountFile(root, a.response), mountFile(root, b.response)]);
		a.send();
		b.send();
		const [x, y] = await both;
		expect(x.player).toBe(y.player);
		expect(x.player!.root).toBe(root);
		expect(document.adoptedStyleSheets.length).toBe(before + 2);
		x.player!.destroy();
		expect(document.adoptedStyleSheets.length).toBe(before);
	});

	it("M2: SMIL never reaches the page's elements (no href but an <image>'s)", async () => {
		const html = `<div class="x" data-rupa><svg><set href="#page-rect" attributeName="fill" to="rgb(0, 255, 0)" fill="freeze"/><set xlink:href="#page-rect" attributeName="width" to="77" fill="freeze"/><image href="data:image/png;base64,AA"/></svg></div>`;
		const root = page();
		const look = pageLook(root);
		await mounted(root, fileOf({ root: "x", html, classes: ["x"] }), { markup: "replace" });
		await frames(4);
		expect(pageLook(root)).toEqual(look);
		expect(root.querySelector("image")!.getAttribute("href")).toBe("data:image/png;base64,AA");
		expect([...root.querySelectorAll("set")].map((set) => set.getAttributeNames())).toEqual([
			["attributeName", "to", "fill"],
			["attributeName", "to", "fill"],
		]);
	});

	it("M5: a root of another document is unsupported; an install that throws leaves nothing a later file shares", async () => {
		const frame = document.body.appendChild(document.createElement("iframe"));
		const other = frame.contentDocument!.body;
		const before = document.adoptedStyleSheets.length;
		const r = `v${++count}`;
		const file = fileOf({
			root: r,
			css: `@property --${r}-p { syntax: "<number>"; inherits: false; initial-value: 7 } .${r}__box { color: rgb(1, 2, 3) }`,
		});
		expect((await mountFile(other, file, { markup: "replace" })).error!.code).toBe("unsupported");
		expect(document.adoptedStyleSheets.length).toBe(before);
		expect(frame.contentDocument!.adoptedStyleSheets).toHaveLength(0);
		// The font links are appended first: when that fails (no <head> to append to), nothing is installed or kept.
		const failing = host();
		vi.spyOn(Element.prototype, "append").mockImplementationOnce(() => {
			throw new Error("head");
		});
		expect((await mountFile(failing, file, { markup: "replace" })).error!.code).toBe("internal");
		vi.restoreAllMocks();
		expect(document.adoptedStyleSheets.length).toBe(before);
		// The same root class again: both sheets installed, the document's (`@property`) too.
		const { player } = await mounted(host(), file, { markup: "replace" });
		expect(document.adoptedStyleSheets.length).toBe(before + 2);
		expect(document.adoptedStyleSheets[before]!.cssRules[0]!.constructor.name).toBe("CSSPropertyRule");
		expect(getComputedStyle(player!.root.firstElementChild!).getPropertyValue(`--${r}-p`).trim()).toBe("7");
	});
});
