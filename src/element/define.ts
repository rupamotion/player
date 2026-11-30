// `/element`'s effect: `<rupa-player>` defined when the name is free (another copy or version
// of the player may hold it: its element stays), then every snippet root of the page with a table mounted, now and
// after `DOMContentLoaded` (the core's `mount` returns a root's player when one, of any copy, holds it).
//
// `<rupa-player src markup integrity cloak>` observes all four attributes and whether it is in the page; each callback
// only asks for one sync of the element, a guarded microtask once the callbacks of the task are done (a framework sets
// attributes one at a time; a move is a disconnect and a connect). The sync reads the load wanted now: in the page with
// a `src`, `mountFile(this, src, …)` (`markup` `auto` by default: an empty element gets the file's markup); otherwise
// none. The same load as the last asked keeps the player (a move after the load); another destroys it and loads at once
// (`./host`: a result that comes after it is no longer wanted is destroyed and reports nothing); none destroys it.
// `player` is the `Player` or `null`; `rupaready` (bubbling, `detail.player`) says it came. A failed load's `rupaerror`
// is the loader's own, sent by the element (it is the root); its `detail.src` names the load's `src` (a load replaced
// while in flight still sends it, so a page can tell it from the one it wants). Each lifecycle callback is one call of
// a guarded const (`scripts/fence.ts`): nothing reaches the page.

import { guard } from "../core/guard";
import type { Life } from "../core/guard";
import type { MountFileResult } from "../file";
import { mount } from "../index";
import type { Player } from "../index";
import { host, load, same, stop } from "./host";
import type { Host, Run } from "./host";

/**
 * `<rupa-player>`: a `.rupaplay` file mounted into the element, defined by importing `@rupamotion/player/element` (or
 * loading its CDN script). The element is the player's root container: the file's markup is written into it.
 *
 * Attributes (each change loads again; the element loads while it is in the page and has a `src`):
 *
 * - `src`: the file's URL.
 * - `markup`: `keep`, `replace` or `auto` (the default: an empty element gets the file's markup), as `MountFileOptions`.
 * - `integrity`: the file's `sha256-<base64>` hash, checked before it is read.
 * - `cloak`: present, the element is hidden until the file's CSS is installed (or the load failed).
 *
 * Events:
 *
 * - `rupaready` (bubbles): the file is mounted; `event.detail.player` is the `Player`.
 * - `rupaerror` (does not bubble): the load failed and the element was left as it was; `event.detail.error` is the
 *   `FileError`, `event.detail.src` the `src` of that load (an older load replaced while in flight sends it too).
 *
 * Taken out of the page, the element destroys its player; moved within the same document or shadow root, it keeps it.
 *
 * @example
 * ```html
 * <script type="module" src="https://cdn.jsdelivr.net/npm/@rupamotion/player/dist/element.js"></script>
 * <rupa-player src="/hero.rupaplay" cloak></rupa-player>
 * <script type="module">
 * 	const element = document.querySelector("rupa-player");
 * 	element.addEventListener("rupaready", (event) => event.detail.player.play("intro"));
 * 	element.addEventListener("rupaerror", (event) => console.warn(event.detail.error.code));
 * </script>
 * ```
 */
export interface RupaPlayerElement extends HTMLElement {
	/** The player once the file is mounted; `null` before, after a failure, a change of the load or a disconnect. */
	readonly player: Player | null;
}

declare global {
	interface HTMLElementTagNameMap {
		"rupa-player": RupaPlayerElement;
	}
}

/** An element's loads: `queued_` while its sync is queued, `asked_` the load last asked for (none: `0`). */
type Loads = Host & { queued_?: 0 | 1; asked_?: Run | 0 };

/** Defines `<rupa-player>` if the name is free, and mounts the page's roots (now and after `DOMContentLoaded`). */
export const start = guard(0, (): void => {
	if (typeof document != "object") return;
	if (typeof customElements == "object" && !customElements.get("rupa-player")) {
		const hosts = new WeakMap<Element, Loads>();
		const loadsOf = (element: Element): Loads => {
			let loads = hosts.get(element);
			if (!loads) hosts.set(element, (loads = host()));
			return loads;
		};
		/** The load `element` asks for now; the same as the last keeps it, another replaces it. */
		const sync = (element: Element, loads: Loads): void => {
			loads.queued_ = 0;
			const src = element.getAttribute("src");
			const markup = element.getAttribute("markup");
			const run: Run | 0 =
				element.isConnected && src
					? [
							element,
							src,
							markup == "keep" || markup == "replace" ? markup : "auto",
							element.getAttribute("integrity"),
							element.hasAttribute("cloak"),
							element.getRootNode(),
						]
					: 0;
			if (run && same(run, loads.asked_)) return;
			loads.asked_ = run;
			if (!run) return stop(loads);
			load(loads, run, (result: MountFileResult) => {
				if (result.player) {
					element.dispatchEvent(new CustomEvent("rupaready", { bubbles: true, detail: result }));
				}
			});
		};
		const ask = guard(0, (element: Element) => {
			const loads = loadsOf(element);
			if (!loads.queued_) {
				loads.queued_ = 1;
				queueMicrotask(guard(loads, () => sync(element, loads)));
			}
		});
		const held = guard(0, (element: Element) => loadsOf(element).player_ || null);
		customElements.define(
			"rupa-player",
			class extends HTMLElement {
				// A getter, not a static field: the build target lowers a static field to helper code.
				static get observedAttributes() {
					return ["src", "markup", "integrity", "cloak"];
				}
				connectedCallback() {
					ask(this);
				}
				disconnectedCallback() {
					ask(this);
				}
				attributeChangedCallback() {
					ask(this);
				}
				get player() {
					return held(this);
				}
			},
		);
	}
	const life: Life = { o: [] };
	const scan = guard(life, () => {
		for (const script of document.querySelectorAll('script[type="application/json"][data-rupa-data]')) {
			for (const root of document.getElementsByClassName(script.getAttribute("data-rupa-data")!)) {
				if (root.hasAttribute("data-rupa")) mount(root);
			}
		}
	});
	scan();
	if (document.readyState == "loading") document.addEventListener("DOMContentLoaded", scan, { once: true });
});
