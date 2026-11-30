// `/file` under Trusted Types, in Chromium: the parse takes the `rupa-player` policy's value, the
// policy made once per page (a CSP may refuse a second one). A test file is a page of its own: its first parse is this
// file's. The refused policy: `file-trusted-types-refused.browser.test.ts`.
import { afterEach, describe, expect, it, vi } from "vitest";

import { mountFile } from "./file";
import type { RupaFile } from "./file";

const fileOf = (r: string): RupaFile => ({
	format: "rupaplay",
	version: 1,
	player: "0.0.1",
	root: r,
	classes: [r, `${r}__box`],
	html: `<div class="${r}" data-rupa><p class="${r}__box">file</p></div>`,
	css: `.${r}__box { color: rgb(1, 2, 3) }`,
	fonts: [],
	data: { v: 1, r, e: null, w: 0, m: 0, s: [], t: [], p: [] },
});

const host = (): HTMLElement => document.body.appendChild(document.createElement("div"));

afterEach(() => {
	document.body.replaceChildren();
	vi.unstubAllGlobals();
});

describe("Trusted Types", () => {
	it("parses through the rupa-player policy when the page has Trusted Types, the policy made once", async () => {
		const createHTML = vi.fn((html: string) => html);
		const createPolicy = vi.fn((_name: string, rules: { createHTML: (html: string) => string }) => ({
			createHTML: (html: string) => createHTML(rules.createHTML(html)),
		}));
		vi.stubGlobal("trustedTypes", { createPolicy });
		const root = host();
		const first = await mountFile(root, fileOf("a"), { markup: "replace" });
		const second = await mountFile(host(), fileOf("b"), { markup: "replace" });
		expect(createPolicy).toHaveBeenCalledTimes(1);
		expect(createPolicy.mock.calls[0]![0]).toBe("rupa-player");
		expect(createHTML).toHaveBeenCalledTimes(2);
		expect(root.querySelector("p")!.textContent).toBe("file");
		first.player!.destroy();
		second.player!.destroy();
	});
});
