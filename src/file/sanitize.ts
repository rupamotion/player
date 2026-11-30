// The sanitiser of `/file`: what a file's markup and CSS may bring into the page. A `.rupaplay` file is untrusted: it
// may come from anywhere, so nothing of it reaches the page unchecked.
//
// - Markup: parsed by `DOMParser` (an inert document: no script runs, nothing loads), then rebuilt node by node into a
//   new fragment from the allow-list (`allow.ts`): an element not listed is left out with all it holds, an attribute
//   not listed or whose value fails is left out, a `style` attribute is read through the CSSOM and kept only when its
//   declarations pass. Nothing is serialised and parsed again (no mutation XSS), no node moves out of the parsed tree.
//   Under Trusted Types the parse takes the `rupa-player` policy's `TrustedHTML` (the text only reaches the inert
//   parser).
// - CSS: `replaceSync` into a constructable stylesheet (inert; `@import` is dropped by the browser itself), then its
//   rules walked: style rules (and nested ones) whose selectors stay in the root (`scoped`), `@keyframes` named by the
//   root, `@media`, `@supports`, and at the top `@font-face` and `@property` (named by the root or `--rp-`) are kept,
//   any other rule is deleted; a declaration block whose text loads what `cssValue` refuses is emptied. `@font-face`
//   and `@property` go to a sheet of their own, the document's (a shadow root loads neither); an `@font-face` whose
//   source is a `data:` font becomes a `FontFace` of its bytes (so it passes a `font-src 'self'` policy).

import { guard } from "../core/guard";
import { allowAttribute, allowElement, cssValue, own, scoped } from "./allow";

/** The `rupa-player` policy: none (`0`, `undefined`) before the first parse, without Trusted Types or when refused. */
let policy: { createHTML(html: string): unknown } | undefined | 0 = 0;

/** Whether the policy was asked for: once per module (a CSP may refuse a second one). */
let made = 0;

/**
 * `html` parsed into an inert document (`text/html`), through the `rupa-player` policy when the page has Trusted Types
 * (made once per module: a CSP may refuse a second one); `null` when the page refuses both the policy and a plain
 * string.
 */
const parse = (html: string): Document | null => {
	try {
		if (!made++)
			policy = (
				globalThis as unknown as { trustedTypes?: { createPolicy(name: string, rules: object): never } }
			).trustedTypes?.createPolicy("rupa-player", { createHTML: guard(0, (text: string) => text) });
	} catch {}
	try {
		return new DOMParser().parseFromString((policy ? policy.createHTML(html) : html) as string, "text/html");
	} catch {
		return null;
	}
};

/**
 * Empties `style` when its text loads what `cssValue` refuses. Its text, not each longhand: a shorthand holding a `var()`
 * has longhands the CSSOM serialises as `""` (pending substitution) while the block's text keeps the shorthand whole,
 * its URL with it.
 */
const declarations = (style: CSSStyleDeclaration): void => {
	if (!cssValue(style.cssText)) style.cssText = "";
};

/** The children of `from` rebuilt into `to` (`root`: the file's root class, for the `class` and `id` rules). */
const rebuild = (from: Node, to: Node, root: string): void => {
	const doc = to.ownerDocument!;
	for (const node of from.childNodes) {
		if (node.nodeType == 3 || node.nodeType == 4) to.appendChild(doc.createTextNode((node as Text).data));
		else if (node.nodeType == 1) {
			const element = node as Element;
			const name = element.localName;
			const kind = element instanceof SVGElement ? "svg" : element instanceof HTMLElement ? "html" : "";
			if (!allowElement(kind, name)) continue;
			const out = doc.createElementNS(element.namespaceURI, name) as HTMLElement;
			for (const attribute of element.attributes) {
				if (!allowAttribute(kind, name, attribute.name, attribute.value, root)) continue;
				// A `style` through the CSSOM (as CSP allows), kept when its declarations pass.
				if (attribute.name == "style") {
					out.style.cssText = attribute.value;
					declarations(out.style);
				} else out.setAttributeNS(attribute.namespaceURI, attribute.name, attribute.value);
			}
			rebuild(element, out, root);
			to.appendChild(out);
		}
	}
};

/**
 * The file's markup (`html`, root class `root`) rebuilt: its root element (the first element, which has
 * the root class), in an inert document; `null` when the page's Trusted Types refuse the parse; `undefined` when the
 * markup has no such root.
 */
export const markup = (html: string, root: string): Element | null | undefined => {
	const doc = parse(html);
	if (!doc) return null;
	const out = doc.createDocumentFragment();
	rebuild(doc.body, out, root);
	const first = out.firstElementChild;
	return first && first.classList.contains(root) ? first : undefined;
};

/**
 * Keeps of `sheet`'s rules what the sanitiser allows for the file of root class `root`, each cleaned, and deletes the
 * others. Without `fonts`, the root's sheet: style rules (and nested ones) whose selectors stay in the root,
 * `@keyframes` named by it, `@media`, `@supports`. With `fonts`, the document's (a shadow root loads neither of these):
 * `@property` named by the root or `--rp-`, and `@font-face`, an `@font-face` whose source is a `data:` font turned into
 * a `FontFace` of its bytes in `fonts` (so it passes a `font-src 'self'` policy; one whose bytes cannot be read is left
 * out).
 */
const walk = (sheet: CSSStyleSheet | CSSGroupingRule, root: string, fonts?: FontFace[]): void => {
	for (let index = sheet.cssRules.length; index--;) {
		const rule = sheet.cssRules[index] as CSSStyleRule & CSSFontFaceRule & CSSPropertyRule & CSSKeyframesRule;
		const kind = rule.constructor.name;
		let keep: unknown = 0;
		if (!fonts) {
			if (/^CSS(Style|Media|Supports)Rule$/.test(kind)) {
				// A style rule's selectors stay in the root; `@media`, `@supports` have none (their rules are walked).
				keep = scoped(rule.selectorText ?? `.${root}`, root);
				if (rule.style) declarations(rule.style);
				if (rule.cssRules) walk(rule, root);
			} else if (kind == "CSSKeyframesRule") {
				for (const keyframe of rule.cssRules) declarations((keyframe as CSSKeyframeRule).style);
				keep = own(rule.name, root);
			}
		} else if (kind == "CSSPropertyRule") {
			keep = own(rule.name, `(rp|${root})`, "--") && cssValue(rule.initialValue ?? "");
		} else if (kind == "CSSFontFaceRule") {
			const style = rule.style;
			const src = style.getPropertyValue("src");
			const data = /url\(\s*["']?data:[^,]*;base64,([^"')]*)/i.exec(src);
			if (!data) keep = cssValue(src);
			else
				try {
					const text = atob(data[1]!);
					const bytes = new Uint8Array(text.length);
					for (let at = text.length; at--;) bytes[at] = text.charCodeAt(at);
					// Its descriptors: `font-style`, `-weight`, `-stretch`, `-display`, `unicode-range` (the one name of 8+).
					const descriptors: Record<string, string> = {};
					for (const key of ["style", "weight", "stretch", "display", "unicodeRange"]) {
						const value = style.getPropertyValue(key[7] ? "unicode-range" : `font-${key}`);
						if (value) descriptors[key] = value;
					}
					fonts.unshift(new FontFace(style.getPropertyValue("font-family"), bytes, descriptors));
				} catch {}
		}
		if (!keep) sheet.deleteRule(index);
	}
};

/**
 * The file's CSS (`css`, root class `root`) as its two sheets and its fonts: `[the root's, the document's, the
 * fonts]`, each parsed from `css` (inert) and walked. The document's holds the `@font-face` and
 * `@property` rules (a shadow root loads neither).
 */
export const sheets = (css: string, root: string): [CSSStyleSheet, CSSStyleSheet, FontFace[]] => {
	const fonts: FontFace[] = [];
	const [rest, doc] = [0, 1].map((top) => {
		const sheet = new CSSStyleSheet();
		sheet.replaceSync(css);
		walk(sheet, root, top ? fonts : undefined);
		return sheet;
	});
	return [rest!, doc!, fonts];
};
