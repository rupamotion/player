// The `Player` in Chromium: `root.rupa`, its getters, `play` / `pause` / `seek` / `speed`, the events,
// the queue of calls made from a listener, `destroy`, a mount without a table, SMIL under the clock,
// and every other behaviour the core answers. Small hand-written roots and CSS; every wait is on the page's own
// frames. The same behaviours in three engines: `player.parity.browser.test.ts`.
import { afterEach, describe, expect, it, vi } from "vitest";

import type { PlayerData, PlayerState } from "../data";
import { mount } from "./mount";
import type { Player, PlayerEvent, PlayerEventType, Root } from "./mount";

const CSS = `
@keyframes f-move { from { translate: 0px } to { translate: 100px } }
@keyframes f-fade { from { opacity: 1 } to { opacity: 0 } }
.f { display: block; width: 100px; height: 100px }
.f__box { width: 40px; height: 40px }
:where(.f:not([data-rupa-state])) .f__box, :where(.f[data-rupa-state="enter"]) .f__box { animation: f-move 400ms linear both }
:where(.f[data-rupa-state="other"]) .f__box { animation: f-fade 400ms linear both }
:where(.f[data-rupa-state="loop"]) .f__box { animation: f-move 400ms linear both }
:where(.f[data-rupa-state="spin"]) .f__box { animation: f-move 300ms linear infinite }
:where(.f[data-rupa-state="hover"]) .f__box { animation: f-fade 300ms linear both }
:where(.f[data-rupa-state="hover"]) .f__in { animation: f-fade 100ms 400ms linear both }
.f[data-rupa-wait] * { animation-play-state: paused }
`;

const MARKUP = `<div class="f" data-rupa><div class="f__box" tabindex="0"><span class="f__in">x</span></div></div>`;

const ENTER: PlayerState = ["enter", 400, 0, [["enter", 0]], 400];
const OTHER: PlayerState = ["other", 400, 0, [["other", 0]], 400];
const LOOP: PlayerState = ["loop", 400, 0, [["loop", 0]], null, ["loop", 400]];
const SPIN: PlayerState = ["spin", null, 1, [["spin", 0]], null];
const HOVER: PlayerState = ["hover", 300, 0, [["hover", 0]], 300];

const table = (over: Partial<PlayerData> = {}): PlayerData => ({
	v: 1,
	r: "f",
	e: "enter",
	w: 0,
	m: 0,
	s: [ENTER, OTHER, LOOP, SPIN, HOVER],
	t: [["hover", ".f__box", "hover", 1]],
	p: [],
	...over,
});

const containers: HTMLElement[] = [];

afterEach(() => {
	for (const container of containers.splice(0)) {
		for (const root of container.querySelectorAll<Root>("[data-rupa]")) if (root.rupa) root.rupa.destroy();
		container.remove();
	}
	vi.restoreAllMocks();
});

/** A root of `html` (the first `[data-rupa]`) with `css` and `extra` (more markup), in the page. */
function page(html = MARKUP, css = CSS, extra = ""): Root & HTMLElement {
	const container = document.createElement("div");
	container.innerHTML = `<style>${css}</style>${html}${extra}`;
	document.body.append(container);
	containers.push(container);
	return container.querySelector<HTMLElement>("[data-rupa]")!;
}

const now = (): number => document.timeline.currentTime as number;

/** The callbacks this test file gives `requestAnimationFrame`: a spy on the player's own requests leaves them out. */
const ours = new WeakSet<object>();

const frame = (): Promise<void> =>
	new Promise((resolve) => {
		const step = () => resolve();
		ours.add(step);
		requestAnimationFrame(step);
	});

async function until(ok: () => boolean, label: string, ms = 3000): Promise<void> {
	const end = performance.now() + ms;
	while (!ok()) {
		if (performance.now() > end) throw new Error(`timed out: ${label}`);
		await frame();
	}
}

async function wait(ms: number): Promise<void> {
	const end = now() + ms;
	await until(() => now() >= end, `${ms} ms`);
}

/** A task later: what the player queued from a listener has run. */
const task = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

/** Each event of `types` the player sends, as `type` or `type:state`. */
function heard(player: Player, types: readonly PlayerEventType[] = ["statechange", "complete", "play", "pause"]) {
	const list: string[] = [];
	for (const type of types) {
		player.on(type, (event) => list.push(event.type === "statechange" ? `${event.type}:${event.state}` : event.type));
	}
	return list;
}

const box = (root: Element): HTMLElement => root.querySelector(".f__box")!;
const anim = (root: Element): Animation => box(root).getAnimations()[0]!;
const send = (el: Element, type: string): void => void el.dispatchEvent(new PointerEvent(type));

describe("the Player", () => {
	it("is root.rupa: its root, its states, the state that plays, its chain's length, its clock", async () => {
		const root = page();
		const player = mount(root, table());
		expect(root.rupa).toBe(player);
		expect(player.root).toBe(root);
		expect(player.states).toEqual(["enter", "other", "loop", "spin", "hover"]);
		expect(player.state).toBe("enter");
		expect(player.duration).toBe(400);
		expect(player.paused).toBe(false);
		expect(player.speed).toBe(1);
		const at = player.time;
		await wait(60);
		expect(player.time).toBeGreaterThanOrEqual(at + 50);
		player.play("loop");
		expect(player.duration).toBeNull();
		player.play("spin");
		expect(player.duration).toBeNull();
		// Without a default chain, a root without the attribute has no state.
		const none = page();
		const without = mount(none, table({ e: null }));
		expect(without.state).toBeNull();
		expect(without.duration).toBeNull();
	});

	it("play(state) plays it from 0 (as the attribute does); an unknown one is a RangeError; null is the default chain", () => {
		const root = page();
		const player = mount(root, table());
		const list = heard(player);
		const dom: (string | null)[] = [];
		root.addEventListener("rupastatechange", (event) =>
			dom.push((event as CustomEvent<{ state: string | null }>).detail.state),
		);
		const seen: PlayerEvent[] = [];
		player.on("statechange", (event) => seen.push(event));
		player.play("other");
		expect(player.state).toBe("other");
		expect(root.getAttribute("data-rupa-state")).toBe("other");
		expect(player.time).toBeLessThan(20);
		expect(seen[0]).toEqual({ type: "statechange", player, state: "other" });
		expect(() => player.play("nope")).toThrow(RangeError);
		expect(() => player.play(7 as unknown as string)).toThrow(RangeError);
		expect(player.state).toBe("other");
		player.play(null);
		expect(player.state).toBe("enter");
		expect(root.hasAttribute("data-rupa-state")).toBe(false);
		expect(list).toEqual(["statechange:other", "statechange:enter"]);
		expect(dom).toEqual(["other", "enter"]);
		// Without a state, a player that plays does nothing.
		player.play();
		expect(list).toHaveLength(2);
	});

	it("pause freezes the animations and the clock; play goes on from there; each sends its event once", async () => {
		const root = page();
		const player = mount(root, table());
		const list = heard(player);
		await wait(60);
		player.pause();
		player.pause();
		const at = player.time;
		expect(player.paused).toBe(true);
		expect(anim(root).playState).toBe("paused");
		expect(anim(root).currentTime).toBeCloseTo(at, 5);
		await wait(100);
		expect(player.time).toBe(at);
		expect(anim(root).currentTime).toBeCloseTo(at, 5);
		player.play();
		expect(player.paused).toBe(false);
		expect(anim(root).playState).toBe("running");
		await wait(60);
		expect(player.time).toBeGreaterThanOrEqual(at + 50);
		expect(player.time).toBeLessThan(at + 200);
		expect(Math.abs((anim(root).currentTime as number) - player.time)).toBeLessThan(40);
		expect(list).toEqual(["pause", "play"]);
	});

	it("holds the chain's timer while paused: neither a loop back nor complete comes until it plays", async () => {
		const root = page();
		const player = mount(root, table());
		player.play("loop");
		const list = heard(player);
		player.pause();
		await wait(550);
		expect(list).toEqual(["pause"]);
		player.play();
		await until(() => list.includes("statechange:loop"), "the loop back");
		player.play("other");
		await wait(100);
		player.pause();
		await wait(450);
		expect(list.includes("complete")).toBe(false);
		player.play();
		await until(() => list.includes("complete"), "complete");
	});

	it("plays on any state change, paused or not: a trigger, the attribute, play(state); triggers stay active", async () => {
		const root = page();
		const player = mount(root, table());
		const list = heard(player);
		player.pause();
		send(box(root), "pointerenter");
		expect(player.state).toBe("hover");
		expect(player.paused).toBe(false);
		player.pause();
		root.setAttribute("data-rupa-state", "other");
		await until(() => player.state === "other", "the attribute");
		expect(player.paused).toBe(false);
		player.pause();
		player.play("enter");
		expect(player.paused).toBe(false);
		expect(list).toEqual([
			"pause",
			"play",
			"statechange:hover",
			"pause",
			"play",
			"statechange:other",
			"pause",
			"play",
			"statechange:enter",
		]);
	});

	it("seek goes to a time of the chain, clamped to [0, duration]; one that is not a finite number is a RangeError", () => {
		const root = page();
		const player = mount(root, table());
		player.pause();
		player.seek(100);
		expect(player.time).toBe(100);
		expect(anim(root).currentTime).toBeCloseTo(100, 5);
		player.seek(-50);
		expect(player.time).toBe(0);
		player.seek(9999);
		expect(player.time).toBe(400);
		for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, "100", undefined]) {
			expect(() => player.seek(bad as number)).toThrow(RangeError);
		}
		expect(player.time).toBe(400);
		// Playing, it goes on from there.
		player.play();
		player.seek(200);
		expect(player.time).toBeGreaterThanOrEqual(200);
		expect(player.time).toBeLessThan(230);
		expect(Math.abs((anim(root).currentTime as number) - 200)).toBeLessThan(30);
		// A loop back: to its time, the state kept (no jump to the loop's target). An endless one: no end.
		player.play("loop");
		player.pause();
		player.seek(9999);
		expect([player.state, player.time]).toEqual(["loop", 400]);
		player.play("spin");
		player.pause();
		player.seek(5000);
		expect(player.time).toBe(5000);
	});

	it("speed sets every animation's rate and the timers, and carries to the next states; ≤ 0 or not finite is a RangeError", async () => {
		const root = page();
		const player = mount(root, table());
		player.setSpeed(2);
		expect(player.speed).toBe(2);
		expect(anim(root).playbackRate).toBe(2);
		player.play("other");
		expect(anim(root).playbackRate).toBe(2);
		const list = heard(player, ["complete"]);
		const start = now();
		const at = player.time;
		await wait(100);
		expect(player.time - at).toBeGreaterThan(150);
		await until(() => list.length === 1, "complete at twice the speed");
		expect(now() - start).toBeLessThan(380);
		for (const bad of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, "2"]) {
			expect(() => {
				player.setSpeed(bad as number);
			}).toThrow(RangeError);
		}
		expect(player.speed).toBe(2);
		// `speed` is read-only: `setSpeed` sets it, an assignment throws and changes nothing.
		expect(() => {
			(player as { speed: number }).speed = 3;
		}).toThrow(TypeError);
		expect(player.speed).toBe(2);
		player.setSpeed(0.5);
		player.pause();
		player.setSpeed(0.25);
		expect(player.paused).toBe(true);
		player.play("enter");
		expect(anim(root).playbackRate).toBe(0.25);
	});

	it("sends complete once a finite chain ends, again after a seek back, and never for an endless one", async () => {
		const root = page();
		const player = mount(root, table());
		const list = heard(player, ["complete"]);
		player.play("other");
		await until(() => list.length === 1, "complete");
		await wait(150);
		expect(list).toEqual(["complete"]);
		player.seek(300);
		await until(() => list.length === 2, "complete again");
		player.play("spin");
		await wait(500);
		expect(list).toHaveLength(2);
	});
});

describe("listeners", () => {
	it("on returns what removes it; a listener that throws is reported as an EventTarget's and the player goes on", () => {
		const reported = vi.spyOn(window, "reportError").mockImplementation(() => {});
		const root = page();
		const player = mount(root, table());
		const error = new Error("listener");
		const off = player.on("statechange", () => {
			throw error;
		});
		const list = heard(player, ["statechange"]);
		// Not a function: reported when it is called, as one that throws.
		player.on("statechange", 5 as unknown as () => void);
		player.play("other");
		expect(reported).toHaveBeenCalledWith(error);
		expect(reported.mock.calls[1]![0]).toBeInstanceOf(TypeError);
		expect(list).toEqual(["statechange:other"]);
		expect(player.state).toBe("other");
		off();
		off();
		player.play("enter");
		expect(reported).toHaveBeenCalledTimes(3);
		expect(list).toEqual(["statechange:other", "statechange:enter"]);
	});

	it("queues an API call made from a listener: run after it, in a task of its own, never recursive", async () => {
		const root = page();
		const player = mount(root, table());
		let depth = 0;
		let deepest = 0;
		// What the listener saw right after its calls (an `expect` in a listener would only be reported).
		const inside: unknown[] = [];
		player.on("statechange", (event) => {
			depth++;
			deepest = Math.max(deepest, depth);
			if (event.state === "other") {
				player.play("enter");
				player.pause();
				player.setSpeed(2);
				player.seek(100);
				inside.push(player.state, player.paused, player.speed);
			}
			depth--;
		});
		player.play("other");
		expect(player.state).toBe("other");
		expect(inside).toEqual(["other", false, 1]);
		await task();
		expect([player.state, player.paused, player.speed, player.time]).toEqual(["enter", true, 2, 100]);
		expect(deepest).toBe(1);
		// A wrong call is still its caller's error at once.
		let thrown: unknown;
		player.on("play", () => {
			try {
				player.seek(Number.NaN);
			} catch (error) {
				thrown = error;
			}
		});
		player.play();
		expect(thrown).toBeInstanceOf(RangeError);
	});

	it("destroy in complete lets go of the root (not queued, C30); play in every statechange does not hang the page", async () => {
		const root = page();
		const player = mount(root, table());
		player.on("complete", () => player.destroy());
		player.play("other");
		player.seek(400);
		await until(() => root.rupa === 0, "destroyed after complete");
		const again = mount(root, table());
		let changes = 0;
		again.on("statechange", () => {
			changes++;
			again.play("other");
		});
		again.play("enter");
		await wait(100);
		// One change per task: the page's frames ran meanwhile.
		expect(changes).toBeGreaterThan(1);
		again.destroy();
		const after = changes;
		await wait(50);
		expect(changes).toBe(after);
	});
});

describe("after destroy", () => {
	it("every method is a no-op without an exception, play(state) still sets the attribute, the getters answer", () => {
		const root = page();
		const player = mount(root, table());
		const list = heard(player);
		player.destroy();
		player.destroy();
		expect(root.rupa).toBe(0);
		expect(() => {
			player.pause();
			player.seek(Number.NaN);
			player.setSpeed(-1);
			player.play("nope");
			player.play();
			player.on("play", () => {})();
		}).not.toThrow();
		expect(root.getAttribute("data-rupa-state")).toBe("nope");
		player.play(null);
		expect(root.hasAttribute("data-rupa-state")).toBe(false);
		expect(player.state).toBe("enter");
		expect(player.speed).toBe(1);
		expect(typeof player.time).toBe("number");
		expect(list).toEqual([]);
	});
});

describe("mount", () => {
	it("is idempotent, mounts anew after destroy, keeps two roots apart, and leaves a root another copy holds", () => {
		const one = page();
		const two = page();
		const first = mount(one, table());
		expect(mount(one, table())).toBe(first);
		const second = mount(two, table());
		first.pause();
		expect(second.paused).toBe(false);
		first.destroy();
		const again = mount(one, table());
		expect(again).not.toBe(first);
		expect(second.state).toBe("enter");
		const held = page();
		const theirs = { play: () => {} } as unknown as Player;
		(held as Root).rupa = theirs;
		expect(mount(held, table())).toBe(theirs);
		(held as Root).rupa = undefined;
	});

	it("without data, reads the page's table for the root's class; a malformed one or none: no state, its animations still", async () => {
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		const json = (cls: string, text: string) =>
			`<script type="application/json" data-rupa-data="${cls}">${text}</script>`;
		const root = page(MARKUP, CSS, json("g", "{}") + json("f", JSON.stringify(table())));
		const player = mount(root);
		expect(player.states).toEqual(["enter", "other", "loop", "spin", "hover"]);
		expect(warn).not.toHaveBeenCalled();
		player.destroy();
		const bad = page(MARKUP, CSS, json("f", "{"));
		// The first script for the class is the one read (an earlier container's is in the page too).
		containers[0]!.remove();
		const broken = mount(bad);
		expect(broken.states).toEqual([]);
		expect(broken.state).toBeNull();
		expect(warn).toHaveBeenLastCalledWith("@rupamotion/player: the table's JSON is malformed: it is ignored");
		bad.parentElement!.remove();
		const bare = page();
		const none = mount(bare);
		expect(warn).toHaveBeenLastCalledWith(
			"@rupamotion/player: mount without a table: the root's animations only, no state",
		);
		expect([none.states, none.state, none.duration]).toEqual([[], null, null]);
		// It still controls the root's animations.
		await wait(30);
		none.pause();
		expect(anim(bare).playState).toBe("paused");
		none.seek(5000);
		expect(none.time).toBe(5000);
		none.setSpeed(3);
		none.play();
		expect(anim(bare).playbackRate).toBe(3);
	});

	it("types its states (Player<S>)", () => {
		const root = page();
		const player = mount<"enter" | "other">(root, table());
		const typed = (): void => {
			player.play("other");
			// @ts-expect-error: not a state of this player
			player.play("nope");
			const state: "enter" | "other" | null = player.state;
			void state;
		};
		expect(typed).toBeTypeOf("function");
	});
});

describe("a run back under the clock", () => {
	it("runs back at the speed, freezes with pause, goes on with play, and a seek takes it forward in its state", async () => {
		const root = page();
		const player = mount(root, table());
		const list = heard(player);
		player.setSpeed(2);
		send(box(root), "pointerenter");
		await wait(60);
		send(box(root), "pointerleave");
		const fade = anim(root);
		expect(fade.playbackRate).toBe(-2);
		const inner = root.querySelector(".f__in")!.getAnimations()[0]!;
		expect(inner.playState).toBe("paused");
		player.pause();
		expect(fade.playState).toBe("paused");
		const at = player.time;
		await wait(60);
		expect(player.time).toBe(at);
		player.play();
		expect(fade.playState).toBe("running");
		expect(fade.playbackRate).toBe(-2);
		await wait(20);
		expect(player.time).toBeLessThan(at);
		player.seek(50);
		expect(fade.playbackRate).toBe(2);
		expect(inner.playState).toBe("running");
		await wait(300);
		// The run back taken over: no resume of the default chain.
		expect(player.state).toBe("hover");
		expect(list.filter((event) => event.startsWith("statechange"))).toEqual(["statechange:hover"]);
	});

	it("entered again while it runs back paused, it plays forward", async () => {
		const root = page();
		const player = mount(root, table());
		send(box(root), "pointerenter");
		await wait(60);
		send(box(root), "pointerleave");
		player.pause();
		send(box(root), "pointerenter");
		expect(player.paused).toBe(false);
		expect(anim(root).playbackRate).toBe(1);
		expect(anim(root).playState).toBe("running");
	});

	it("released while paused, it runs back playing", async () => {
		const root = page();
		const player = mount(root, table());
		send(box(root), "pointerenter");
		await wait(60);
		player.pause();
		send(box(root), "pointerleave");
		expect(player.paused).toBe(false);
		expect(anim(root).playbackRate).toBe(-1);
		await until(() => player.state === "enter", "the resume");
	});
});

describe("animations made anew", () => {
	it("get the speed and the pause again when the player reads them: a root hidden and shown restarts its CSS", async () => {
		const root = page();
		const player = mount(root, table());
		player.setSpeed(0.5);
		root.style.display = "none";
		// Read while hidden: the style is computed now, so the hidden root's CSS animations are gone (a frame alone resolves
		// in its callback, before that frame's style, and left the old animation in place when nothing else read it).
		expect(root.getAnimations({ subtree: true })).toEqual([]);
		await frame();
		root.style.display = "";
		const made = anim(root);
		expect(made.playbackRate).toBe(1);
		player.pause();
		expect(made.playState).toBe("paused");
		player.setSpeed(0.25);
		expect(made.playbackRate).toBe(0.25);
		expect(made.currentTime).toBeCloseTo(player.time, 5);
	});
});

describe("the wait", () => {
	it("keeps the clock at 0 and the animations held, whatever the speed; entering the viewport plays, paused or not", async () => {
		const root = page();
		root.style.cssText = "position: fixed; top: 300vh";
		const player = mount(root, table({ w: 1, t: [["inView", ".f", "enter", 0]] }));
		player.setSpeed(2);
		player.pause();
		await wait(50);
		expect(player.time).toBe(0);
		// The CSS holds them; the speed comes with the state that plays.
		expect(anim(root).currentTime).toBe(0);
		expect(anim(root).playbackRate).toBe(1);
		root.style.top = "0";
		await until(() => !player.paused, "in view");
		expect(root.hasAttribute("data-rupa-wait")).toBe(false);
		expect(anim(root).playbackRate).toBe(2);
	});
});

describe("SMIL under the clock", () => {
	const SVG = `<svg class="f" data-rupa data-rupa-state="hover"><path d="M0 0H1"><animate data-rupa-s="hover" data-rupa-b="0.2" attributeName="d" to="M0 0H2" dur="1s" begin="indefinite"/><animate data-rupa-s="other" data-rupa-b="0" attributeName="d" to="M0 0H3" dur="1s" begin="indefinite"/></path></svg>`;

	it("begins a state's animations at their offset, never a negative one, and sets the <svg>'s time from the clock", async () => {
		const begin = vi.spyOn(SVGAnimationElement.prototype, "beginElementAt");
		const root = page(SVG, "");
		const svg = root as unknown as SVGSVGElement;
		const player = mount(root, table({ e: null }));
		expect(begin.mock.calls).toEqual([[0.2]]);
		await wait(50);
		player.pause();
		const base = svg.getCurrentTime() - player.time / 1000;
		player.seek(250);
		expect(svg.getCurrentTime() - base).toBeCloseTo(0.25, 3);
		expect(svg.animationsPaused()).toBe(true);
		player.play();
		expect(svg.animationsPaused()).toBe(false);
		player.play("other");
		expect(begin.mock.calls.at(-1)).toEqual([0]);
		expect(begin.mock.calls.every(([offset]) => offset >= 0)).toBe(true);
	});

	it("drives the <svg> from frames at a speed other than 1, only then, and stops on pause and destroy", async () => {
		const raf = vi.spyOn(window, "requestAnimationFrame");
		const cancel = vi.spyOn(window, "cancelAnimationFrame");
		const root = page(SVG, "");
		const svg = root as unknown as SVGSVGElement;
		const player = mount(root, table({ e: null }));
		const before = raf.mock.calls.length;
		await wait(30);
		// At speed 1 the player asks for no frame: only this test's waits did (counted apart).
		const players = () => raf.mock.calls.slice(before).filter(([callback]) => !ours.has(callback)).length;
		expect(raf.mock.calls.length - before).toBeGreaterThan(0);
		expect(players()).toBe(0);
		player.setSpeed(0.5);
		expect(svg.animationsPaused()).toBe(true);
		const t0 = svg.getCurrentTime();
		const c0 = now();
		await wait(200);
		expect((svg.getCurrentTime() - t0) / ((now() - c0) / 1000)).toBeCloseTo(0.5, 1);
		player.pause();
		expect(cancel).toHaveBeenCalled();
		const held = svg.getCurrentTime();
		await wait(50);
		expect(svg.getCurrentTime()).toBe(held);
		player.play();
		const ticking = raf.mock.results.at(-1)!.value as number;
		cancel.mockClear();
		player.destroy();
		expect(cancel).toHaveBeenCalledWith(ticking);
		player.setSpeed(1);
		// A root taken out while driven: the next frame cleans it up.
		const other = page(SVG, "");
		const driven = mount(other, table({ e: null }));
		driven.setSpeed(2);
		other.remove();
		await wait(50);
		expect(other.rupa).toBe(0);
	});

	it("uses the outer <svg>'s clock, the one every <animate> inside it shares (an HTML root, a nested <svg>)", () => {
		const html = `<div class="f" data-rupa data-rupa-state="hover"><svg class="f__outer"><svg class="f__inner"><path d="M0 0H1"><animate data-rupa-s="hover" data-rupa-b="0" attributeName="d" to="M0 0H2" dur="1s" begin="indefinite"/></path></svg></svg></div>`;
		const root = page(html, "");
		const outer = root.querySelector<SVGSVGElement>(".f__outer")!;
		const inner = root.querySelector<SVGSVGElement>(".f__inner")!;
		const player = mount(root, table({ e: null }));
		const pause = vi.spyOn(SVGSVGElement.prototype, "pauseAnimations");
		player.pause();
		expect(pause.mock.contexts).toEqual([outer]);
		expect(pause.mock.contexts).not.toContain(inner);
	});

	it("under reduced motion begins nothing (the export's block), and the clock still answers", () => {
		vi.spyOn(window, "matchMedia").mockReturnValue(
			Object.assign(new EventTarget(), { matches: true }) as unknown as MediaQueryList,
		);
		const begin = vi.spyOn(SVGAnimationElement.prototype, "beginElementAt");
		const root = page(SVG, "");
		const player = mount(root, table({ e: null, m: 1 }));
		const list = heard(player, ["statechange"]);
		player.play("other");
		player.seek(200);
		expect(begin).not.toHaveBeenCalled();
		expect(list).toEqual(["statechange:other"]);
	});
});
