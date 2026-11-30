// `/file` when the page's Trusted Types refuse the `rupa-player` policy, in Chromium: a plain string
// is parsed instead (the policy asked for once per page: a test file is a page of its own, its first parse is this
// file's); when that is refused too, an `unsupported` error, the root left as it was.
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

const host = (html = ""): HTMLElement => {
	const el = document.body.appendChild(document.createElement("div"));
	el.innerHTML = html;
	return el;
};

afterEach(() => {
	document.body.replaceChildren();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe("Trusted Types refused", () => {
	it("parses a plain string when the policy is refused (asked once); an error when both are", async () => {
		const createPolicy = vi.fn(() => {
			throw new TypeError("refused");
		});
		vi.stubGlobal("trustedTypes", { createPolicy });
		const a = await mountFile(host(), fileOf("a"), { markup: "replace" });
		expect(a.player).toBeDefined();
		const b = await mountFile(host(), fileOf("b"), { markup: "replace" });
		expect(b.player).toBeDefined();
		expect(createPolicy).toHaveBeenCalledTimes(1);
		vi.spyOn(DOMParser.prototype, "parseFromString").mockImplementation(() => {
			throw new TypeError("This document requires 'TrustedHTML' assignment.");
		});
		const root = host("<p>mine</p>");
		const { error } = await mountFile(root, fileOf("c"), { markup: "replace" });
		expect([error!.code, error!.message]).toEqual([
			"unsupported",
			"@rupamotion/player: Trusted Types refused rupa-player",
		]);
		expect(root.innerHTML).toBe("<p>mine</p>");
		a.player!.destroy();
		b.player!.destroy();
	});
});
