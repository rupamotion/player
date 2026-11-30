// `/file` in Chromium: the sanitiser (the XSS corpus through markup, CSS and
// data), what is installed and released (sheets per root class, counted; fonts; links), the markup choices, `cloak`,
// the errors (the root left as it was) and an internal error midway (taken back). Trusted Types: the
// `file-trusted-types*.browser.test.ts` files (the policy is made once per page: a test file is a page of its own).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { loadFile, mountFile } from "./file";
import type { MountFileOptions, MountFileResult, RupaFile } from "./file";
import { leaks, xssFile } from "./file/xss.fixture";
import { mount } from "./index";
import type { Player } from "./index";

declare global {
	// The corpus's payloads push here when they run.
	var __xss: unknown[];
}

let count = 0;
const players: Player[] = [];

/** A file of a new root class (`over`: fields replaced). */
const fileOf = (over: Partial<RupaFile> = {}): RupaFile => {
	const r = over.root ?? `t${++count}`;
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

const color = (el: Element | null | undefined): string => getComputedStyle(el!).color;
const frames = (n = 2): Promise<void> =>
	new Promise((resolve) => {
		const step = () => (n-- ? requestAnimationFrame(step) : resolve());
		step();
	});

beforeEach(() => {
	globalThis.__xss = [];
});

afterEach(() => {
	for (const player of players.splice(0)) player.destroy();
	document.body.replaceChildren();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

describe("the sanitiser", () => {
	it("rebuilds the corpus's markup, CSS and data inert: no script, handler, URL or rule it should not have", async () => {
		const root = host();
		const before = document.adoptedStyleSheets.length;
		const { player, error } = await mounted(root, xssFile("0.0.1"), { markup: "replace" });
		expect(error).toBeUndefined();
		const el = root.firstElementChild!;
		expect(player!.root).toBe(el);
		expect(el.className).toBe("x");
		expect(color(el.querySelector(".x__box"))).toBe("rgb(1, 2, 3)");
		const sheets = document.adoptedStyleSheets.slice(before);
		expect(sheets).toHaveLength(2);
		expect(leaks(el, sheets)).toEqual([]);
		// Text stays text; a style attribute that loads what the rules refuse is emptied whole; no id but the root's own.
		expect(el.textContent).toContain("<script>still text</script>");
		const styles = [...el.querySelectorAll("[style]")].map((each) => each.getAttribute("style"));
		expect(styles.length).toBeGreaterThan(5);
		expect(styles.filter(Boolean)).toEqual([]);
		expect(document.getElementById("cookie")).toBeNull();
		// The data's payloads are left out by the core's check (`clean`).
		expect(player!.states).toEqual(["<script>__xss.push('state')</script>"]);
		for (const node of el.querySelectorAll("*")) {
			node.dispatchEvent(new MouseEvent("click", { bubbles: true }));
			node.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
			node.dispatchEvent(new Event("load"));
			node.dispatchEvent(new Event("error"));
		}
		await frames(4);
		expect(globalThis.__xss).toEqual([]);
	});

	it("writes a pose's variable only when it is a custom property: a pose on a real property is left out", async () => {
		const r = `t${++count}`;
		const data = {
			...fileOf().data,
			r,
			s: [["on", 100, 0, [["on", 0]], 100]],
			p: [
				[`.${r}__box`, [["color", "outline-color"]]],
				[`.${r}__box`, [["color", `--${r}-c`]]],
			],
		} as RupaFile["data"];
		const root = host();
		const { player } = await mounted(root, fileOf({ root: r, data }), { markup: "replace" });
		player!.play("on");
		const box = root.querySelector<HTMLElement>(`.${r}__box`)!;
		expect(box.style.getPropertyValue(`--${r}-c`)).toBe("rgb(1, 2, 3)");
		expect(box.style.getPropertyValue("outline-color")).toBe("");
	});

	it("keeps of the CSS the allowed rules only, each declaration's URL checked; @font-face and @property go to the document", async () => {
		const r = `t${++count}`;
		const css = `
			@property --${r}-a { syntax: "<length>"; inherits: false; initial-value: 0px }
			@property --${r}-b { syntax: "*"; inherits: false }
			@font-face { font-family: ${r}-linked; src: url(https://cdn.jsdelivr.net/fontsource/fonts/inter@latest/latin-400-normal.woff2) }
			@font-face { font-family: ${r}-relative; src: url(fonts/a.woff2) }
			.${r}__box { color: rgb(1, 2, 3); background: url(data:image/png;base64,AA) }
			.${r}__box { & span { color: red; background: url(https://e.invalid/nested.png) } color: rgb(1, 2, 3) }
			@media all { .${r}__box { outline-color: rgb(4, 5, 6) } }
			@supports (color: red) { .${r}__box { border-color: rgb(7, 8, 9) } }
			@keyframes ${r}-k { from { opacity: 0 } to { opacity: 1 } }
			@media all { @font-face { font-family: ${r}-nested; src: url(a.woff2) } }
		`;
		const before = document.adoptedStyleSheets.length;
		await mounted(host(), fileOf({ root: r, css }), { markup: "replace" });
		// The document's first (its `@property` rules before the CSS that animates them), then the root's.
		const [doc, rest] = document.adoptedStyleSheets.slice(before) as [CSSStyleSheet, CSSStyleSheet];
		const kinds = (sheet: CSSStyleSheet) => [...sheet.cssRules].map((rule) => rule.constructor.name);
		expect(kinds(doc)).toEqual(["CSSPropertyRule", "CSSPropertyRule", "CSSFontFaceRule", "CSSFontFaceRule"]);
		expect(kinds(rest)).toEqual([
			"CSSStyleRule",
			"CSSStyleRule",
			"CSSMediaRule",
			"CSSSupportsRule",
			"CSSKeyframesRule",
			"CSSMediaRule",
		]);
		const text = [...rest.cssRules].map((rule) => rule.cssText).join("\n");
		expect(text).toContain("data:image/png;base64,AA");
		expect(text).not.toContain("e.invalid");
		// A nested rule whose selector is not the root's own (`& span`) is left out, its declarations with it.
		expect(text).not.toContain("span");
		// The nested `@font-face` is not a top rule of the document's sheet: left out.
		expect(text).not.toContain("-nested");
	});

	it("turns an embedded font into a FontFace of its bytes (passes font-src 'self'), released with the last player", async () => {
		const r = `t${++count}`;
		const font = (family: string, extra = "") =>
			`@font-face { font-family: "${family}"; src: url(data:font/woff2;base64,d09GMgABAAAAAA) format("woff2"); ${extra} }`;
		const css = [
			font(
				`${r} Embedded`,
				"font-weight: 100 900; font-style: italic; font-stretch: 75%; font-display: swap; unicode-range: U+0-7F",
			),
			font(`${r} Plain`),
			`@font-face { font-family: "${r} Broken"; src: url(data:font/woff2;base64,!!!) }`,
		].join("\n");
		const before = document.adoptedStyleSheets.length;
		const { player } = await mounted(host(), fileOf({ root: r, css }), { markup: "replace" });
		const faces = [...document.fonts].filter((face) => face.family.includes(r));
		expect(
			faces.map((face) => [face.family, face.weight, face.style, face.stretch, face.display, face.unicodeRange]),
		).toEqual([
			[`"${r} Embedded"`, "100 900", "italic", "75%", "swap", "U+0-7F"],
			[`"${r} Plain"`, "normal", "normal", "normal", "auto", "U+0-10FFFF"],
		]);
		// Its rule is gone: the font comes from the bytes only.
		expect([...document.adoptedStyleSheets[before]!.cssRules]).toEqual([]);
		player!.destroy();
		expect([...document.fonts].filter((face) => face.family.includes(r))).toEqual([]);
	});
});

describe("what is installed, counted per root class", () => {
	it("installs the sheets and font links once for two roots of one class, and takes them away with the last", async () => {
		const r = `t${++count}`;
		const fonts = ["https://cdn.jsdelivr.net/fontsource/css/inter:vf@5.3.0/index.css"];
		const before = document.adoptedStyleSheets.length;
		const a = await mounted(host(), fileOf({ root: r, fonts }), { markup: "replace" });
		const b = await mounted(host(), fileOf({ root: r, fonts }), { markup: "replace" });
		expect(a.player).not.toBe(b.player);
		expect(document.adoptedStyleSheets.length).toBe(before + 2);
		expect(document.head.querySelectorAll(`link[href="${fonts[0]}"]`)).toHaveLength(1);
		a.player!.destroy();
		a.player!.destroy();
		expect(document.adoptedStyleSheets.length).toBe(before + 2);
		// The root mounted again by the core and let go again: what it installed is released once only.
		mount(a.player!.root, fileOf({ root: r }).data).destroy();
		expect(document.adoptedStyleSheets.length).toBe(before + 2);
		expect(color(b.player!.root.firstElementChild)).toBe("rgb(1, 2, 3)");
		b.player!.destroy();
		expect(document.adoptedStyleSheets.length).toBe(before);
		expect(document.head.querySelectorAll(`link[href="${fonts[0]}"]`)).toHaveLength(0);
		// Installed again afterwards.
		await mounted(host(), fileOf({ root: r }), { markup: "replace" });
		expect(document.adoptedStyleSheets.length).toBe(before + 2);
	});

	it("mounted twice on one root: the same player, installed once", async () => {
		const root = host();
		const before = document.adoptedStyleSheets.length;
		const file = fileOf();
		const [a, b] = await Promise.all([
			mounted(root, file, { markup: "replace" }),
			mounted(root, file, { markup: "replace" }),
		]);
		const c = await mounted(root, file, { markup: "replace" });
		expect(b.player).toBe(a.player);
		expect(c.player).toBe(a.player);
		expect(document.adoptedStyleSheets.length).toBe(before + 2);
		a.player!.destroy();
		expect(document.adoptedStyleSheets.length).toBe(before);
	});

	it("puts the root's sheet in its shadow root, @font-face and @property in the document's", async () => {
		const shadow = host().attachShadow({ mode: "open" });
		const root = document.createElement("div");
		shadow.append(root);
		const before = document.adoptedStyleSheets.length;
		const { player } = await mounted(root, fileOf(), { markup: "replace" });
		expect(shadow.adoptedStyleSheets).toHaveLength(1);
		expect(document.adoptedStyleSheets.length).toBe(before + 1);
		expect(color(root.querySelector("p"))).toBe("rgb(1, 2, 3)");
		player!.destroy();
		expect(shadow.adoptedStyleSheets).toHaveLength(0);
		expect(document.adoptedStyleSheets.length).toBe(before);
	});

	it("installs for a root out of the page in the document, released when the player finds it gone", async () => {
		const root = document.createElement("div");
		const before = document.adoptedStyleSheets.length;
		const { player } = await mounted(root, fileOf(), { markup: "replace" });
		expect(document.adoptedStyleSheets.length).toBe(before + 2);
		// The first callback that sees the root out of the page cleans it up.
		document.dispatchEvent(new Event("visibilitychange"));
		expect(document.adoptedStyleSheets.length).toBe(before);
		expect(player!.root.isConnected).toBe(false);
	});

	it("keeps the CSS when an internal error makes the player inert: its CSS plays on", async () => {
		const before = document.adoptedStyleSheets.length;
		const { player } = await mounted(host(), fileOf(), { markup: "replace" });
		const errors: unknown[] = [];
		player!.on("error", (event) => errors.push(event.error));
		vi.spyOn(Element.prototype, "getAnimations").mockImplementation(() => {
			throw new Error("boom");
		});
		document.dispatchEvent(new Event("visibilitychange"));
		expect(errors).toHaveLength(1);
		expect(document.adoptedStyleSheets.length).toBe(before + 2);
		vi.restoreAllMocks();
		// `destroy` of an inert player does nothing more: the CSS stays.
		player!.destroy();
		expect(document.adoptedStyleSheets.length).toBe(before + 2);
	});
});

describe("the markup choice", () => {
	it("keep (the default): the developer's markup and text stay, what matches is animated; a dev warning names what is missing", async () => {
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		const file = fileOf();
		const r = file.root;
		const root = host(`<div class="${r}" data-rupa><p class="${r}__box">my own text</p></div>`);
		const { player } = await mounted(root, file);
		expect(player!.root).toBe(root.firstElementChild);
		expect(root.textContent).toBe("my own text");
		expect(color(root.querySelector("p"))).toBe("rgb(1, 2, 3)");
		expect(warn).not.toHaveBeenCalled();
		// Passed the root itself, missing a class.
		const other = fileOf({ classes: ["x__gone"] });
		const self = host();
		self.className = other.root;
		await mounted(self, other);
		expect(warn).toHaveBeenCalledWith('@rupamotion/player: markup "keep" found no x__gone');
		expect(self.childNodes).toHaveLength(0);
	});

	it("replace: the root's content is the file's markup; the root itself when it has the root class", async () => {
		const file = fileOf();
		const container = host("<span>old</span>");
		const { player } = await mounted(container, file, { markup: "replace" });
		expect(container.innerHTML).toBe(
			`<div class="${file.root}" data-rupa=""><p class="${file.root}__box">file</p></div>`,
		);
		expect(player!.root).toBe(container.firstElementChild);
		const self = host(`<span>old</span>`);
		self.className = file.root;
		const second = await mounted(self, fileOf({ root: file.root }), { markup: "replace" });
		expect(self.innerHTML).toBe(`<p class="${file.root}__box">file</p>`);
		expect(second.player!.root).toBe(self);
	});

	it("auto: an empty root gets the markup, a matching one keeps its own, any other is replaced", async () => {
		const file = fileOf();
		const r = file.root;
		const empty = host("  \n ");
		await mounted(empty, file, { markup: "auto" });
		expect(empty.querySelector(`.${r}__box`)!.textContent).toBe("file");
		const matching = host(`<div class="${r}"><p class="${r}__box">mine</p></div>`);
		await mounted(matching, file, { markup: "auto" });
		expect(matching.textContent).toBe("mine");
		const other = host(`<p>something else</p>`);
		await mounted(other, file, { markup: "auto" });
		expect(other.querySelector(`.${r}__box`)!.textContent).toBe("file");
		const text = host("just text");
		await mounted(text, file, { markup: "auto" });
		expect(text.querySelector(`.${r}__box`)!.textContent).toBe("file");
	});
});

describe("cloak", () => {
	/** A file whose bytes arrive when `send` is called. */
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

	it("hides the root until the CSS is in, then gives it its own visibility back", async () => {
		const root = host();
		root.style.setProperty("visibility", "visible");
		const { response, send } = await later(fileOf());
		const pending = mounted(root, response, { markup: "replace", cloak: true });
		await frames();
		expect([root.style.getPropertyValue("visibility"), root.style.getPropertyPriority("visibility")]).toEqual([
			"hidden",
			"important",
		]);
		send();
		expect((await pending).player).toBeDefined();
		expect([root.style.getPropertyValue("visibility"), root.style.getPropertyPriority("visibility")]).toEqual([
			"visible",
			"",
		]);
	});

	it("shows the root again when the load fails, and never hides one it was not asked to", async () => {
		const root = host("<p>mine</p>");
		const { response, send } = await later({ ...fileOf(), version: 3 } as never);
		const pending = mounted(root, response, { cloak: true });
		await frames();
		expect(root.style.visibility).toBe("hidden");
		send();
		expect((await pending).error!.code).toBe("version");
		expect(root.getAttribute("style")).toBe("");
		const plain = host();
		await mounted(plain, fileOf(), { markup: "replace" });
		expect(plain.getAttribute("style")).toBeNull();
	});
});

describe("a failure leaves the root as it was", () => {
	it("tells the error by the result and by a rupaerror event on the root; nothing injected or installed", async () => {
		const root = host("<p>mine</p>");
		const events: unknown[] = [];
		const sources: unknown[] = [];
		root.addEventListener("rupaerror", (event) => {
			events.push((event as CustomEvent).detail.error);
			sources.push((event as CustomEvent).detail.src);
		});
		const before = document.adoptedStyleSheets.length;
		const cases: [unknown, string][] = [
			[{ ...fileOf(), version: 2 }, "version"],
			[{ ...fileOf(), html: "<p>no root</p>" }, "format"],
			[new Uint8Array([1, 2, 3]), "gzip"],
		];
		for (const [src, code] of cases) {
			const { error, player } = await mountFile(root, src as RupaFile, { markup: "replace" });
			expect([error!.code, player]).toEqual([code, undefined]);
			expect(events.at(-1)).toBe(error);
			// The load's own `src`: a page tells a load it replaced from the one it wants.
			expect(sources.at(-1)).toBe(src);
		}
		expect(root.innerHTML).toBe("<p>mine</p>");
		expect(document.adoptedStyleSheets.length).toBe(before);
	});

	it("takes back an internal error midway: what was installed, the markup written", async () => {
		const root = host("<p>mine</p>");
		const before = document.adoptedStyleSheets.length;
		// The table's getter throws once the CSS is in and the markup written.
		const file = fileOf();
		const data = Object.defineProperty({ ...file.data }, "s", {
			enumerable: true,
			get() {
				throw new Error("boom");
			},
		});
		const { error } = await mountFile(root, { ...file, data }, { markup: "replace", cloak: true });
		expect(error!.code).toBe("internal");
		expect(error!.cause).toBeInstanceOf(Error);
		expect(root.innerHTML).toBe("<p>mine</p>");
		expect(document.adoptedStyleSheets.length).toBe(before);
		expect(root.getAttribute("style")).toBe("");
		// One that fails before anything is written.
		vi.spyOn(CSSStyleSheet.prototype, "replaceSync").mockImplementation(() => {
			throw new Error("css");
		});
		expect((await mountFile(root, fileOf(), { markup: "replace" })).error!.code).toBe("internal");
		expect(root.innerHTML).toBe("<p>mine</p>");
	});

	it("tells a browser without what /file needs, and loads the same file again afterwards", async () => {
		expect((await mountFile({ ownerDocument: {} } as Element, fileOf())).error!.code).toBe("unsupported");
		vi.stubGlobal("FontFace", undefined);
		expect((await mountFile(host(), fileOf())).error!.code).toBe("unsupported");
		vi.unstubAllGlobals();
		vi.stubGlobal("DOMParser", undefined);
		expect((await mountFile(host(), fileOf())).error!.code).toBe("unsupported");
		vi.unstubAllGlobals();
		expect((await loadFile(fileOf())).file).toBeDefined();
	});
});
