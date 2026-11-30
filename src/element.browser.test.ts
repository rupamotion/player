// `/element` in Chromium with the real loader: the page's snippet roots
// mounted at the import, `<rupa-player>`'s markup choices (`auto` writes into an empty element, keeps markup that holds
// every class), `cloak`, `rupaready`, a failed load's `rupaerror`, a `src` change, a move after the load (the player
// kept, its CSS too), a disconnect during a load (nothing installed), and the release of what the file installed when it
// is taken out of the page.
import { afterEach, beforeAll, describe, expect, it } from "vitest";

import { frame, until } from "../test/browser";
import { boxColor, rupaFile, rupaUrl } from "../test/rupaplay";
import type { Root } from "./core/mount";
import type { RupaPlayerElement } from "./element";
import type { Player } from "./index";

const data = (r: string) => ({ v: 1, r, e: null, w: 0, m: 0, s: [["s", null, 0, [], 0]], t: [], p: [] });

let snip: Root;

beforeAll(async () => {
	// A page with a snippet of the npm / CDN runtime: its root and its table.
	document.body.innerHTML = `<div class="snip" data-rupa></div>
		<script type="application/json" data-rupa-data="snip">${JSON.stringify(data("snip"))}</script>`;
	snip = document.querySelector(".snip")!;
	await import("./element");
});

afterEach(() => {
	document.body.replaceChildren();
});

/** The element's callbacks done: it read its attributes (a microtask queued before this one). */
const synced = (): Promise<void> => Promise.resolve();

/** A `<rupa-player>` with `attributes` and `html` inside, in the page. */
const element = (attributes: Record<string, string>, html = ""): RupaPlayerElement => {
	const el = document.createElement("rupa-player");
	el.innerHTML = html;
	for (const [name, value] of Object.entries(attributes)) el.setAttribute(name, value);
	document.body.append(el);
	return el;
};

describe("/element in Chromium", () => {
	it("mounted the page's snippet root with its table when imported", () => {
		expect(snip.rupa).toBeTruthy();
		expect((snip.rupa as Player).states).toEqual(["s"]);
		expect(customElements.get("rupa-player")).toBeDefined();
	});

	it("auto: writes the file into an empty element, mounts it, and releases it all when taken out of the page", async () => {
		const file = rupaFile();
		const before = document.adoptedStyleSheets.length;
		const src = await rupaUrl(file);
		const ready = new Promise<CustomEvent<{ player: Player }>>((resolve) =>
			document.addEventListener("rupaready", (event) => resolve(event as CustomEvent<{ player: Player }>), {
				once: true,
			}),
		);
		const el = element({ src });
		const event = await ready;
		const player = el.player!;
		expect(event.target).toBe(el);
		expect(event.detail.player).toBe(player);
		expect(player.root).toBe(el.firstElementChild);
		expect(player.root.className).toBe(file.root);
		expect(player.states).toEqual(["a"]);
		expect(boxColor(el, file.root)).toBe("rgb(1, 2, 3)");
		// The root's sheet and the document's (`@font-face`, `@property`), once.
		expect(document.adoptedStyleSheets.length).toBe(before + 2);
		// Moved in the page: the same player, its CSS kept.
		document.body.prepend(document.createElement("i"), el);
		await synced();
		expect(el.player).toBe(player);
		expect(document.adoptedStyleSheets.length).toBe(before + 2);
		el.remove();
		await synced();
		expect(el.player).toBeNull();
		expect((player.root as Root).rupa).toBe(0);
		expect(document.adoptedStyleSheets.length).toBe(before);
	});

	it("auto keeps markup that holds every class (way 1); keep and cloak", async () => {
		const file = rupaFile();
		const html = `<div class="${file.root}" data-rupa><p class="${file.root}__box">mine</p></div>`;
		const el = element({ src: await rupaUrl(file) }, html);
		const own = el.firstElementChild;
		await until(() => !!el.player, "player");
		expect(el.player!.root).toBe(own);
		expect(el.textContent).toBe("mine");
		const kept = element({ src: await rupaUrl(file), markup: "keep", cloak: "" }, "<b>as is</b>");
		await synced();
		expect(kept.style.visibility).toBe("hidden");
		await until(() => !!kept.player, "kept");
		expect(kept.player!.root).toBe(kept);
		expect(kept.innerHTML).toBe("<b>as is</b>");
		expect(kept.style.visibility).toBe("");
	});

	it("a failed load sends rupaerror from the element, and leaves it as it was", async () => {
		const el = document.createElement("rupa-player");
		el.innerHTML = "<i>fallback</i>";
		const errors: string[] = [];
		el.addEventListener("rupaerror", (event) => errors.push((event as CustomEvent).detail.error.code));
		el.setAttribute("src", await rupaUrl({ format: "other" }));
		document.body.append(el);
		await until(() => errors.length > 0, "rupaerror");
		expect(errors).toEqual(["format"]);
		expect(el.player).toBeNull();
		expect(el.innerHTML).toBe("<i>fallback</i>");
		const bad = element({ src: await rupaUrl(rupaFile()), integrity: "sha256-AAAA" });
		const codes: string[] = [];
		bad.addEventListener("rupaerror", (event) => codes.push((event as CustomEvent).detail.error.code));
		await until(() => codes.length > 0, "integrity");
		expect(codes).toEqual(["integrity"]);
	});

	it("a src change destroys the player and mounts the new file", async () => {
		const one = rupaFile();
		const two = rupaFile();
		const el = element({ src: await rupaUrl(one), markup: "replace" });
		await until(() => !!el.player, "one");
		const first = el.player!;
		el.setAttribute("src", await rupaUrl(two));
		await synced();
		expect(el.player).toBeNull();
		expect((first.root as Root).rupa).toBe(0);
		await until(() => !!el.player, "two");
		expect(el.player!.root.className).toBe(two.root);
		expect(el.querySelectorAll("[data-rupa]")).toHaveLength(1);
	});

	it("taken out during a load: the result is destroyed, nothing stays installed", async () => {
		const file = rupaFile();
		const before = document.adoptedStyleSheets.length;
		const el = element({ src: await rupaUrl(file) });
		await synced();
		el.remove();
		// The load goes on (no AbortSignal): its markup is written, then its player destroyed as it arrives.
		await until(() => !!el.querySelector(`.${file.root}`), "the late load's markup");
		for (let i = 0; i < 4; i++) await frame();
		expect(el.player).toBeNull();
		expect(el.querySelector<Root>(`.${file.root}`)!.rupa).toBe(0);
		expect(document.adoptedStyleSheets.length).toBe(before);
	});
});
