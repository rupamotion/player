// The allow-list of the `/file` sanitiser: exactly the elements and attributes the Rupamotion exporters (HTML and SVG)
// write, and the rules their URL values, names and selectors pass. Pure (no DOM): the sanitiser (`sanitize.ts`) asks it
// for every element and attribute it rebuilds and every rule it keeps, and the exporters' own tests run what they write
// through it, so an element, attribute or rule they start to write fails until it is allowed here.
//
// Never allowed: `script`, `iframe`, `object`, `embed`, `foreignObject`, `style`, `link`, `meta`, `base`, `form` (no
// list holds them), an `on*` attribute (no list holds one), a URL other than the rules below, a name or selector
// outside the file's root class (`own`, `scoped`: the file's CSS stays in its root, its ids clobber no page global).

import { guard } from "../core/guard";

/**
 * The lists, each a space-separated string with a space at both ends (`has`). `html`: the HTML elements (a `div`, a
 * text's tags, `img`); `svg`: the SVG elements (a host's or a Vector document's `<svg>`, the shapes, paint servers,
 * masks, filters, SMIL); `any`: the attributes of every element (with `data-rupa`, `data-rupa-*`); `img`: an `<img>`'s;
 * `svgAttributes`: every SVG element's, with the presentation attributes `paint` names (`fill`, `stroke-width`,
 * `font-size`, `clip-path`, `flood-color`, `stop-color`, `color-interpolation-filters`, `text-anchor`, `letter-spacing`,
 * …: none takes a URL other than a `#fragment`).
 */
export const ALLOW = {
	html: " div p h1 h2 h3 h4 h5 h6 span blockquote label img ",
	svg: " svg g defs path rect ellipse text tspan image clipPath mask linearGradient radialGradient stop filter feColorMatrix feGaussianBlur feComponentTransfer feFuncR feFuncG feFuncB feDropShadow animate set ",
	any: " class id style aria-hidden ",
	img: " src alt ",
	svgAttributes:
		" xmlns viewBox preserveAspectRatio focusable width height x y rx ry cx cy r d x1 y1 x2 y2 offset gradientUnits clipPathUnits maskUnits filterUnits opacity mask filter pointer-events xml:space dx dy type values stdDeviation slope href xlink:href attributeName begin dur calcMode keyTimes keySplines to repeatCount ",
	paint: /^(fill|stroke|font|clip|flood|stop|color|text|letter)(-[a-z]+)*$/,
} as const;

const has = (list: string, name: string): boolean => list.includes(` ${name} `);

/** An attribute every SVG element may have. */
const svgAttribute = (name: string): boolean => has(ALLOW.svgAttributes, name) || ALLOW.paint.test(name);

/**
 * Whether URL `value`, read as a browser reads it (no tab or newline, no control character or space before it), matches
 * `allowed` or is relative to the page (no scheme, not `//host`: `\` is `/` to the URL parser).
 */
const url = (value: string, allowed: RegExp): boolean => {
	// The URL parser drops a leading control character or space (a `javascript:` URL after one is still one).
	// eslint-disable-next-line no-control-regex
	const read = value.replace(/^[\u0000-\u0020]+|[\t\n\r]/g, "");
	return allowed.test(read) || !/^([a-z][\w+.-]*:|[\\/]{2})/i.test(read);
};

/** `value` with its CSS escapes read (`\72` is `r`, `\(` is `(`), as the CSS parser reads them. */
const decode = (value: string): string =>
	value.replace(/\\(?:([\da-f]{1,6})\s?|\n|([\s\S]))/gi, (_, hex?: string, char?: string) =>
		hex ? String.fromCodePoint(Math.min(parseInt(hex, 16), 0x10ffff) || 0xfffd) : (char ?? ""),
	);

/**
 * Whether a CSS value loads nothing but what the rules allow: each `url()` / `src()` a stylesheet's URL (`data:`,
 * Fontsource on jsDelivr (`/fontsource/`, the fonts' origin: no `..`, `%` or `\` after it, which the URL parser or the
 * server would read as a way out of it), or relative; `fragment`: a `#fragment` only, a presentation attribute's), no
 * `image()`, `image-set()`, `cross-fade()` or `element()` (their strings are URLs too). Read with its escapes; a `url(`
 * left that is not one whole is refused (an unquoted one holds no `(`: `src(var(--u))` is no URL of its own).
 */
export const cssValue = guard(0, (value: string, fragment?: boolean): boolean => {
	const rest = decode(value).replace(
		/\b(?:url|src)\(\s*(?:"([^"]*)"|'([^']*)'|([^()"'\s]*))\s*\)/gi,
		(_, double?: string, single?: string, bare?: string) => {
			const address = double ?? single ?? bare!;
			const ok = fragment
				? /^\s*#/.test(address)
				: url(address, /^(data:|https:\/\/cdn\.jsdelivr\.net\/fontsource\/(?!.*(\.\.|[%\\])))/i);
			return ok ? "" : "\uFFFE";
		},
	);
	return !/\uFFFE|\b(url|src|image(-set)?|cross-fade|element)\(/i.test(rest);
});

/**
 * Whether `name` (after `start`, a regular expression's text) is the file's root class `root` or one of its own: `root`
 * itself, `root__…` or `root-…` (what the exporters name every class, id, keyframes and property with). `root` is a
 * class name (`[\w-]+`, the validator's), so it is its own expression.
 */
export const own = guard(0, (name: string, root: string, start = ""): boolean =>
	RegExp(`^${start}${root}(__|-|(?![\\w\\\\]))`).test(name),
);

/**
 * Whether a style rule's `selector` (as the CSSOM serialises it) stays in the file's root: each of its selectors starts
 * with a class of the root's own (`.root`, `.root__…`, `.root-…`) or `:where(` one, and none has a sibling (`~`, `+`) or
 * column (`||`) combinator or a namespace (`|`), outside its strings. What the exporters write: `.g`, `.g *`,
 * `.g__box`, `:where(.g[data-rupa-state="a"]) .g__box`.
 */
export const scoped = guard(0, (selector: string, root: string): boolean => {
	const bare = selector.replace(/"(\\.|[^"\\])*"/g, "");
	return !/[~+|]/.test(bare) && bare.split(",").every((one) => own(one.trim(), root, "(:where\\()?\\."));
});

/**
 * A font stylesheet of a file's `fonts`: a Fontsource stylesheet on jsDelivr as the export writes it
 * (`fontCssUrls`: `/fontsource/css/<id>[:vf]@<version>/<file>.css`), nothing else.
 */
export const fontSheet = guard(0, (href: string): boolean =>
	/^https:\/\/cdn\.jsdelivr\.net\/fontsource\/css\/[\w-]+(:vf)?@[\w.+-]+\/[\w-]+\.css$/.test(href),
);

/** An element's kind: `html` (an `HTMLElement`), `svg` (an `SVGElement`), `""` (any other: MathML, …). */
export type ElementKind = "html" | "svg" | "";

/** Whether the sanitiser keeps an element named `name` of `kind`. */
export const allowElement = guard(0, (kind: ElementKind, name: string): boolean => !!kind && has(ALLOW[kind], name));

/**
 * Whether the sanitiser keeps attribute `name` = `value` of element `element` (of `kind`) of a file whose root
 * class is `root`: listed for every element, its element or its namespace (or `data-rupa`, `data-rupa-*`), and its
 * value passes: each `class` token the root's own (`own`: no class of the page's behaviour), an `id` the root's own
 * with a `-` (never a JS identifier, so never a global of the page's window), `href` / `xlink:href` only an
 * `<image>`'s (as an `<img>`'s `src`: a picture's URL, `data:image/*`, `https:` or relative; never a `#fragment` SMIL
 * would follow to the page's own elements), `attributeName` an SVG attribute SMIL may animate, `style` any (the
 * sanitiser keeps its declarations when they pass `cssValue`), any other a CSS value whose URLs are `#fragment`s (a
 * presentation attribute is read as CSS).
 */
export const allowAttribute = guard(
	0,
	(kind: ElementKind, element: string, name: string, value: string, root: string): boolean => {
		if (
			!has(ALLOW.any, name) &&
			!(kind == "svg" ? svgAttribute(name) : element == "img" && has(ALLOW.img, name)) &&
			!/^data-rupa(-[a-z]+)*$/.test(name)
		) {
			return false;
		}
		// Each token empty (`$|^`: around the spaces) or the root's own.
		if (name == "class") return value.split(/\s+/).every((token) => own(token, root, "$|^"));
		if (name == "id") return !!own(value, root, "(?=.*-)");
		if (/href$|^src$/.test(name)) return /^ima?ge?$/.test(element) && url(value, /^(https:|data:image\/)/i);
		// Never an address (`href`, `xlink:href`) or `attributeName` itself; `style`, `class`, `id`, `src` are no SVG attribute.
		if (name == "attributeName") return svgAttribute(value) && !/href|^at/.test(value);
		// A `style` is rebuilt by the sanitiser, its declarations checked (`cssValue`).
		return name == "style" || !!cssValue(value, true);
	},
);
