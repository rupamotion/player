// What a "try to break it" review found in `<rupa-player>`, in Chromium with the real loader (each test fails
// until its fix): a move into a shadow root after the load, and a `src` change during a cloaked load.
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { frame, until } from "../test/browser";
import { boxColor, rupaFile, rupaUrl } from "../test/rupaplay";
import type { RupaPlayerElement } from "./element";

beforeAll(async () => {
	await import("./element");
});

afterEach(() => {
	document.body.replaceChildren();
	vi.restoreAllMocks();
});

/** The element's callbacks done: it read its attributes (a microtask queued before this one). */
const synced = (): Promise<void> => Promise.resolve();

const element = (attributes: Record<string, string>): RupaPlayerElement => {
	const el = document.createElement("rupa-player");
	for (const [name, value] of Object.entries(attributes)) el.setAttribute(name, value);
	document.body.append(el);
	return el;
};

describe("<rupa-player>", () => {
	it("moved into a shadow root after its load (a portal into a web component), or out of it: loaded again there, with its CSS", async () => {
		const file = rupaFile();
		const el = element({ src: await rupaUrl(file) });
		await until(() => !!el.player, "player");
		const first = el.player;
		const before = document.adoptedStyleSheets.length;
		expect(boxColor(el, file.root)).toBe("rgb(1, 2, 3)");
		const host = document.createElement("div");
		document.body.append(host);
		const shadow = host.attachShadow({ mode: "open" });
		shadow.append(el);
		await synced();
		await until(() => !!el.player && el.player !== first, "the load in the shadow root");
		expect(boxColor(el, file.root)).toBe("rgb(1, 2, 3)");
		// Its root sheet moved with it: adopted by the shadow root, no longer by the document.
		expect(shadow.adoptedStyleSheets).toHaveLength(1);
		expect(document.adoptedStyleSheets.length).toBe(before - 1);
		const second = el.player;
		document.body.append(el);
		await synced();
		await until(() => !!el.player && el.player !== second, "the load back in the document");
		expect(boxColor(el, file.root)).toBe("rgb(1, 2, 3)");
		expect(shadow.adoptedStyleSheets).toHaveLength(0);
	});

	it("moved within its root node after its load: its player and its CSS stay", async () => {
		const file = rupaFile();
		const el = element({ src: await rupaUrl(file) });
		await until(() => !!el.player, "player");
		const player = el.player;
		const box = document.createElement("section");
		document.body.append(box);
		box.append(el);
		await synced();
		await frame();
		expect(el.player).toBe(player);
		expect(boxColor(el, file.root)).toBe("rgb(1, 2, 3)");
	});

	it("cloak: a src change during a load keeps the element hidden until the load wanted is installed", async () => {
		// Each `#slow` URL answers when the test says (the network of a real page).
		const fetch = window.fetch.bind(window);
		const answers: (() => void)[] = [];
		vi.spyOn(window, "fetch").mockImplementation((input, init) => {
			const url = String(input);
			if (!url.endsWith("#slow")) return fetch(input, init);
			return new Promise<Response>((resolve) => answers.push(() => resolve(fetch(url.slice(0, -5), init))));
		});
		const one = rupaFile();
		const two = rupaFile();
		const el = element({ cloak: "", src: `${await rupaUrl(one)}#slow` });
		await synced();
		expect(el.style.visibility).toBe("hidden");
		el.setAttribute("src", `${await rupaUrl(two)}#slow`);
		await synced();
		await until(() => answers.length == 2, "both loads asked");
		// The first load answers: no longer wanted, its result is destroyed (its markup stays, its CSS released).
		answers[0]!();
		await until(() => !!el.querySelector(`.${one.root}`), "the stale load's markup");
		for (let i = 0; i < 3; i++) await frame();
		expect(el.player).toBeNull();
		expect(el.style.visibility).toBe("hidden");
		answers[1]!();
		await until(() => !!el.player, "the load wanted");
		expect(el.style.visibility).toBe("");
	});
});
