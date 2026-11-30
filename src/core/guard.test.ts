// The one wrapper of every entry into the player's code: what it passes through, what it catches, and
// the inert player an error leaves.
import { afterEach, describe, expect, it, vi } from "vitest";

import { emit, guard, inert, listen, noop, raise } from "./guard";
import type { Life, Listeners } from "./guard";

afterEach(() => {
	vi.unstubAllGlobals();
	vi.useRealTimers();
});

describe("guard", () => {
	it("passes the arguments through and gives the result", () => {
		const life: Life = { o: [] };
		const add = guard(life, (a: number, b: number) => a + b);
		expect(add(2, 3)).toBe(5);
		expect(life.x).toBeUndefined();
	});

	it("catches an error: the player turns inert, each release runs once, and every later call is a no-op", () => {
		const life: Life = { o: [] };
		const first = vi.fn();
		const second = vi.fn();
		life.o.push(first, second);
		const body = vi.fn((fail: boolean) => {
			if (fail) throw new Error("internal");
			return 1;
		});
		const entry = guard(life, body);
		const other = guard(life, () => 2);
		expect(entry(true)).toBeUndefined();
		expect(life.x).toBe(1);
		expect(first).toHaveBeenCalledTimes(1);
		// Each release is told what was thrown (the player sends its `error` event from one).
		expect(first.mock.calls[0]![0]).toEqual([new Error("internal")]);
		expect(second).toHaveBeenCalledTimes(1);
		expect(entry(false)).toBeUndefined();
		expect(other()).toBeUndefined();
		expect(body).toHaveBeenCalledTimes(1);
		expect(life.o).toEqual([]);
	});

	it("runs every release even when one throws", () => {
		const life: Life = { o: [] };
		const after = vi.fn();
		life.o.push(() => {
			throw new Error("release");
		}, after);
		expect(() => inert(life)).not.toThrow();
		expect(after).toHaveBeenCalledTimes(1);
		expect(life.x).toBe(1);
	});

	it("without a player, swallows the error and stays usable", () => {
		let fail = true;
		const entry = guard(0, () => {
			if (fail) throw new TypeError("bad root");
			return "ok";
		});
		expect(entry()).toBeUndefined();
		fail = false;
		expect(entry()).toBe("ok");
	});

	it("keeps the players apart: one turned inert leaves another running", () => {
		const one: Life = { o: [] };
		const two: Life = { o: [] };
		guard(one, () => {
			throw new Error("one");
		})();
		expect(one.x).toBe(1);
		expect(guard(two, () => 3)()).toBe(3);
	});

	it("runs the check first, outside the catch: its error reaches the caller, the player stays; never once inert", () => {
		const life: Life = { o: [] };
		const body = vi.fn((n: number) => n * 2);
		const entry = guard(life, body, (n: number) => {
			if (!Number.isFinite(n)) throw new RangeError("not finite");
		});
		expect(() => entry(Number.NaN)).toThrow(RangeError);
		expect(body).not.toHaveBeenCalled();
		expect(life.x).toBeUndefined();
		expect(entry(2)).toBe(4);
		inert(life);
		expect(entry(Number.NaN)).toBeUndefined();
		// Without a player too: the check's error is the caller's.
		expect(() =>
			guard(0, noop, () => {
				throw new TypeError("bad");
			})(),
		).toThrow(TypeError);
	});

	it("destroyed (inert without an error), tells the releases nothing", () => {
		const life: Life = { o: [] };
		const release = vi.fn();
		life.o.push(release);
		inert(life);
		expect(release).toHaveBeenCalledWith(undefined);
	});

	it("noop does nothing", () => {
		expect(noop()).toBeUndefined();
	});
});

describe("a developer's listeners", () => {
	it("are called in order for their type, until taken out; taking one out twice leaves the others", () => {
		const list: Listeners<number> = [];
		const calls: string[] = [];
		const offA = listen(list, "play", (n) => calls.push(`a${n}`));
		listen(list, "play", (n) => calls.push(`b${n}`));
		listen(list, "pause", (n) => calls.push(`c${n}`));
		emit(list, "play", 1);
		offA();
		offA();
		emit(list, "play", 2);
		emit(list, "pause", 3);
		expect(calls).toEqual(["a1", "b1", "b2", "c3"]);
		expect(list).toHaveLength(2);
	});

	it("report a listener's error and go on: reportError where there is one", () => {
		const reported = vi.fn();
		vi.stubGlobal("reportError", reported);
		const list: Listeners<number> = [];
		const after = vi.fn();
		const error = new Error("listener");
		listen(list, "play", () => {
			throw error;
		});
		listen(list, "play", after);
		emit(list, "play", 1);
		expect(reported).toHaveBeenCalledWith(error);
		expect(after).toHaveBeenCalledWith(1);
	});

	it("raise hands the error to reportError (every supported browser has it)", () => {
		const reported = vi.fn();
		vi.stubGlobal("reportError", reported);
		const error = new Error("listener");
		raise(error);
		expect(reported).toHaveBeenCalledWith(error);
	});
});
