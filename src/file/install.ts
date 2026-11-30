// What `/file` installs for a root class: its two sheets (the root's in the `adoptedStyleSheets` of
// `root.getRootNode()`; the `@font-face` / `@property` one in the document's, as a shadow root loads neither), its
// embedded fonts (`FontFace`s in `document.fonts`) and its font stylesheets (`<link rel="stylesheet">` in `<head>`,
// only the URLs `fontSheet` allows: the file was validated). One of each per root class, counted: the last release
// takes them away. A second file with the same root class shares the first's (one root class is one export).

import { guard, noop } from "../core/guard";
import type { RupaFile } from "./load";
import { sheets } from "./sanitize";

/** What one root class installed: its players, its sheets, the roots (document or shadow) holding the first, its fonts. */
interface Entry {
	players_: number;
	readonly sheet_: CSSStyleSheet;
	readonly documentSheet_: CSSStyleSheet;
	readonly roots_: Map<Document | ShadowRoot, number>;
	readonly faces_: readonly FontFace[];
	readonly links_: readonly HTMLLinkElement[];
}

/** The entries by `.<root class>` (a prefix: no class is a key of `Object.prototype`). */
const ENTRIES: Record<string, Entry> = {};

const adopt = (at: Document | ShadowRoot, sheet: CSSStyleSheet): void => {
	at.adoptedStyleSheets = [...at.adoptedStyleSheets, sheet];
};

const drop = (at: Document | ShadowRoot, sheet: CSSStyleSheet): void => {
	at.adoptedStyleSheets = at.adoptedStyleSheets.filter((each) => each != sheet);
};

/**
 * Installs `file`'s CSS and fonts for `root` (its document `doc`), or counts it once more; returns its release (once;
 * the last one takes them away). Sanitised (`sheets`) once per root class.
 */
export const install = (doc: Document, root: Element, file: RupaFile): (() => void) => {
	const key = `.${file.root}`;
	const node = root.getRootNode();
	const at = "adoptedStyleSheets" in node ? (node as Document | ShadowRoot) : doc;
	let entry = ENTRIES[key];
	if (!entry) {
		// Every side effect before the entry is kept: one that throws leaves no entry a later file would share.
		const [sheet, documentSheet, faces] = sheets(file.css, file.root);
		const links = file.fonts.map((url) => {
			const link = doc.createElement("link");
			link.rel = "stylesheet";
			link.href = url;
			return link;
		});
		doc.head.append(...links);
		adopt(doc, documentSheet);
		for (const face of faces) {
			doc.fonts.add(face);
			face.loaded.then(noop, noop);
		}
		entry = ENTRIES[key] = {
			players_: 0,
			sheet_: sheet,
			documentSheet_: documentSheet,
			roots_: new Map(),
			faces_: faces,
			links_: links,
		};
	}
	const held = entry.roots_.get(at) ?? 0;
	if (!held) adopt(at, entry.sheet_);
	entry.roots_.set(at, held + 1);
	entry.players_++;
	let done = 0;
	return guard(0, (): void => {
		if (done++) return;
		const left = entry!.roots_.get(at)! - 1;
		if (left) entry!.roots_.set(at, left);
		else {
			entry!.roots_.delete(at);
			drop(at, entry!.sheet_);
		}
		if (--entry!.players_) return;
		delete ENTRIES[key];
		drop(doc, entry!.documentSheet_);
		for (const face of entry!.faces_) doc.fonts.delete(face);
		for (const link of entry!.links_) link.remove();
	});
};
