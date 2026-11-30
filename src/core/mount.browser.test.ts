// The core in Chromium: small hand-written roots and CSS, driven by
// synthetic events: the attribute, hover, click and keys, in view, the wait, a loop, SMIL, reduced motion, the pose a
// state starts from, the run back and its resume, the cleanup, and what an internal error leaves (an inert player,
// nothing thrown into the page). Every wait is on the page's own frames.
import { afterEach, describe, expect, it, vi } from "vitest";

import type { PlayerData, PlayerState, PlayerTrigger } from "../data";
import { inline } from "../inline";
import { mount } from "./mount";
import type { Player, PlayerEvent, Root } from "./mount";

const CSS = `
@keyframes f-grow { from { scale: var(--rupa-scale, 1) } to { scale: 2 } }
@keyframes f-fade { from { opacity: 1 } to { opacity: 0.5 } }
@keyframes f-turn { to { rotate: 1turn } }
.f { display: block; width: 100px; height: 100px }
.f__box { width: 40px; height: 40px }
:where(.f:not([data-rupa-state])) .f__box, :where(.f[data-rupa-state="enter"]) .f__box { animation: f-fade 150ms linear both }
:where(.f[data-rupa-state="hover"]) .f__box { animation: f-grow 200ms linear both }
:where(.f[data-rupa-state="hover"]) .f__in { animation: f-turn 100ms 300ms linear both }
:where(.f[data-rupa-state="hover"]) .f__btn { animation: f-turn 100ms linear infinite }
:where(.f[data-rupa-state="press"]) .f__btn { animation: f-fade 200ms linear both }
:where(.f[data-rupa-state="long"]) .f__box { animation: f-fade 100ms linear both, f-grow 100ms 100ms linear both }
:where(.f[data-rupa-state="spin"]) .f__box { animation: f-turn 300ms linear infinite }
.f[data-rupa-wait] * { animation-play-state: paused }
`;

const MARKUP = `<div class="f" data-rupa><div class="f__box" tabindex="0"><span class="f__in">x</span></div><button class="f__btn">b</button></div>`;

const ENTER: PlayerState = ["enter", 150, 0, [["enter", 0]], 150];
const HOVER: PlayerState = ["hover", 200, 0, [["hover", 0]], 200];
const PRESS: PlayerState = ["press", 200, 0, [["press", 0]], 200];
const SPIN: PlayerState = ["spin", null, 1, [["spin", 0]], null];
/** A chain of two clips: its first ends at 100 ms. */
const LONG: PlayerState = [
	"long",
	100,
	0,
	[
		["long", 0],
		["hover", 100],
	],
	200,
];

const HOVER_BOX: PlayerTrigger = ["hover", ".f__box", "hover", 1];
const CLICK_BTN: PlayerTrigger = ["click", ".f__btn", "press", 1];

/** The CSS without the default chain's animation. */
const NO_DEFAULT = CSS.replace(/^:where\(\.f:not.*$/m, "");

const containers: HTMLElement[] = [];
const cleanups: (() => void)[] = [];

afterEach(() => {
	// Every player of the test destroyed: none of its timers runs into the next test.
	for (const container of containers.splice(0)) {
		for (const root of container.querySelectorAll<Root>("[data-rupa]")) if (root.rupa) root.rupa.destroy();
		container.remove();
	}
	for (const cleanup of cleanups.splice(0)) cleanup();
	vi.restoreAllMocks();
});

/** A root of `html` (the first `[data-rupa]`) with `css`, in the page. */
function page(html = MARKUP, css = CSS): Root & HTMLElement {
	const container = document.createElement("div");
	container.innerHTML = `<style>${css}</style>${html}`;
	document.body.append(container);
	containers.push(container);
	return container.querySelector<HTMLElement>("[data-rupa]")!;
}

const table = (over: Partial<PlayerData> = {}): PlayerData => ({
	v: 1,
	r: "f",
	e: "enter",
	w: 0,
	m: 0,
	s: [ENTER, HOVER, PRESS, SPIN, LONG],
	t: [HOVER_BOX, CLICK_BTN],
	p: [],
	...over,
});

const frame = (): Promise<void> => new Promise((resolve) => requestAnimationFrame(() => resolve()));

async function until(ok: () => boolean, label: string, ms = 3000): Promise<void> {
	const end = performance.now() + ms;
	while (!ok()) {
		if (performance.now() > end) throw new Error(`timed out: ${label}`);
		await frame();
	}
}

/** `ms` on the page's clock. */
async function wait(ms: number): Promise<void> {
	const end = document.timeline.currentTime! as number;
	await until(() => (document.timeline.currentTime as number) >= end + ms, `${ms} ms`);
}

/** The states of each `rupastatechange` the root sends. */
function events(root: Element): (string | null)[] {
	const list: (string | null)[] = [];
	root.addEventListener("rupastatechange", (event) =>
		list.push((event as CustomEvent<{ state: string | null }>).detail.state),
	);
	return list;
}

const send = (el: Element, type: string, init: FocusEventInit = {}): void => {
	el.dispatchEvent(type.startsWith("focus") ? new FocusEvent(type, init) : new PointerEvent(type, init));
};

const box = (root: Element): HTMLElement => root.querySelector(".f__box")!;
const btn = (root: Element): HTMLElement => root.querySelector(".f__btn")!;
const state = (root: Element): string | null => root.getAttribute("data-rupa-state");

/** Errors and unhandled rejections the page reports while a test runs. */
function pageErrors(): unknown[] {
	const list: unknown[] = [];
	const error = (event: ErrorEvent) => list.push(event.error);
	const rejection = (event: PromiseRejectionEvent) => list.push(event.reason);
	window.addEventListener("error", error);
	window.addEventListener("unhandledrejection", rejection);
	cleanups.push(() => {
		window.removeEventListener("error", error);
		window.removeEventListener("unhandledrejection", rejection);
	});
	return list;
}

describe("mount", () => {
	it("mounts a root once, from the state its attribute names, and its destroy lets it mount anew", () => {
		const root = page();
		root.setAttribute("data-rupa-state", "hover");
		const player = mount(root, table());
		expect(player.root).toBe(root);
		expect(player.state).toBe("hover");
		expect(mount(root, table())).toBe(player);
		expect(root.rupa).toBe(player);
		player.destroy();
		expect(root.rupa).toBe(0);
		const again = mount(root, table());
		expect(again).not.toBe(player);
		again.destroy();
	});

	it("plays a state the attribute names from outside, and the default chain when it is taken away", async () => {
		const root = page();
		const sent = events(root);
		mount(root, table());
		root.setAttribute("data-rupa-state", "press");
		await until(() => sent.length === 1, "press");
		expect(sent).toEqual(["press"]);
		expect(state(root)).toBe("press");
		root.removeAttribute("data-rupa-state");
		await until(() => sent.length === 2, "default chain");
		expect(sent).toEqual(["press", "enter"]);
		expect(state(root)).toBeNull();
	});

	it("without a default chain, a root without the attribute has no state and nothing to loop", () => {
		const root = page(MARKUP, NO_DEFAULT);
		const sent = events(root);
		mount(root, table({ e: null }));
		send(box(root), "pointerenter");
		expect(sent).toEqual(["hover"]);
		send(box(root), "pointerleave");
		// Released in the same frame: nothing has played, it returns at once.
		expect(sent).toEqual(["hover", null]);
		expect(state(root)).toBeNull();
	});

	it("reads the root's animations once while it mounts, and again at each later sync", async () => {
		const root = page();
		const read = vi.spyOn(Element.prototype, "getAnimations");
		const player = mount(root, table());
		// One `getAnimations` for the mount: a large export's 2,500 animations cost Chromium about 70 ms a read.
		expect(read).toHaveBeenCalledTimes(1);
		// The animation read then is on the clock.
		const fade = box(root).getAnimations()[0]!;
		player.pause();
		expect(fade.playState).toBe("paused");
		expect(fade.currentTime).toBeCloseTo(player.time, 6);
		// A state made anew is read again: its animations are on the clock too.
		read.mockClear();
		player.play("hover");
		expect(read).toHaveBeenCalled();
		await frame();
		player.pause();
		const grow = box(root).getAnimations()[0]!;
		expect((grow as CSSAnimation).animationName).toBe("f-grow");
		expect(grow.playState).toBe("paused");
		expect(grow.currentTime).toBeCloseTo(player.time, 6);
	});

	it("skips a trigger whose element is not in the root, and listens on the root itself", () => {
		const root = page();
		const sent = events(root);
		mount(
			root,
			table({
				t: [
					["click", ".f__none", "press", 1],
					["click", ".f", "hover", 0],
				],
			}),
		);
		root.click();
		expect(sent).toEqual(["hover"]);
	});
});

describe("hover", () => {
	it("fires once for a pointer and focus together, ignores focus moving inside, and runs back on the last leave", async () => {
		const root = page();
		const sent = events(root);
		mount(root, table());
		const el = box(root);
		const inner = root.querySelector(".f__in")!;
		send(el, "pointerenter");
		send(el, "focusin");
		expect(sent).toEqual(["hover"]);
		send(el, "focusout", { relatedTarget: inner });
		send(el, "focusin", { relatedTarget: inner });
		await wait(80);
		send(el, "pointerleave");
		expect(root.getAnimations({ subtree: true }).every((a) => a.playbackRate === 1)).toBe(true);
		send(el, "focusout", { relatedTarget: document.body });
		const grow = el.getAnimations()[0]!;
		expect(grow.playbackRate).toBe(-1);
		expect(state(root)).toBe("hover");
		await until(() => sent.length === 2, "the resume after the run back");
		expect(sent).toEqual(["hover", "enter"]);
		expect(state(root)).toBeNull();
	});

	it("runs back what started before the release, holds what had not, and skips one canceled", async () => {
		const root = page();
		mount(root, table());
		const el = box(root);
		send(el, "pointerenter");
		await wait(60);
		const [grow, turnIn, turnBtn] = [el, root.querySelector(".f__in")!, btn(root)].map((x) => x.getAnimations()[0]!);
		grow!.cancel();
		send(el, "pointerleave");
		// Canceled: left alone. Its delay past the clip's end (`.f__in`) and an endless one (`.f__btn`): paused.
		expect(grow!.playState).toBe("idle");
		expect(turnIn!.playState).toBe("paused");
		expect(turnBtn!.playState).toBe("paused");
	});

	it("goes forward again when entered while it runs back", async () => {
		const root = page();
		const sent = events(root);
		mount(root, table());
		const el = box(root);
		send(el, "pointerenter");
		await wait(100);
		send(el, "pointerleave");
		const grow = el.getAnimations()[0]!;
		expect(grow.playbackRate).toBe(-1);
		await wait(30);
		send(el, "pointerenter");
		expect(grow.playbackRate).toBe(1);
		expect(sent).toEqual(["hover"]);
		await wait(250);
		// The first run back's end resumes nothing: it was taken back.
		expect(state(root)).toBe("hover");
		expect(sent).toEqual(["hover"]);
	});

	it("jumps back at once from an endless clip", () => {
		const root = page();
		const sent = events(root);
		mount(root, table({ t: [["hover", ".f__box", "spin", 1]] }));
		send(box(root), "pointerenter");
		send(box(root), "pointerleave");
		expect(sent).toEqual(["spin", "enter"]);
	});

	it("stays in a state whose release is stay", async () => {
		const root = page();
		const sent = events(root);
		mount(root, table({ t: [["hover", ".f__box", "hover", 0]] }));
		send(box(root), "pointerenter");
		await wait(30);
		send(box(root), "pointerleave");
		await wait(30);
		expect(sent).toEqual(["hover"]);
		expect(state(root)).toBe("hover");
	});
});

describe("click", () => {
	it("toggles on click, Enter and Space on its element, not on another key or from inside", async () => {
		const root = page(`<div class="f" data-rupa><button class="f__btn"><i class="f__i">i</i></button></div>`);
		const sent = events(root);
		mount(root, table());
		const el = btn(root);
		el.click();
		expect(sent).toEqual(["press"]);
		await wait(50);
		const key = (target: Element, name: string) => {
			const event = new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true });
			target.dispatchEvent(event);
			return event.defaultPrevented;
		};
		expect(key(el, "a")).toBe(false);
		expect(key(root.querySelector(".f__i")!, "Enter")).toBe(false);
		// A second press releases: it runs back, then the default chain resumes.
		expect(key(el, "Enter")).toBe(true);
		expect(el.getAnimations()[0]!.playbackRate).toBe(-1);
		await until(() => sent.length === 2, "the resume");
		expect(sent).toEqual(["press", "enter"]);
		expect(key(el, " ")).toBe(true);
		expect(sent).toEqual(["press", "enter", "press"]);
	});

	it("fires again once the first clip of its chain is over, and a stay one always fires", async () => {
		const root = page();
		const sent = events(root);
		mount(
			root,
			table({
				t: [
					["click", ".f__btn", "long", 1],
					["click", ".f__box", "press", 0],
				],
			}),
		);
		btn(root).click();
		await wait(140);
		// Past the first clip: a release would run back nothing, so the click plays the state again.
		btn(root).click();
		expect(sent).toEqual(["long", "long"]);
		box(root).click();
		box(root).click();
		expect(sent).toEqual(["long", "long", "press", "press"]);
	});
});

describe("releases and what they resume", () => {
	it("resumes a held trigger under another one, and a release of a trigger not playing changes nothing", async () => {
		const root = page();
		const sent = events(root);
		mount(root, table());
		send(box(root), "pointerenter");
		await wait(30);
		btn(root).click();
		expect(sent).toEqual(["hover", "press"]);
		// Hover is not what plays: its release only lets it go.
		send(box(root), "pointerleave");
		expect(sent).toEqual(["hover", "press"]);
		btn(root).click();
		await until(() => sent.length === 3, "the resume");
		// Hover was let go, its clip over: the default chain resumes.
		expect(sent).toEqual(["hover", "press", "enter"]);
	});

	it("resumes the held hover under a press, from where it was", async () => {
		const root = page();
		const sent = events(root);
		mount(root, table());
		send(box(root), "pointerenter");
		await wait(30);
		btn(root).click();
		await wait(50);
		btn(root).click();
		await until(() => sent.length === 3, "the resume");
		expect(sent).toEqual(["hover", "press", "hover"]);
		expect(state(root)).toBe("hover");
	});

	it("fires another trigger while one runs back, resuming what that one would have", async () => {
		const root = page();
		const sent = events(root);
		mount(root, table());
		btn(root).click();
		await wait(60);
		btn(root).click();
		send(box(root), "pointerenter");
		send(box(root), "pointerleave");
		expect(sent).toEqual(["press", "hover", "enter"]);
	});

	it("leaves a chain past its first clip alone on release, and resumes it as a state of no trigger", async () => {
		const root = page();
		const sent = events(root);
		mount(root, table({ t: [["hover", ".f__box", "long", 1], CLICK_BTN] }));
		send(box(root), "pointerenter");
		await wait(140);
		send(box(root), "pointerleave");
		await wait(30);
		expect(sent).toEqual(["long"]);
		btn(root).click();
		btn(root).click();
		expect(sent).toEqual(["long", "press", "long"]);
	});
});

describe("a state played from outside (play(state), the attribute) as its first trigger", () => {
	it("a click after play(state) runs the state back to what it cut, and the next one plays it again", async () => {
		const root = page();
		const sent = events(root);
		const player = mount(root, table());
		await wait(160);
		player.play("press");
		await wait(220);
		// Its trigger releases it: it runs back from its end (no restart), then the default chain resumes.
		btn(root).click();
		expect(sent).toEqual(["press"]);
		expect(btn(root).getAnimations()[0]!.playbackRate).toBe(-1);
		await until(() => sent.length === 2, "the resume");
		expect(sent).toEqual(["press", "enter"]);
		expect(player.time).toBeGreaterThanOrEqual(150);
		btn(root).click();
		expect(sent).toEqual(["press", "enter", "press"]);
		expect(player.time).toBeLessThan(50);
	});

	it("the attribute set from outside does the same", async () => {
		const root = page();
		const sent = events(root);
		mount(root, table());
		root.setAttribute("data-rupa-state", "press");
		await until(() => sent.length === 1, "the state");
		btn(root).click();
		await until(() => sent.length === 2, "the resume");
		expect(sent).toEqual(["press", "enter"]);
		btn(root).click();
		expect(sent).toEqual(["press", "enter", "press"]);
	});

	it("a hover after play(state) plays it again, and its leave runs back to what play(state) cut", async () => {
		const root = page();
		const sent = events(root);
		const player = mount(root, table());
		player.play("hover");
		await wait(30);
		send(box(root), "pointerenter");
		send(box(root), "pointerleave");
		await until(() => sent.length === 3, "the resume");
		expect(sent).toEqual(["hover", "hover", "enter"]);
	});

	it("a state another trigger interrupts comes back with its own, and a state of no trigger keeps nothing", async () => {
		const root = page();
		const sent = events(root);
		const player = mount(root, table());
		player.play("press");
		await wait(30);
		send(box(root), "pointerenter");
		send(box(root), "pointerleave");
		await until(() => sent.length === 3, "the resume");
		expect(sent).toEqual(["press", "hover", "press"]);
		btn(root).click();
		await until(() => sent.length === 4, "the resume");
		expect(sent).toEqual(["press", "hover", "press", "enter"]);
		// A state no trigger plays: a click fires its own state over it, whose release resumes it.
		player.play("spin");
		btn(root).click();
		btn(root).click();
		await until(() => sent.length === 7, "the resume");
		expect(sent).toEqual(["press", "hover", "press", "enter", "spin", "press", "spin"]);
	});
});

describe("in view, the wait and the loop", () => {
	it("fires when the element enters the viewport and releases when it leaves", async () => {
		const root = page();
		const el = box(root);
		el.style.cssText = "position: fixed; top: 300vh";
		const sent = events(root);
		mount(root, table({ t: [["inView", ".f__box", "press", 1]] }));
		await wait(50);
		expect(sent).toEqual([]);
		el.style.top = "0";
		await until(() => sent.length === 1, "in view");
		el.style.top = "300vh";
		await until(() => sent.length === 2, "out of view");
		expect(sent).toEqual(["press", "enter"]);
	});

	it("waits for the root to enter the viewport, its animations held at 0", async () => {
		const root = page();
		root.style.cssText = "position: fixed; top: 300vh";
		const sent = events(root);
		mount(root, table({ w: 1, t: [["inView", ".f", "enter", 0]] }));
		expect(root.hasAttribute("data-rupa-wait")).toBe(true);
		expect(box(root).getAnimations()[0]!.currentTime).toBe(0);
		root.style.top = "0";
		await until(() => sent.length === 1, "in view");
		expect(sent).toEqual(["enter"]);
		expect(root.hasAttribute("data-rupa-wait")).toBe(false);
	});

	it("loops back on the clock while the root is in the page", async () => {
		const looping: PlayerState = ["enter", 150, 0, [["enter", 0]], null, ["enter", 150]];
		const root = page();
		const sent = events(root);
		mount(root, table({ s: [looping, HOVER] }));
		await until(() => sent.length === 1, "the loop");
		expect(sent).toEqual(["enter"]);
		root.remove();
		await wait(250);
		expect(sent).toEqual(["enter"]);
	});
});

describe("SMIL, reduced motion and the pose", () => {
	const SVG = `<svg class="f" data-rupa><path d="M0 0H1"><animate data-rupa-s="hover" data-rupa-b="0" attributeName="d" to="M0 0H2" dur="1s" begin="0s"/><animate data-rupa-s="press" attributeName="d" to="M0 0H3" dur="1s" begin="0.5s"/></path></svg>`;
	const begun = (root: Element): boolean[] =>
		[...root.querySelectorAll<SVGAnimationElement>("animate")].map((a) => {
			try {
				a.getStartTime();
				return true;
			} catch {
				return false;
			}
		});

	it("begins the state's SMIL animations anew, from their begin, and no other", async () => {
		const root = page(SVG, "");
		root.setAttribute("data-rupa-state", "hover");
		mount(root, table({ e: null }));
		expect(root.querySelectorAll("animate")[0]!.getAttribute("begin")).toBe("indefinite");
		expect(begun(root)).toEqual([true, false]);
	});

	it("begins none under reduced motion when the export writes its block, and does without it", () => {
		const query = (matches: boolean) => Object.assign(new EventTarget(), { matches }) as unknown as MediaQueryList;
		const reduce = vi.spyOn(window, "matchMedia").mockReturnValue(query(true));
		const root = page(SVG, "");
		const first = root.querySelector("animate");
		root.setAttribute("data-rupa-state", "hover");
		mount(root, table({ e: null, m: 1 }));
		expect(root.querySelector("animate")).toBe(first);
		reduce.mockReturnValue(query(false));
		const other = page(SVG, "");
		other.setAttribute("data-rupa-state", "hover");
		mount(other, table({ e: null, m: 1 }));
		expect(begun(other)).toEqual([true, false]);
	});

	it("starts a state from the pose on screen, and a release resumes the pose it left", async () => {
		const root = page();
		mount(root, table({ p: [[".f__box", [["opacity", "--rupa-opacity"]]]] }));
		const el = box(root);
		await until(
			() => ((el.getAnimations()[0]?.currentTime as number | null) ?? 0) >= 50,
			"the default chain under way",
		);
		send(el, "pointerenter");
		const pose = Number(el.style.getPropertyValue("--rupa-opacity"));
		expect(pose).toBeGreaterThan(0.5);
		expect(pose).toBeLessThan(1);
		send(el, "pointerleave");
		expect(el.style.getPropertyValue("--rupa-opacity")).toBe("");
	});
});

/**
 * Spies on what a player holds: its observers, its listeners' signals and its timers. `made()` takes what exists now;
 * `left(made)` counts what of it is not released (an observer not disconnected, a signal not aborted, a timer not
 * cleared). Leak checks that a release left out would fail: a guarded callback is a no-op once inert,
 * so "nothing answers" alone proves nothing.
 */
function releases() {
	const signals: AbortSignal[] = [];
	// The window's own `addEventListener` too, where the engine puts one on the global (the page's `pageshow`).
	const targets = [EventTarget.prototype, window].map((target) => [target, target.addEventListener] as const);
	for (const [target, add] of targets) {
		vi.spyOn(target, "addEventListener").mockImplementation(function (
			this: EventTarget,
			type: string,
			listener: EventListenerOrEventListenerObject | null,
			options?: boolean | AddEventListenerOptions,
		) {
			if (typeof options == "object" && options.signal) signals.push(options.signal);
			add.call(this, type, listener, options);
		});
	}
	const observed = [
		vi.spyOn(MutationObserver.prototype, "observe"),
		vi.spyOn(IntersectionObserver.prototype, "observe"),
	];
	const disconnected = [
		vi.spyOn(MutationObserver.prototype, "disconnect"),
		vi.spyOn(IntersectionObserver.prototype, "disconnect"),
	];
	const timers = vi.spyOn(window, "setTimeout");
	const cleared = vi.spyOn(window, "clearTimeout");
	const made = () => ({
		observers: observed.flatMap((spy) => spy.mock.contexts as unknown[]),
		signals: [...signals],
		timers: timers.mock.results.map((result) => result.value as unknown),
	});
	const left = (what: ReturnType<typeof made>) => {
		const gone = disconnected.flatMap((spy) => spy.mock.contexts as unknown[]);
		const ids = cleared.mock.calls.map(([id]) => id as unknown);
		return {
			observers: what.observers.filter((observer) => !gone.includes(observer)).length,
			listeners: what.signals.filter((signal) => !signal.aborted).length,
			timers: what.timers.filter((id) => !ids.includes(id)).length,
		};
	};
	return { made, left };
}

const NOTHING = { observers: 0, listeners: 0, timers: 0 };

describe("destroy, a root taken out, and an inert player leave nothing", () => {
	const LOOPING: PlayerState = ["enter", 150, 0, [["enter", 0]], null, ["enter", 150]];
	const watched = (): PlayerData =>
		table({ s: [LOOPING, HOVER, PRESS], t: [HOVER_BOX, ["inView", ".f__btn", "press", 1]] });

	it("destroy releases the observers, the listeners and the timer; nothing answers after it", async () => {
		const root = page();
		const sent = events(root);
		const spy = releases();
		const player = mount(root, watched());
		const made = spy.made();
		// The checks bite: two observers (the attribute's, the in-view trigger's), eight listeners (the hover's five and
		// its tap outside, the page's visibility and pageshow), the loop's timer.
		expect(spy.left(made)).toEqual({ observers: 2, listeners: 8, timers: 1 });
		player.destroy();
		expect(spy.left(made)).toEqual(NOTHING);
		send(box(root), "pointerenter");
		root.setAttribute("data-rupa-state", "press");
		player.destroy();
		await wait(250);
		expect(sent).toEqual([]);
	});

	it("a root taken out of the page releases them at the first chance", async () => {
		const root = page();
		const spy = releases();
		mount(root, watched());
		const made = spy.made();
		root.remove();
		await wait(250);
		expect(root.rupa).toBe(0);
		expect(spy.left(made)).toEqual(NOTHING);
	});

	it("an internal error releases them too: nothing thrown into the page, the DOM stays, another root plays on", async () => {
		const errors = pageErrors();
		const root = page();
		const other = page();
		const sent = events(root);
		const otherSent = events(other);
		const spy = releases();
		const pose: PlayerData = { ...watched(), p: [[".f__box", [["opacity", "--rupa-opacity"]]]] };
		const player = mount(root, pose);
		const made = spy.made();
		mount(other, pose);
		const theirs = spy.made();
		const fatal: PlayerEvent[] = [];
		player.on("error", (event) => fatal.push(event));
		vi.spyOn(window, "getComputedStyle").mockImplementationOnce(() => {
			throw new Error("internal");
		});
		send(box(root), "pointerenter");
		expect(sent).toEqual([]);
		expect(fatal.map(({ type, fatal: isFatal, error }) => [type, isFatal, (error as Error).message])).toEqual([
			["error", true, "internal"],
		]);
		expect(spy.left(made)).toEqual(NOTHING);
		// The other root's are still there.
		expect(spy.left(theirs)).toEqual({ observers: 2, listeners: 8, timers: 1 });
		send(box(root), "pointerleave");
		root.setAttribute("data-rupa-state", "press");
		await wait(50);
		expect(sent).toEqual([]);
		expect(state(root)).toBe("press");
		expect(root.rupa).toBe(player);
		expect(mount(root, pose)).toBe(player);
		send(box(other), "pointerenter");
		expect(otherSent.at(-1)).toBe("hover");
		expect(errors).toEqual([]);
	});
});

describe("what an inert or destroyed player leaves", () => {
	it("takes the wait away when it turns inert: the entrance plays with the CSS alone", async () => {
		const root = page();
		root.style.cssText = "position: fixed; top: 300vh";
		mount(root, table({ w: 1, t: [["inView", ".f", "enter", 0]], p: [[".f__box", [["opacity", "--rupa-opacity"]]]] }));
		expect(root.hasAttribute("data-rupa-wait")).toBe(true);
		await wait(40);
		expect(box(root).getAnimations()[0]!.currentTime).toBe(0);
		vi.spyOn(window, "getComputedStyle").mockImplementationOnce(() => {
			throw new Error("internal");
		});
		root.style.top = "0";
		await until(() => !root.hasAttribute("data-rupa-wait"), "the wait taken away");
		const fade = box(root).getAnimations()[0]!;
		expect(fade.playState).toBe("running");
		const at = fade.currentTime as number;
		await wait(40);
		expect(fade.currentTime as number).toBeGreaterThan(at);
	});

	it("leaves no animation running back or paused by it when destroyed or made inert mid-run-back", async () => {
		for (const end of ["destroy", "error"] as const) {
			const root = page();
			const player = mount(root, table({ p: [[".f__box", [["opacity", "--rupa-opacity"]]]] }));
			send(box(root), "pointerenter");
			await wait(100);
			send(box(root), "pointerleave");
			const animations = root.getAnimations({ subtree: true });
			expect(animations.some((a) => a.playbackRate < 0)).toBe(true);
			expect(animations.some((a) => a.playState === "paused")).toBe(true);
			if (end === "destroy") player.destroy();
			else {
				vi.spyOn(window, "getComputedStyle").mockImplementationOnce(() => {
					throw new Error("internal");
				});
				// Another trigger fires while it runs back: its pose read throws.
				btn(root).click();
				expect(root.rupa).toBe(player);
				expect(state(root)).toBe("hover");
			}
			expect(animations.every((a) => a.playbackRate > 0)).toBe(true);
			expect(animations.filter((a) => a.playState === "paused")).toEqual([]);
			vi.restoreAllMocks();
		}
	});

	it("still sets the attribute through its player and the inline setState", () => {
		const root = page();
		const player = mount(root, table({ p: [[".f__box", [["opacity", "--rupa-opacity"]]]] }));
		vi.spyOn(window, "getComputedStyle").mockImplementationOnce(() => {
			throw new Error("internal");
		});
		send(box(root), "pointerenter");
		player.play("press");
		expect(state(root)).toBe("press");
		inline(table())!.setState(root, "hover");
		expect(state(root)).toBe("hover");
		player.play(null);
		expect(state(root)).toBeNull();
		// An unknown state: no exception from an inert player; without one, nothing.
		expect(() => player.play("nope")).not.toThrow();
		player.play();
		expect(state(root)).toBe("nope");
	});
});

describe("the loop's timer", () => {
	it("waits at least 16 ms: a loop back of 16 ms cannot spin faster", async () => {
		const timers = vi.spyOn(window, "setTimeout");
		const root = page();
		const sent = events(root);
		mount(root, table({ s: [["enter", 16, 0, [["enter", 0]], null, ["enter", 16]]] }));
		await until(() => sent.length >= 3, "three loop backs");
		// The delay each loop back was set with, not a count over the page's time.
		const delays = timers.mock.calls.map(([, ms]) => ms);
		expect(delays.length).toBeGreaterThanOrEqual(3);
		expect(delays.every((ms) => typeof ms == "number" && ms >= 16)).toBe(true);
	});
});

describe("a table it cannot read in part", () => {
	it("leaves out the trigger with an odd selector and plays the rest; no root is the caller's error", () => {
		const errors = pageErrors();
		vi.spyOn(console, "warn").mockImplementation(() => {});
		const root = page();
		const sent = events(root);
		const player = mount(root, table({ t: [["click", "!bad", "press", 1], CLICK_BTN] }));
		btn(root).click();
		expect(sent).toEqual(["press"]);
		expect(player.state).toBe("press");
		expect(() => mount(null as unknown as Element, table())).toThrow(TypeError);
		expect(errors).toEqual([]);
	});

	it("leaves no unhandled rejection when a run back is canceled, and ends it there", async () => {
		const errors = pageErrors();
		const root = page();
		const sent = events(root);
		mount(root, table());
		send(box(root), "pointerenter");
		await wait(80);
		send(box(root), "pointerleave");
		root.style.display = "none";
		await wait(150);
		expect(errors).toEqual([]);
		expect(sent).toEqual(["hover", "enter"]);
	});
});

describe("the inline entry", () => {
	it("mounts every root of the page with the table's class, and sets a state on a root mounted or not", async () => {
		const one = page();
		const two = page();
		const foreign = page(`<div class="g" data-rupa></div>`, "");
		const api = inline(table(), 1)!;
		expect((one as Root).rupa).toBeTypeOf("object");
		expect((two as Root).rupa).toBeTypeOf("object");
		expect((foreign as Root).rupa).toBeUndefined();
		const sent = events(one);
		api.setState(one, "press");
		expect(sent).toEqual(["press"]);
		api.setState(foreign, "x");
		expect(state(foreign)).toBe("x");
		api.setState(foreign, null);
		expect(state(foreign)).toBeNull();
		const later = page();
		const player = api.mount(later) as Player;
		expect((later as Root).rupa).toBe(player);
		expect(inline(table())!.mount(later)).toBe(player);
	});

	it("checks what a hand edit could break where it is used: a root class, a selector, a trigger's kind", () => {
		const errors = pageErrors();
		const root = page();
		const sent = events(root);
		// Not a class: mounts nothing, and its module form still gives `mount` and `setState`.
		expect(inline(table({ r: "f g" }), 1)).toBeDefined();
		expect((root as Root).rupa).toBeUndefined();
		inline(
			table({
				t: [
					["click", "div > *", "press", 1],
					["press" as "click", ".f__btn", "press", 1],
					["click", ".f__box", "nope", 0],
					CLICK_BTN,
				],
				p: [["*", [["opacity", "--rupa-opacity"]]]],
			}),
			1,
		);
		// A state the table does not know: it plays nothing (no state; the DOM event names the attribute).
		box(root).click();
		expect(sent).toEqual(["nope"]);
		expect((root as Root & { rupa: Player }).rupa.state).toBeNull();
		btn(root).click();
		expect(sent).toEqual(["nope", "press"]);
		expect(errors).toEqual([]);
	});
});
