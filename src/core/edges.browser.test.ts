// Edge cases found by review (each case failed before its fix) and the real environments, on the core,
// in Chromium: a late mount, reduced motion and SMIL, a run back canceled, a loop under the floor, a listener that
// fires a trigger, SMIL at a speed other than 1, `states`, the inline API's checks, the animations a player lets go
// of, an export without a flow; then a touch (and a pan, a pen, a tap outside that stops
// its events or in a closed shadow root), a page shown again with its run back over, a trigger fired inside an event, a
// background tab, the back / forward cache, reduced motion changed while open, and the clock a resume and a loop back
// take. The same environments in three engines, on the inline copy: `environment.parity.browser.test.ts`. Every wait
// is on the page's own frames; no test asserts how long something took (a delay given to a timer instead).
import { afterEach, describe, expect, it, vi } from "vitest";

import { frame, ours, platform, until, wait } from "../../test/browser";
import type { PlayerData, PlayerState } from "../data";
import { inline } from "../inline";
import { mount } from "./mount";
import type { Player, Root } from "./mount";

const CSS = `
@keyframes f-move { from { translate: 0px } to { translate: 100px } }
@keyframes f-fade { from { opacity: 1 } to { opacity: 0 } }
.f { display: block; width: 100px; height: 100px }
.f__box, .f__item, .f__a, .f__b { width: 40px; height: 40px }
:where(.f:not([data-rupa-state])) .f__box, :where(.f[data-rupa-state="enter"]) .f__box { animation: f-move 400ms linear both }
:where(.f[data-rupa-state="hover"]) .f__box { animation: f-fade 300ms linear both }
:where(.f[data-rupa-state="open"]) .f__btn { animation: f-fade 300ms linear both }
:where(.f[data-rupa-state="item"]) .f__item { animation: f-move 300ms linear both }
:where(.f[data-rupa-state="loop"]) .f__box { animation: f-move 400ms linear both }
:where(.f[data-rupa-state="long"]) .f__box { animation: f-move 1000ms linear both }
.f[data-rupa-wait] * { animation-play-state: paused }
`;

const MARKUP = `<div class="f" data-rupa><div class="f__box"><span class="f__in">x</span></div><button class="f__btn">b</button><div class="f__item" tabindex="0">i</div><p class="f__out">o</p></div>`;

const ENTER: PlayerState = ["enter", 400, 0, [["enter", 0]], 400];
const HOVER: PlayerState = ["hover", 300, 0, [["hover", 0]], 300];
const OPEN: PlayerState = ["open", 300, 0, [["open", 0]], 300];
const ITEM: PlayerState = ["item", 300, 0, [["item", 0]], 300];
const LOOP: PlayerState = ["loop", 400, 0, [["loop", 0]], null, ["loop", 400]];
const LONG: PlayerState = ["long", 1000, 0, [["long", 0]], 1000];

const table = (over: Partial<PlayerData> = {}): PlayerData => ({
	v: 1,
	r: "f",
	e: "enter",
	w: 0,
	m: 0,
	s: [ENTER, HOVER, OPEN, ITEM, LOOP, LONG],
	t: [["hover", ".f__box", "hover", 1]],
	p: [],
	...over,
});

const containers: HTMLElement[] = [];
const cleanups: (() => void)[] = [];

afterEach(() => {
	for (const container of containers.splice(0)) {
		for (const root of container.querySelectorAll<Root>("[data-rupa]")) if (root.rupa) root.rupa.destroy();
		container.remove();
	}
	for (const cleanup of cleanups.splice(0)) cleanup();
	vi.restoreAllMocks();
});

function page(html = MARKUP, css = CSS): Root & HTMLElement {
	const container = document.createElement("div");
	container.innerHTML = `<style>${css}</style>${html}`;
	document.body.append(container);
	containers.push(container);
	return container.querySelector<HTMLElement>("[data-rupa]")!;
}

const now = (): number => document.timeline.currentTime as number;

function heard(player: Player): string[] {
	const list: string[] = [];
	for (const type of ["statechange", "complete", "play", "pause"] as const) {
		player.on(type, (event) => list.push(type === "statechange" ? `${type}:${event.state}` : type));
	}
	return list;
}

const send = (el: Element, type: string, init: PointerEventInit & FocusEventInit = {}): void => {
	el.dispatchEvent(
		type.startsWith("focus")
			? new FocusEvent(type, init)
			: type.startsWith("mouse") || type === "click"
				? new MouseEvent(type, { bubbles: true, ...init })
				: new PointerEvent(type, { bubbles: type !== "pointerenter" && type !== "pointerleave", ...init }),
	);
};

const box = (root: Element): HTMLElement => root.querySelector(".f__box")!;
const anim = (el: Element): Animation => el.getAnimations()[0]!;
const all = (root: Element): Animation[] => root.getAnimations({ subtree: true });

/** The rounding of a time written as a start time and read back (`now - t`, then `now - start`): far below a frame. */
const ROUNDING = 1e-6;

/** The player's own `requestAnimationFrame` requests from now on (this file's are left out). */
function frames(): () => number {
	const spy = vi.spyOn(window, "requestAnimationFrame");
	const before = spy.mock.calls.length;
	return () => spy.mock.calls.slice(before).filter(([callback]) => !ours.has(callback)).length;
}

/** `document.hidden` as a background tab reports it, and the `visibilitychange` the page then gets. */
function tab(hidden: boolean): void {
	vi.spyOn(document, "hidden", "get").mockReturnValue(hidden);
	document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));
}

/** A media query list for reduced motion that the test turns on and off, with its `change` event. */
function reducedMotion(on: boolean) {
	const list = new EventTarget() as MediaQueryList & { matches: boolean };
	list.matches = on;
	vi.spyOn(window, "matchMedia").mockReturnValue(list);
	return (next: boolean) => {
		list.matches = next;
		list.dispatchEvent(new Event("change"));
	};
}

describe("a late mount", () => {
	it("takes the state's time from an animation still running, not one that has ended: nothing goes back", async () => {
		const css = `
@keyframes g-a { to { opacity: 0.5 } }
@keyframes g-b { to { translate: 100px } }
.g__a, .g__b { width: 10px; height: 10px }
:where(.g:not([data-rupa-state])) .g__a { animation: g-a 100ms linear both }
:where(.g:not([data-rupa-state])) .g__b { animation: g-b 600ms 100ms linear both }`;
		const root = page(`<div class="g" data-rupa><i class="g__a"></i><i class="g__b"></i></div>`, css);
		const b = anim(root.querySelector(".g__b")!);
		await until(() => (b.currentTime as number) >= 300, "the second clip under way");
		const before = b.currentTime as number;
		const player = mount(root, {
			...table({ r: "g", e: "go", t: [] }),
			s: [
				[
					"go",
					100,
					0,
					[
						["go", 0],
						["more", 100],
					],
					700,
				],
			],
		});
		expect(b.currentTime as number).toBeGreaterThanOrEqual(before - ROUNDING);
		expect(player.time).toBeGreaterThanOrEqual(before - ROUNDING);
	});
});

describe("reduced motion and SMIL", () => {
	it("keeps the <svg>'s clock where it is on a state change: the default chain's SMIL does not replay", async () => {
		reducedMotion(true);
		const svg = `<svg class="f" data-rupa><path d="M0 0H1"><animate data-rupa-s="enter" attributeName="d" to="M0 0H2" dur="1s" begin="0s" fill="freeze"/></path><rect class="f__box" width="10" height="10"/></svg>`;
		const root = page(svg, "");
		const clock = root as unknown as SVGSVGElement;
		const player = mount(root, table({ m: 1 }));
		await wait(150);
		const before = clock.getCurrentTime();
		send(box(root), "pointerenter");
		expect(clock.getCurrentTime()).toBeGreaterThanOrEqual(before - ROUNDING);
		player.pause();
		player.seek(0);
		expect(clock.getCurrentTime()).toBeGreaterThanOrEqual(before - ROUNDING);
	});
});

describe("a run back canceled", () => {
	it("ends as if it had: the state it returns to plays, the clock stays at 0 or more, and no animation is revived", async () => {
		const root = page();
		const player = mount(root, table());
		send(box(root), "pointerenter");
		await wait(80);
		send(box(root), "pointerleave");
		root.style.display = "none";
		void getComputedStyle(root).display;
		// Before the rejection's continuation: a call on the canceled animations must not revive them.
		player.pause();
		player.play();
		await wait(50);
		root.style.display = "";
		await wait(50);
		expect(player.state).toBe("enter");
		expect(player.time).toBeGreaterThanOrEqual(0);
		player.pause();
		player.play();
		expect(all(root).every((a) => a.playbackRate > 0 && a.playState === "running")).toBe(true);
	});
});

describe("the loop's floor", () => {
	it("does not loop at 15 ms or less, nor a loop time that is not a number (an inline table edited by hand)", async () => {
		const root = page();
		const sent: (string | null)[] = [];
		root.addEventListener("rupastatechange", (event) => sent.push((event as CustomEvent).detail.state));
		mount(root, table({ s: [["enter", 0, 0, [["enter", 0]], null, ["enter", 0]]] }));
		await wait(150);
		expect(sent).toEqual([]);
		(root.rupa as Player).destroy();
		inline(table({ s: [["enter", 0, 0, [["enter", 0]], null, ["enter", "x" as unknown as number]]] }), 1);
		await wait(150);
		expect(sent).toEqual([]);
		// A chain of length 0 still completes once.
		const player = mount(page(), table({ s: [["enter", 0, 0, [["enter", 0]], 0]] }));
		const list = heard(player);
		await wait(100);
		expect(list).toEqual(["complete"]);
	});
});

describe("a listener that fires a trigger", () => {
	it("starts its state after the other's start, with the right trigger: its release runs back to the first", async () => {
		const root = page();
		const item = root.querySelector(".f__item")!;
		const player = mount(
			root,
			table({
				t: [
					["click", ".f__btn", "open", 1],
					["hover", ".f__item", "item", 1],
				],
			}),
		);
		const list = heard(player);
		let first = true;
		player.on("statechange", (event) => {
			// The accessibility pattern: the menu's first item focused once it opens.
			if (event.state === "open" && first) {
				first = false;
				send(item, "focusin");
			}
		});
		root.querySelector<HTMLElement>(".f__btn")!.click();
		// The focus in the listener: its trigger runs after the event, in a task of its own.
		expect(player.state).toBe("open");
		await until(() => player.state === "item", "the item's trigger");
		await wait(60);
		send(item, "focusout", { relatedTarget: document.body });
		expect(anim(item).playbackRate).toBe(-1);
		await until(() => player.state === "open", "the run back to the menu");
		expect(list.filter((x) => x.startsWith("statechange"))).toEqual([
			"statechange:open",
			"statechange:item",
			"statechange:open",
		]);
	});
});

describe("SMIL at a speed other than 1", () => {
	const SVG = `<svg class="f" data-rupa><path d="M0 0H1"><animate data-rupa-s="hover" data-rupa-b="0" attributeName="d" to="M0 0H2" dur="1s" begin="indefinite"/></path><rect class="f__box" width="10" height="10"/></svg>`;
	const FADE = `@keyframes s-fade { to { opacity: 0 } } :where(.f[data-rupa-state="hover"]) .f__box { animation: s-fade 300ms linear both }`;

	it("runs SMIL on forward during a run back, and asks for no frame once a finite chain has ended", async () => {
		const root = page(SVG, FADE);
		const clock = root as unknown as SVGSVGElement;
		const player = mount(root, table({ e: null }));
		player.setSpeed(2);
		send(box(root), "pointerenter");
		await wait(200);
		send(box(root), "pointerleave");
		const at = clock.getCurrentTime();
		await wait(50);
		expect(clock.animationsPaused()).toBe(false);
		expect(clock.getCurrentTime()).toBeGreaterThan(at);
		// The hover clip (300 ms) at speed 2 ends at 150 ms: then the frames stop.
		await until(() => player.state === null, "the resume");
		player.play("hover");
		await wait(250);
		const count = frames();
		await wait(60);
		expect(count()).toBe(0);
		// A seek back drives it again.
		player.seek(0);
		await wait(30);
		expect(count()).toBeGreaterThan(0);
	});

	it("runs the CSS and SMIL on together at speed 1, as the CSS alone plays, when destroyed at another", () => {
		const root = page(SVG, FADE);
		root.setAttribute("data-rupa-state", "hover");
		const player = mount(root, table({ e: null }));
		player.setSpeed(2);
		expect((root as unknown as SVGSVGElement).animationsPaused()).toBe(true);
		expect(all(root).map((a) => a.playbackRate)).toEqual([2]);
		player.destroy();
		expect((root as unknown as SVGSVGElement).animationsPaused()).toBe(false);
		expect(all(root).map((a) => a.playbackRate)).toEqual([1]);
		expect(player.speed).toBe(1);
	});
});

describe("what a caller can break", () => {
	it("states is a copy: changing it changes nothing", () => {
		const player = mount(page(), table());
		(player.states as string[]).length = 0;
		expect(player.states).toHaveLength(6);
		expect(() => player.play("hover")).not.toThrow();
		expect(player.state).toBe("hover");
	});

	it("the inline API checks as mount and play do: no root is a TypeError, an unknown state on a mounted root a RangeError", () => {
		const root = page();
		const api = inline(table())!;
		expect(() => api.mount(null as unknown as Element)).toThrow(TypeError);
		expect(() => api.setState(null as unknown as Element, "hover")).toThrow(TypeError);
		// Not mounted: the attribute, as without JavaScript.
		api.setState(root, "nope");
		expect(root.getAttribute("data-rupa-state")).toBe("nope");
		api.mount(root);
		expect(() => api.setState(root, "nope")).toThrow(RangeError);
		api.setState(root, "hover");
		expect((root.rupa as Player).state).toBe("hover");
	});
});

describe("the animations a player lets go of", () => {
	it("drops one the browser canceled at the next sync: a root hidden and shown again and again holds none of them", async () => {
		const root = page();
		const player = mount(root, table({ s: [["enter", null, 1, [["enter", 0]], null]] }));
		const canceled: Animation[] = [];
		for (let n = 0; n < 3; n++) {
			canceled.push(anim(box(root)));
			root.style.display = "none";
			void getComputedStyle(root).display;
			root.style.display = "";
			player.pause();
			player.play();
		}
		const reads = vi.spyOn(Animation.prototype, "playState", "get");
		for (let n = 0; n < 5; n++) {
			player.pause();
			player.play();
		}
		expect(reads.mock.contexts.filter((x) => canceled.includes(x as Animation))).toEqual([]);
	});
});

describe("an export without a flow", () => {
	it("play(state) restarts what its attribute does not drive: an ended animation without a fill and untagged SMIL", async () => {
		const css = `@keyframes h-fade { to { opacity: 0 } } .h__u { animation: h-fade 100ms linear }`;
		const html = `<div class="h" data-rupa><i class="h__u">u</i><svg class="h__svg"><path d="M0 0H1"><animate attributeName="d" to="M0 0H2" dur="1s" begin="0s" fill="freeze"/></path></svg></div>`;
		const root = page(html, css);
		const clock = root.querySelector<SVGSVGElement>(".h__svg")!;
		const player = mount(root, {
			v: 1,
			r: "h",
			e: "fade-in",
			w: 0,
			m: 0,
			s: [["fade-in", 100, 0, [["fade-in", 0]], 100]],
			t: [],
			p: [],
		});
		const unit = root.querySelector(".h__u")!;
		await until(() => unit.getAnimations().length === 0, "the unit's fade to end");
		await wait(100);
		player.play("fade-in");
		expect(unit.getAnimations()).toHaveLength(1);
		expect(anim(unit).currentTime as number).toBeLessThan(20);
		expect(clock.getCurrentTime()).toBeLessThan(0.05);
	});
});

describe("the clock a resume and a loop back take", () => {
	it("a run back's resume takes what is past its end: the state it returns to is on the clock", async () => {
		const root = page();
		const player = mount(root, table());
		await wait(50);
		const left = player.time;
		send(box(root), "pointerenter");
		await wait(60);
		const released = now();
		const t = player.time;
		send(box(root), "pointerleave");
		let resumed: [number, number] | undefined;
		player.on("statechange", () => {
			resumed = [player.time, now()];
		});
		// The page busy past the run back's end (a long task): the frame that ends it comes well after its end.
		const busy = performance.now() + t + 80;
		while (performance.now() < busy);
		await until(() => resumed !== undefined, "the resume");
		const [time, at] = resumed!;
		expect(at - released - t).toBeGreaterThan(40);
		expect(time).toBeCloseTo(left + (at - released - t), 3);
	});
});

/** A tap as a phone sends it: the pointer events of a touch that does not move (composed, as the browser's). */
const tap = (el: Element, pointerType = "touch"): void => {
	for (const type of ["pointerover", "pointerenter", "pointerdown", "pointerup", "pointerout", "pointerleave"]) {
		send(el, type, { pointerType, composed: true });
	}
};

/** A pan (a scroll) that starts on `el`: the browser takes the gesture, `pointercancel` and no `pointerup`. */
const pan = (el: Element): void => {
	for (const type of ["pointerover", "pointerenter", "pointerdown", "pointercancel", "pointerout", "pointerleave"]) {
		send(el, type, { pointerType: "touch", composed: true });
	}
};

describe("a timer run before the timeline reached its time", () => {
	it("sets it again: a loop back never restarts early, it restarts on the clock", async () => {
		const native = window.setTimeout.bind(window);
		const root = page();
		const player = mount(root, table());
		// The timeline moves with the frames, a timer with the wall clock: this one runs at once, before the loop's time.
		vi.spyOn(window, "setTimeout").mockImplementationOnce(((handler: () => void) =>
			native(handler, 0)) as typeof setTimeout);
		const start = now();
		player.play("loop");
		let looped: [number, number] | undefined;
		player.on("statechange", () => {
			looped ??= [player.time, now()];
		});
		await frame();
		await frame();
		expect(looped).toBeUndefined();
		await until(() => looped !== undefined, "the loop back");
		const [time, at] = looped!;
		expect(at - start).toBeGreaterThanOrEqual(400);
		expect(time).toBeCloseTo((at - start - 400) % 400, 3);
	});
});

describe("a touch", () => {
	it("a tap turns a hover on, the emulated mouse events after it change nothing, a tap outside releases it", async () => {
		const root = page();
		const player = mount(root, table());
		const list = heard(player);
		const el = box(root);
		const out = root.querySelector(".f__out")!;
		const touch = { pointerType: "touch" };
		tap(el);
		for (const type of ["mouseover", "mouseenter", "mousemove", "mousedown", "mouseup", "click", "mouseout"]) {
			send(el, type);
		}
		expect(player.state).toBe("hover");
		await wait(60);
		expect(anim(el).playbackRate).toBe(1);
		// Tapped again: still on.
		tap(el);
		expect(anim(el).playbackRate).toBe(1);
		// A tap outside: decided at its end, then it runs back.
		send(out, "pointerdown", touch);
		expect(anim(el).playbackRate).toBe(1);
		send(out, "pointerup", touch);
		expect(anim(el).playbackRate).toBe(-1);
		await until(() => player.state === "enter", "the resume");
		expect(list.filter((x) => x.startsWith("statechange"))).toEqual(["statechange:hover", "statechange:enter"]);
		// A tap outside with nothing touched changes nothing; a mouse still leaves at once (released in the frame it
		// entered, nothing has played: it returns at once).
		send(document.body, "pointerup", touch);
		expect(player.state).toBe("enter");
		send(el, "pointerenter", { pointerType: "mouse" });
		expect(player.state).toBe("hover");
		send(el, "pointerleave", { pointerType: "mouse" });
		expect(player.state).toBe("enter");
	});

	it("a pan that starts on the element turns nothing on, and a pan elsewhere releases nothing", async () => {
		const root = page();
		const player = mount(root, table());
		const list = heard(player);
		const el = box(root);
		pan(el);
		expect(player.state).toBe("enter");
		tap(el);
		expect(player.state).toBe("hover");
		pan(root.querySelector(".f__out")!);
		pan(el);
		await wait(30);
		expect([player.state, anim(el).playbackRate]).toEqual(["hover", 1]);
		expect(list.filter((x) => x.startsWith("statechange"))).toEqual(["statechange:hover"]);
	});

	it("a pen taps as a finger does: the hover stays on at its lift, until a tap outside", async () => {
		const root = page();
		const player = mount(root, table());
		const el = box(root);
		tap(el, "pen");
		expect(player.state).toBe("hover");
		await wait(30);
		expect(anim(el).playbackRate).toBe(1);
		tap(root.querySelector(".f__out")!, "pen");
		expect(anim(el).playbackRate).toBe(-1);
	});

	it("a tap outside on an element that stops its pointer events still releases", async () => {
		const root = page();
		mount(root, table());
		const el = box(root);
		const out = root.querySelector(".f__out")!;
		// A carousel or a drag library: its own pointer events stop at it.
		for (const type of ["pointerdown", "pointerup"]) out.addEventListener(type, (event) => event.stopPropagation());
		tap(el);
		await wait(30);
		tap(out);
		expect(anim(el).playbackRate).toBe(-1);
	});

	it("in a closed shadow root a tap on the element keeps the hover on, a tap beside it releases", async () => {
		const host = document.createElement("div");
		const shadow = host.attachShadow({ mode: "closed" });
		shadow.innerHTML = `<style>${CSS}</style>${MARKUP}`;
		document.body.append(host);
		const root = shadow.querySelector<HTMLElement>("[data-rupa]")!;
		const player = mount(root, table());
		cleanups.push(() => {
			player.destroy();
			host.remove();
		});
		const el = box(root);
		tap(el);
		expect(player.state).toBe("hover");
		await wait(30);
		tap(el);
		expect([player.state, anim(el).playbackRate]).toEqual(["hover", 1]);
		tap(shadow.querySelector(".f__out")!);
		expect(anim(el).playbackRate).toBe(-1);
	});
});

describe("a page shown again with its run back over", () => {
	it("does not replay the run back: its animations stay at their start, the state it returns to resumes", async () => {
		const root = page();
		const player = mount(root, table());
		send(box(root), "pointerenter");
		await wait(100);
		send(box(root), "pointerleave");
		await frame();
		const back = all(root).filter((a) => a.playbackRate < 0);
		expect(back).toHaveLength(1);
		// Frozen past its end: the animations at their start, their `finished` not sent yet; `pageshow` in the same task.
		for (const a of back) a.currentTime = 0;
		window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
		expect(back.map((a) => a.currentTime)).toEqual([0]);
		player.pause();
		player.play();
		expect(back.map((a) => a.currentTime)).toEqual([0]);
		await frame();
		expect(player.state).toBe("enter");
		expect(all(root).every((a) => a.playbackRate > 0)).toBe(true);
	});
});

describe("a trigger fired from inside an event", () => {
	const MENU = table({
		t: [
			["click", ".f__btn", "open", 1],
			["hover", ".f__item", "item", 1],
		],
	});

	it("runs after it: every typed listener sees the states in order, the last one the state that plays", async () => {
		const root = page();
		const item = root.querySelector(".f__item")!;
		const player = mount(root, MENU);
		const seen: (string | null)[] = [];
		const dom: string[] = [];
		let first = true;
		player.on("statechange", (event) => {
			if (event.state === "open" && first) {
				first = false;
				send(item, "focusin");
			}
		});
		// A listener after the one that focuses (an `aria-expanded`, a badge): it must end on the state that plays.
		player.on("statechange", (event) => seen.push(event.state));
		root.addEventListener("rupastatechange", (event) => dom.push((event as CustomEvent).detail.state));
		root.querySelector<HTMLElement>(".f__btn")!.click();
		await until(() => player.state === "item", "the item");
		expect(seen).toEqual(["open", "item"]);
		expect(dom).toEqual(["open", "item"]);
	});

	it("fired from a DOM rupastatechange listener: the typed listeners get each state once, in order", async () => {
		const root = page();
		const item = root.querySelector(".f__item")!;
		const player = mount(root, MENU);
		const seen: (string | null)[] = [];
		let first = true;
		root.addEventListener("rupastatechange", (event) => {
			if ((event as CustomEvent).detail.state === "open" && first) {
				first = false;
				send(item, "focusin");
			}
		});
		player.on("statechange", (event) => seen.push(event.state));
		root.querySelector<HTMLElement>(".f__btn")!.click();
		await until(() => player.state === "item", "the item");
		expect(seen).toEqual(["open", "item"]);
	});
});

describe("a background tab and the back / forward cache", () => {
	it("on visible again, the chain goes on from the clock, not from the timer the browser held back", async () => {
		const timers = platform();
		const root = page();
		const player = mount(root, table());
		player.play("long");
		const list = heard(player);
		tab(true);
		timers.hold(true);
		await wait(1100);
		expect(list).toEqual([]);
		// Visible again: the browser lets the timers run (the held one with the delay it had left, about 1000 ms); the
		// re-sync sets the chain's timer again from the clock, at its floor (the delay, not the time it takes).
		timers.hold(false);
		expect(timers.delays()).toHaveLength(1);
		expect(timers.delays()[0]).toBeGreaterThan(900);
		tab(false);
		expect(timers.delays()).toEqual([16]);
		await until(() => list.includes("complete"), "complete");
		expect(player.time).toBe(1000);
	});

	it("a loop back held back takes the time past it: within its loop", async () => {
		const timers = platform();
		const root = page();
		const player = mount(root, table());
		const start = now();
		player.play("loop");
		let looped: [number, number] | undefined;
		player.on("statechange", () => {
			looped ??= [player.time, now()];
		});
		timers.hold(true);
		tab(true);
		await wait(1000);
		const woke = now();
		timers.hold(false);
		tab(false);
		expect(timers.delays()).toEqual([16]);
		await until(() => looped !== undefined, "the loop back");
		// What is past the loop's 400, within the loop (not from its start, not past its end). Never before the hold ended;
		// in the frame it ended in, when the re-sync's timer runs before the next frame (the timeline moves with frames).
		const [time, at] = looped!;
		expect(at).toBeGreaterThanOrEqual(woke);
		expect(time).toBeCloseTo((at - start - 400) % 400, 3);
	});

	it("a page shown again from the cache re-syncs its chain, and its observers answer", async () => {
		const timers = platform();
		const root = page();
		const player = mount(root, table());
		player.play("long");
		const list = heard(player);
		await wait(100);
		window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }));
		timers.hold(true);
		await wait(1000);
		timers.hold(false);
		window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
		expect(timers.delays()).toEqual([16]);
		await until(() => list.includes("complete"), "complete");
		root.setAttribute("data-rupa-state", "hover");
		await until(() => player.state === "hover", "the attribute");
	});
});

describe("reduced motion changed while open", () => {
	it("turned off, the state's SMIL begins at the clock's time and its CSS takes the clock; turned on, nothing rewinds", async () => {
		const set = reducedMotion(true);
		const svg = `<svg class="f" data-rupa data-rupa-state="hover"><path d="M0 0H1"><animate data-rupa-s="hover" data-rupa-b="0" attributeName="d" to="M0 0H2" dur="1s" begin="indefinite"/></path></svg>`;
		const begin = vi.spyOn(SVGAnimationElement.prototype, "beginElementAt");
		const root = page(svg, "");
		const clock = root as unknown as SVGSVGElement;
		const player = mount(root, table({ e: null, m: 1 }));
		expect(begin).not.toHaveBeenCalled();
		await wait(100);
		set(false);
		expect(begin).toHaveBeenCalledTimes(1);
		expect(player.time).toBeGreaterThan(90);
		// Begun at the state's time, not from its start.
		const started = root.querySelector<SVGAnimationElement>("animate")!.getStartTime();
		expect(clock.getCurrentTime() - started).toBeCloseTo(player.time / 1000, 2);
		await wait(50);
		const at = clock.getCurrentTime();
		set(true);
		expect(clock.getCurrentTime()).toBeGreaterThanOrEqual(at - ROUNDING);
	});

	it("many re-syncs in a row never move the <svg>'s clock back (C29: Chromium truncates each write to whole µs)", async () => {
		const set = reducedMotion(true);
		const svg = `<svg class="f" data-rupa data-rupa-state="hover"><path d="M0 0H1"><animate data-rupa-s="hover" data-rupa-b="0" attributeName="d" to="M0 0H2" dur="1s" begin="indefinite"/></path></svg>`;
		const root = page(svg, "");
		const clock = root as unknown as SVGSVGElement;
		const player = mount(root, table({ e: null, m: 1 }));
		await wait(50);
		// Paused: the `<svg>`'s clock stands still, so only the player's writes could move it.
		player.pause();
		const at = clock.getCurrentTime();
		for (let i = 0; i < 50; i++) {
			set(true);
			tab(false);
		}
		expect(clock.getCurrentTime()).toBeGreaterThanOrEqual(at - ROUNDING);
	});

	it("a change while the root waits for the viewport begins nothing (the default chain's does), one after the root left cleans it up", () => {
		const set = reducedMotion(true);
		const begin = vi.spyOn(SVGAnimationElement.prototype, "beginElementAt");
		const svg = `<svg class="f" data-rupa><path d="M0 0H1"><animate data-rupa-s="enter" data-rupa-b="0" attributeName="d" to="M0 0H2" dur="1s" begin="indefinite"/></path></svg>`;
		const root = page(svg, "");
		root.style.cssText = "position: fixed; top: 300vh";
		mount(root, table({ m: 1, w: 1, t: [["inView", ".f", "enter", 0]] }));
		// Another root, without the attribute: its default chain's SMIL begins.
		mount(page(svg, ""), table({ m: 1 }));
		set(false);
		expect(begin).toHaveBeenCalledTimes(1);
		root.remove();
		set(true);
		expect(root.rupa).toBe(0);
	});
});
