// The allow-list's rules, in Node: elements, attributes and their values, CSS values, the root's own
// names and selectors, font links. What the exporters write is covered by export-html's `player-file-allow.test.ts`.
import { describe, expect, it } from "vitest";

import { allowAttribute, allowElement, cssValue, fontSheet, own, scoped } from "./allow";

describe("the /file allow-list", () => {
	it("keeps the exporters' elements of their kind only, never script, iframe, object, embed, foreignObject, style …", () => {
		for (const name of ["div", "p", "h1", "h6", "span", "blockquote", "label", "img"])
			expect(allowElement("html", name)).toBe(true);
		for (const name of ["svg", "g", "path", "clipPath", "feDropShadow", "animate", "set", "tspan", "image"]) {
			expect(allowElement("svg", name)).toBe(true);
		}
		for (const name of [
			"script",
			"iframe",
			"object",
			"embed",
			"style",
			"link",
			"meta",
			"base",
			"form",
			"a",
			"template",
		]) {
			expect(allowElement("html", name)).toBe(false);
		}
		for (const name of ["foreignObject", "script", "style", "use", "a", "animateMotion", "div"])
			expect(allowElement("svg", name)).toBe(false);
		// The kind decides: an SVG `path` is not an HTML one, MathML is nothing; a list's own words are no element.
		expect(allowElement("html", "path")).toBe(false);
		expect(allowElement("", "div")).toBe(false);
		expect(allowElement("html", "class")).toBe(false);
		expect(allowElement("html", "")).toBe(false);
	});

	it("keeps the listed attributes, data-rupa ones, and no on* handler", () => {
		const keep = (kind: "html" | "svg", element: string, name: string, value = "0") =>
			allowAttribute(kind, element, name, value, "g");
		expect(keep("html", "div", "class", "g")).toBe(true);
		expect(keep("html", "span", "aria-hidden")).toBe(true);
		expect(keep("html", "div", "data-rupa")).toBe(true);
		expect(keep("svg", "animate", "data-rupa-s")).toBe(true);
		expect(keep("html", "div", "data-x")).toBe(false);
		expect(keep("html", "div", "data-rupa-")).toBe(false);
		expect(keep("html", "img", "alt")).toBe(true);
		expect(keep("html", "div", "alt")).toBe(false);
		expect(keep("html", "div", "viewBox")).toBe(false);
		expect(keep("svg", "rect", "viewBox")).toBe(true);
		expect(keep("svg", "path", "stroke-dashoffset")).toBe(true);
		expect(keep("svg", "text", "font-size")).toBe(true);
		expect(keep("svg", "filter", "color-interpolation-filters")).toBe(true);
		for (const name of ["onload", "onerror", "onclick", "onbegin", "srcset", "formaction", "xlink:arcrole", "name"]) {
			expect(keep("svg", "image", name)).toBe(false);
			expect(keep("html", "img", name)).toBe(false);
		}
	});

	it("keeps an id only of the root's own with a -, never a JS identifier (no clobbering)", () => {
		const keep = (value: string, root = "g") => allowAttribute("svg", "clipPath", "id", value, root);
		for (const value of ["g--c0", "g__icon--g0", "g-enter--g0", "g-x"]) expect(keep(value), value).toBe(true);
		for (const value of ["cookie", "g", "gx-1", "g__clob", "x-g", ""]) expect(keep(value), value).toBe(false);
		// The review's: a root the file chooses never makes a page global of an id.
		expect(keep("__clob__", "_")).toBe(false);
		expect(keep("google_tag_manager", "google")).toBe(false);
	});

	it("keeps a class only of the root's own tokens (no class of the page's behaviour)", () => {
		const keep = (value: string) => allowAttribute("html", "div", "class", value, "g");
		for (const value of ["g", "g__box", "g-defs", "g--sr", " g  g__a\tg-b ", "g__box g--c0", ""]) {
			expect(keep(value), value).toBe(true);
		}
		for (const value of ["js-delete", "g js-delete", "gx", "g_x", "btn-confirm g", "G", "x g"]) {
			expect(keep(value), value).toBe(false);
		}
	});

	it("keeps an href only on an <image> (a picture's URL, as an <img>'s src): never a #fragment", () => {
		const keep = (element: string, name: string, value: string, kind: "html" | "svg" = "svg") =>
			allowAttribute(kind, element, name, value, "g");
		// SMIL that follows an href animates the page's own elements: no element but an <image> takes one.
		for (const value of [
			"#g--m0",
			"#page-rect",
			"javascript:alert(1)",
			"https://e.invalid/#x",
			"#a b",
			"data:image/png;base64,AA",
			"x.svg#a",
		]) {
			for (const element of ["animate", "set", "rect", "path", "g", "linearGradient"]) {
				expect(keep(element, "href", value), `${element} ${value}`).toBe(false);
				expect(keep(element, "xlink:href", value), `${element} ${value}`).toBe(false);
			}
		}
		for (const value of [
			"data:image/png;base64,AA",
			"DATA:image/svg+xml,<svg/>",
			"https://cdn.e/a.png",
			"assets/a.jpg",
			"/a.png",
			"a:b/c",
		]) {
			expect(keep("image", "href", value), value).toBe(value != "a:b/c");
			expect(keep("image", "xlink:href", value), value).toBe(value != "a:b/c");
			expect(keep("img", "src", value, "html"), value).toBe(value != "a:b/c");
		}
		for (const value of [
			"javascript:alert(1)",
			" \tjava\nscript:alert(1)",
			"\t \u0001javascript:alert(1)",
			"\u0001javascript:alert(1)",
			"JaVaScRiPt:x",
			"vbscript:x",
			"data:text/html,<script>x</script>",
			"http://e.invalid/a.png",
			"//e.invalid/a.png",
			"\\\\e.invalid/a.png",
			"/\\e.invalid/a.png",
			"blob:https://e.invalid/1",
		]) {
			expect(keep("img", "src", value, "html"), value).toBe(false);
			expect(keep("image", "href", value), value).toBe(false);
		}
	});

	it("lets SMIL animate a presentation attribute only, never a URL, style or address", () => {
		const name = (value: string) => allowAttribute("svg", "animate", "attributeName", value, "g");
		for (const value of ["d", "x", "stdDeviation", "flood-opacity", "values", "fill", "opacity"])
			expect(name(value), value).toBe(true);
		for (const value of [
			"href",
			"xlink:href",
			"style",
			"class",
			"id",
			"attributeName",
			"onbegin",
			"onclick",
			"src",
			"target",
		]) {
			expect(name(value), value).toBe(false);
		}
	});

	it("reads a presentation attribute as CSS: its only URL a #fragment, escapes read", () => {
		const keep = (name: string, value: string) => allowAttribute("svg", "rect", name, value, "g");
		expect(keep("fill", "url(#g--g0)")).toBe(true);
		expect(keep("clip-path", "url( '#g--c0' )")).toBe(true);
		expect(keep("fill", "#ffffff")).toBe(true);
		for (const value of [
			"url(https://e.invalid/a.svg#g)",
			"url(a.svg#g)",
			"u\\72l(https://e.invalid/a#g)",
			"\\75 rl(https://e.invalid/a#g)",
			'url("https://e.invalid/#x")',
			'image("https://e.invalid/a.png")',
			"url(#x",
			"var(--z,) url(https://e.invalid/a.svg#g)",
		]) {
			expect(keep("fill", value), value).toBe(false);
			expect(keep("values", value), value).toBe(false);
		}
	});

	it("checks a CSS value's URLs: data:, relative, Fontsource on jsDelivr; no image-set, cross-fade, element", () => {
		for (const value of [
			"red",
			'url("data:image/png;base64,AA")',
			'url(data:font/woff2;base64,AA) format("woff2")',
			"url(assets/a.jpg)",
			"url('/a.jpg') no-repeat",
			"url(#g--m0)",
			"url(https://cdn.jsdelivr.net/fontsource/fonts/inter:vf@latest/latin-wght-normal.woff2)",
			"url(https://cdn.jsdelivr.net/fontsource/fonts/inter@5.2.1/latin-400-normal.woff2) format('woff2')",
			"var(--x)",
			"",
		]) {
			expect(cssValue(value), value).toBe(true);
		}
		for (const value of [
			"url(https://e.invalid/a.png)",
			'url("https://e.invalid/a.png")',
			"url(//e.invalid/a.png)",
			"URL(https://e.invalid/a.png)",
			"u\\rl(https://e.invalid/a.png)",
			"u\\72 l(https://e.invalid/a.png)",
			"url(\\\nhttps://e.invalid/a.png)",
			"url(\\68ttps://e.invalid/a.png)",
			"url(javascript:alert(1))",
			"url(https://cdn.jsdelivr.net/gh/e/x/a.woff2)",
			"url(https://cdn.jsdelivr.net.e.invalid/fontsource/a.woff2)",
			"src(https://e.invalid/a.png)",
			// A `(` ends an unquoted URL, so `src(var(--u))` is no URL of its own.
			"src(var(--u))",
			'src(var(--u)) url("data:image/png;base64,AA")',
			// No way out of /fontsource/ (the URL parser, or the server, reads `..`, `%2e`, `\` as one).
			"url(https://cdn.jsdelivr.net/fontsource/../npm/evil-pkg/a.png)",
			"url(https://cdn.jsdelivr.net/fontsource/%2e%2e/gh/evil/repo/b.png)",
			"url(https://cdn.jsdelivr.net/fontsource/%2E%2E/gh/evil/repo/b.png)",
			"url(https://cdn.jsdelivr.net/fontsource/fonts/%5c../npm/x.png)",
			"url('https://cdn.jsdelivr.net/fontsource/fonts/..\\\\..\\\\npm/x.png')",
			'image-set("https://e.invalid/a.png" 1x)',
			'-webkit-image-set("https://e.invalid/a.png" 1x)',
			"cross-fade(url(a.png), url(b.png))",
			"element(#x)",
			"url(a.png",
			'url("a" b)',
			// A shorthand's text, as a block's `cssText` keeps it (its longhands read `""`).
			"background: url(https://e.invalid/a) var(--z,);",
		]) {
			expect(cssValue(value), value).toBe(false);
		}
		// A style attribute is kept: the sanitiser keeps its declarations when they pass `cssValue`.
		expect(allowAttribute("html", "div", "style", "background:url(https://e.invalid/x)", "g")).toBe(true);
		// An escape of 0 reads as U+FFFD, one past U+10FFFF as U+10FFFF: neither is a URL.
		expect(cssValue("\\110000 \\0 red")).toBe(true);
	});

	it("names a class, id, keyframes or property of the root's own: the root, root__…, root-… (own)", () => {
		for (const name of ["g", "g__box", "g-enter-box-opacity", "g--c0", "g.x", "g:x"])
			expect(own(name, "g"), name).toBe(true);
		for (const name of ["gx", "g_x", "G", "xg", "", "g\\:x", "page-spin"]) expect(own(name, "g"), name).toBe(false);
		expect(own("--rp-tx", "(rp|g)", "--")).toBe(true);
		expect(own("--g__title-f0-color", "(rp|g)", "--")).toBe(true);
		expect(own("--brand", "(rp|g)", "--")).toBe(false);
		expect(own("--rpx", "(rp|g)", "--")).toBe(false);
	});

	it("keeps a style rule only when its selectors stay in the root (scoped)", () => {
		for (const selector of [
			".g",
			".g, .g :where(:not(.g svg *))",
			".g::before, .g::after, .g *::before, .g *::after",
			".g p",
			".g__box",
			".g-sr",
			".g--sr",
			".g__title.g__c",
			".g[data-rupa-wait] *",
			".g :where(*)",
			':where(.g[data-rupa-state="enter"]) .g__box',
			':where(.g[data-rupa-state="a+b ~ c, body"]) .g__box',
			':where(.g[data-rupa-state="a\\"+b"]) .g__box',
			":where(.g:not([data-rupa-state])) .g__box",
			".g > p",
		]) {
			expect(scoped(selector, "g"), selector).toBe(true);
		}
		for (const selector of [
			"body",
			"html",
			"*",
			":root",
			"input[value^=s]",
			".g, body",
			".gx",
			".g_x",
			".g\\:x",
			".G",
			"#g",
			"[class~=g]",
			".g ~ p",
			".g + p",
			".g__box ~ *",
			":where(.g) + *",
			":where(.g, body) *",
			":is(.g, body) *",
			"html .g",
			"html:has(.g)",
			".g || td",
			"svg|rect",
			"& .g__box",
			":host",
			"::slotted(*)",
			'.g[title="x"] ~ p',
			'.g[title="x\\"] ~ p',
		]) {
			expect(scoped(selector, "g"), selector).toBe(false);
		}
	});

	it("takes as a font stylesheet only Fontsource's on jsDelivr, as the export writes it", () => {
		expect(fontSheet("https://cdn.jsdelivr.net/fontsource/css/inter:vf@5.3.0/index.css")).toBe(true);
		expect(fontSheet("https://cdn.jsdelivr.net/fontsource/css/roboto@5.2.1/700-italic.css")).toBe(true);
		for (const url of [
			"https://cdn.jsdelivr.net/fontsource/css/../../gh/e/x/a.css",
			"https://cdn.jsdelivr.net/gh/e/x@1/a.css",
			"https://cdn.jsdelivr.net/fontsource/css/inter:vf@5.3.0/index.css?x",
			"http://cdn.jsdelivr.net/fontsource/css/inter:vf@5.3.0/index.css",
			"https://cdn.jsdelivr.net@e.invalid/fontsource/css/inter@5/index.css",
			"https://e.invalid/fontsource/css/inter@5/index.css",
			"javascript:alert(1)",
		]) {
			expect(fontSheet(url), url).toBe(false);
		}
	});
});
