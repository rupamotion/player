// One root's loads on their own: a host made inert loads nothing more. Its callers reach
// it through `guard(host, …)`, so only a direct call shows it; the rest is tested through `<rupa-player>` and
// `<RupaPlayer>` (`./element.test.ts`, `../react/react.test.ts`).
import { describe, expect, it, vi } from "vitest";

import { inert } from "../core/guard";
import { host, load } from "./host";

const loads = vi.hoisted(() => [] as unknown[]);

vi.mock("../file", () => ({
	mountFile: (...args: unknown[]) => {
		loads.push(args);
		return new Promise(() => {});
	},
}));

describe("a root's loads", () => {
	it("an inert host loads nothing more: its result could no longer be destroyed", () => {
		const root = {} as Element;
		const dead = host();
		inert(dead);
		load(dead, [root, "a", "keep"], () => {});
		expect(loads).toEqual([]);
		load(host(), [root, "a", "keep"], () => {});
		expect(loads).toEqual([[root, "a", { markup: "keep", integrity: undefined, cloak: undefined }]]);
	});
});
