// @vitest-environment jsdom
// `/element`'s effect in jsdom: every snippet root of the page that has a table is mounted when the
// entry is imported and again after `DOMContentLoaded` (once each); a root another copy of the player holds keeps that
// player; `rupa-player` already defined by another copy or version stays that one's, and nothing throws.
import { beforeAll, describe, expect, it, vi } from "vitest";

import type { Root } from "../core/mount";

class Other extends HTMLElement {}

const json = (cls: string) =>
	`<script type="application/json" data-rupa-data="${cls}">{"v":1,"r":"${cls}","e":null,"w":0,"m":0,"s":[],"t":[],"p":[]}</script>`;

const roots = (selector: string) => [...document.querySelectorAll<Root>(selector)];

const held = { destroy: () => {} };

beforeAll(async () => {
	document.body.innerHTML = `
		<div class="a" data-rupa id="a1"></div>
		<div class="a" data-rupa id="a2"></div>
		<div class="a" id="plain"></div>
		<div class="b" data-rupa id="b"></div>
		<div class="c" data-rupa id="c"></div>
		<div class="b" data-rupa id="other"></div>
		${json("a")}${json("b")}
		<script type="application/json" data-rupa-data="">{}</script>
		<script type="text/plain" data-rupa-data="c">{}</script>`;
	(document.getElementById("other") as Root).rupa = held as never;
	// Another copy (or version) of the player defined the name first.
	customElements.define("rupa-player", Other);
	// The page is still parsed: the effect waits for DOMContentLoaded too.
	Object.defineProperty(document, "readyState", { configurable: true, value: "loading" });
	await import("../element");
});

describe("/element's effect", () => {
	it("mounts every root of the page with a table, now; a root held by another copy keeps its player", () => {
		expect(
			roots("[data-rupa]")
				.filter((root) => root.rupa)
				.map((root) => root.id),
		).toEqual(["a1", "a2", "b", "other"]);
		expect((document.getElementById("other") as Root).rupa).toBe(held);
		expect((document.getElementById("plain") as Root).rupa).toBeUndefined();
		expect((document.getElementById("c") as Root).rupa).toBeUndefined();
	});

	it("leaves rupa-player to the copy that defined it", () => {
		expect(customElements.get("rupa-player")).toBe(Other);
	});

	it("mounts again after DOMContentLoaded (the roots parsed since), each root once", async () => {
		const a1 = (document.getElementById("a1") as Root).rupa;
		document.body.insertAdjacentHTML("beforeend", '<div class="a" data-rupa id="late"></div>');
		document.dispatchEvent(new Event("DOMContentLoaded"));
		expect((document.getElementById("late") as Root).rupa).toBeTruthy();
		expect((document.getElementById("a1") as Root).rupa).toBe(a1);
		// Once: a later event mounts nothing more.
		document.body.insertAdjacentHTML("beforeend", '<div class="a" data-rupa id="later"></div>');
		document.dispatchEvent(new Event("DOMContentLoaded"));
		expect((document.getElementById("later") as Root).rupa).toBeUndefined();
	});

	it("run again (a second copy of the entry): no throw, the name still the first copy's", async () => {
		const { start } = await import("./define");
		Object.defineProperty(document, "readyState", { configurable: true, value: "complete" });
		expect(() => start()).not.toThrow();
		expect(customElements.get("rupa-player")).toBe(Other);
		expect((document.getElementById("later") as Root).rupa).toBeTruthy();
	});

	it("without customElements (a document of its own), still mounts the page's roots", async () => {
		const { start } = await import("./define");
		vi.stubGlobal("customElements", undefined);
		document.body.insertAdjacentHTML("beforeend", '<div class="b" data-rupa id="bare"></div>');
		expect(() => start()).not.toThrow();
		expect((document.getElementById("bare") as Root).rupa).toBeTruthy();
		vi.unstubAllGlobals();
	});

	it("without a document (a worker, a server), does nothing", async () => {
		const { start } = await import("./define");
		const page = document;
		vi.stubGlobal("document", undefined);
		expect(start()).toBeUndefined();
		vi.unstubAllGlobals();
		expect(document).toBe(page);
	});
});
