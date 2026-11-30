// The table at `mount`'s entry: a hand-edited part is left out with a dev warning, an
// unknown version leaves no table, nothing throws. `find` (the page's JSON script) runs in `mount.browser.test.ts`.
import { afterEach, describe, expect, it, vi } from "vitest";

import type { PlayerData } from "../data";
import { clean, EMPTY, isClass } from "./table";

afterEach(() => {
	vi.restoreAllMocks();
});

const TABLE: PlayerData = {
	v: 1,
	r: "f",
	e: "enter",
	w: 1,
	m: 0,
	s: [
		["enter", 150, 0, [["enter", 0]], 150],
		["spin", null, 1, [["spin", 0]], null],
		["loop", 100, 0, [["loop", 0]], null, ["loop", 100]],
	],
	t: [
		["hover", ".f__box", "spin", 1],
		["click", ".f", "enter", 0],
		["inView", ".f__box", "loop", 0],
	],
	p: [[".f__box", [["opacity", "--rupa-opacity"]]]],
};

const warnings = () => vi.spyOn(console, "warn").mockImplementation(() => {});

describe("clean", () => {
	it("keeps a table the export writes as it is, without a warning", () => {
		const warn = warnings();
		expect(clean(TABLE)).toEqual(TABLE);
		expect(warn).not.toHaveBeenCalled();
	});

	it("leaves out a state, trigger or pose a hand edit broke, and says so in the dev build", () => {
		const warn = warnings();
		const edited = {
			...TABLE,
			s: [
				...TABLE.s,
				["nan", Number.NaN, 0, [], 1],
				["infinite", 1, 0, [], Number.POSITIVE_INFINITY],
				[7, 1, 0, [], 1],
				["chain", 1, 0, "x", 1],
				["loop-bad", 1, 0, [], null, ["loop", "soon"]],
				["loop-not", 1, 0, [], null, "loop"],
				["loop-name", 1, 0, [], null, [1, 1]],
				"state",
			],
			t: [...TABLE.t, ["hover", "div > *", "spin", 1], ["hover", ".f", "nope", 1], ["press", ".f", "spin", 1], null],
			p: [...TABLE.p, ["*", []], [".f", "x"], [".f", [["opacity", 1]]], [".f", ["x"]]],
		};
		expect(clean(edited)).toEqual(TABLE);
		expect(warn.mock.calls.map(([message]) => message)).toEqual([
			"@rupamotion/player: 8 states of the table ignored",
			"@rupamotion/player: 4 triggers of the table ignored",
			"@rupamotion/player: 4 poses of the table ignored",
		]);
	});

	it("leaves out a pose whose variable is not a custom property: a pose writes it on the page's element", () => {
		const warn = warnings();
		const posed = {
			...TABLE,
			p: [
				...TABLE.p,
				[".f", [["color", "background-image"]]],
				[".f", [["color", "-rupa-x"]]],
				[
					".f__box",
					[
						["opacity", "--ok"],
						["color", "color"],
					],
				],
			],
		};
		expect(clean(posed).p).toEqual(TABLE.p);
		expect(warn.mock.calls.map(([message]) => message)).toEqual(["@rupamotion/player: 3 poses of the table ignored"]);
	});

	it("drops a default state it does not know, a root class that is not a class, and lists that are not lists", () => {
		const warn = warnings();
		expect(clean({ ...TABLE, e: "gone", r: "f g", s: "x", t: 1, p: null })).toEqual({
			...TABLE,
			e: null,
			r: "",
			s: [],
			t: [],
			p: [],
		});
		expect(warn.mock.calls.map(([message]) => message)).toEqual([
			"@rupamotion/player: unknown default state gone ignored",
		]);
		expect(clean({ ...TABLE, e: null }).e).toBeNull();
	});

	it("has no table for an unknown version or what is not one, and throws for none", () => {
		const warn = warnings();
		for (const x of [{ ...TABLE, v: 2 }, null, undefined, "table", 1, []]) expect(clean(x)).toBe(EMPTY);
		expect(warn).toHaveBeenCalledTimes(6);
		expect(warn.mock.calls[0]![0]).toBe("@rupamotion/player: unknown table version 2: the table is ignored");
	});

	it("takes one class as a selector, nothing else", () => {
		expect([".f", ".f__box-2", ".f.g", "f", ".f g", "#f", ".", "", 1].map(isClass)).toEqual([
			true,
			true,
			false,
			false,
			false,
			false,
			false,
			false,
			false,
		]);
	});
});
