// The real environments, one test each, in Chromium, Firefox and WebKit (`test:parity`), on the
// committed inline copy run as the snippet's classic `<script>`: a touch device (a tap turns a hover on, a tap outside
// releases it, a pan turns nothing on, nothing flickers), a background tab (on visible, the chain goes on from the clock, not from the timer the
// browser held back), the back / forward cache (`pagehide` / `pageshow` with `persisted`: the chain re-synced, the
// observers answer), reduced motion changed while the page is open, 100 roots on one page, and 1,000 state changes in a
// row. A held-back timer is the browser's: the test holds the page's timers as a background tab or the cache would
// (`test/browser.ts`), and asserts the delay a timer is set with, not how long something took.
import { commands } from "@vitest/browser/context";
import { afterEach, describe, expect, it, vi } from "vitest";

import { frame, now, platform, until, wait } from "../test/browser";
import type { Player } from "./core/mount";
import type { PlayerData } from "./data";
import { PLAYER_SNIPPET } from "./snippet";

declare module "@vitest/browser/context" {
	interface BrowserCommands {
		emulateReducedMotion: (on: boolean) => Promise<void>;
	}
}

const CSS = `
@keyframes e-fade { from { opacity: 1 } to { opacity: 0.5 } }
@keyframes e-move { from { translate: 0px } to { translate: 100px } }
.e { display: block; width: 100px; height: 60px }
.e__box, .e__btn, .e__far { width: 40px; height: 20px }
:where(.e:not([data-rupa-state])) .e__box, :where(.e[data-rupa-state="enter"]) .e__box { animation: e-fade 150ms linear both }
:where(.e[data-rupa-state="hover"]) .e__box { animation: e-move 300ms linear both }
:where(.e[data-rupa-state="press"]) .e__btn { animation: e-fade 300ms linear both }
:where(.e[data-rupa-state="long"]) .e__box { animation: e-move 1000ms linear both }
:where(.e[data-rupa-state="loop"]) .e__box { animation: e-move 400ms linear both }
@media (prefers-reduced-motion: reduce) { .e * { animation: none !important } }
`;

const MARKUP = `<div class="e" data-rupa><div class="e__box">x</div><button class="e__btn">b</button><p class="e__out">o</p></div>`;

const TABLE: PlayerData = {
	v: 1,
	r: "e",
	e: "enter",
	w: 0,
	m: 1,
	s: [
		["enter", 150, 0, [["enter", 0]], 150],
		["hover", 300, 0, [["hover", 0]], 300],
		["press", 300, 0, [["press", 0]], 300],
		["long", 1000, 0, [["long", 0]], 1000],
		["loop", 400, 0, [["loop", 0]], null, ["loop", 400]],
	],
	t: [
		["hover", ".e__box", "hover", 1],
		["click", ".e__btn", "press", 1],
	],
	p: [],
};

const containers: HTMLElement[] = [];
const cleanups: (() => void)[] = [];

afterEach(async () => {
	for (const container of containers.splice(0)) {
		for (const root of container.querySelectorAll<Element & { rupa?: Player | 0 }>("[data-rupa]")) {
			if (root.rupa) root.rupa.destroy();
		}
		container.remove();
	}
	for (const cleanup of cleanups.splice(0)) cleanup();
	vi.restoreAllMocks();
	await commands.emulateReducedMotion(false);
});

function page(html = MARKUP): HTMLElement {
	const container = document.createElement("div");
	container.innerHTML = `<style>${CSS}</style>${html}`;
	document.body.append(container);
	containers.push(container);
	return container.querySelector<HTMLElement>("[data-rupa]")!;
}

/** The snippet's classic `<script>`: `(<copy>)(<table>,1);`, which mounts every root of the page. */
function snippet(data: PlayerData = TABLE): void {
	const script = document.createElement("script");
	script.textContent = `(${PLAYER_SNIPPET})(${JSON.stringify(data)},1);`;
	document.head.append(script);
	script.remove();
}

const playerOf = (root: Element): Player => (root as Element & { rupa: Player }).rupa;

function heard(player: Player): string[] {
	const list: string[] = [];
	for (const type of ["statechange", "complete"] as const) {
		player.on(type, (event) => list.push(type === "statechange" ? `${type}:${event.state}` : type));
	}
	return list;
}

/** Errors and unhandled rejections the page reports. */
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

describe("real environments", () => {
	it("a touch: a tap turns a hover on, the mouse events emulated after it change nothing, a tap outside releases it", async () => {
		const errors = pageErrors();
		const root = page();
		snippet();
		const player = playerOf(root);
		const list = heard(player);
		const box = root.querySelector(".e__box")!;
		const touch = { pointerType: "touch" };
		const gesture = (el: Element, end: "pointerup" | "pointercancel") => {
			for (const type of ["pointerover", "pointerenter", "pointerdown", end, "pointerout", "pointerleave"]) {
				el.dispatchEvent(new PointerEvent(type, { ...touch, bubbles: !/enter|leave/.test(type) }));
			}
		};
		// A pan (a scroll) that starts on it: nothing.
		gesture(box, "pointercancel");
		expect(player.state).toBe("enter");
		gesture(box, "pointerup");
		for (const type of ["mouseover", "mouseenter", "mousemove", "mousedown", "mouseup", "click", "mouseout"]) {
			box.dispatchEvent(new MouseEvent(type, { bubbles: type !== "mouseenter" }));
		}
		expect(player.state).toBe("hover");
		await wait(100);
		const grow = box.getAnimations()[0]!;
		expect([player.state, grow.playbackRate]).toEqual(["hover", 1]);
		gesture(root.querySelector(".e__out")!, "pointercancel");
		expect(grow.playbackRate).toBe(1);
		gesture(root.querySelector(".e__out")!, "pointerup");
		expect(grow.playbackRate).toBe(-1);
		await until(() => player.state === "enter", "the resume");
		expect(list).toEqual(["statechange:hover", "statechange:enter"]);
		expect(errors).toEqual([]);
	});

	it("a background tab: on visible, the chain goes on from the clock, not from the timer the browser held back", async () => {
		const timers = platform();
		const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(false);
		const root = page();
		snippet();
		const player = playerOf(root);
		player.play("long");
		const list = heard(player);
		hidden.mockReturnValue(true);
		document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));
		timers.hold(true);
		await wait(1100);
		expect(list).toEqual([]);
		timers.hold(false);
		hidden.mockReturnValue(false);
		document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));
		// The held timer had about 1000 ms left: the re-sync sets it again from the clock, at its floor.
		expect(timers.delays()).toEqual([16]);
		await until(() => list.includes("complete"), "complete");
		expect(player.time).toBe(1000);
	});

	it("the back / forward cache: a page shown again re-syncs its chain, its loop takes the time past it, its observers answer", async () => {
		const timers = platform();
		const root = page();
		snippet();
		const player = playerOf(root);
		const start = now();
		player.play("loop");
		const list = heard(player);
		let looped: [number, number] | undefined;
		player.on("statechange", () => {
			looped ??= [player.time, now()];
		});
		await wait(100);
		window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }));
		timers.hold(true);
		await wait(1000);
		const woke = now();
		timers.hold(false);
		window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
		expect(timers.delays()).toEqual([16]);
		await until(() => list.includes("statechange:loop"), "the loop back");
		// What is past the loop's 400, within the loop (not from its start, not past its end). Never before the hold ended;
		// in the frame it ended in, when the re-sync's timer runs before the next frame (the timeline moves with frames).
		const [time, at] = looped!;
		expect(at).toBeGreaterThanOrEqual(woke);
		expect(time).toBeCloseTo((at - start - 400) % 400, 3);
		root.setAttribute("data-rupa-state", "hover");
		await until(() => player.state === "hover", "the attribute");
	});

	it("reduced motion changed while open: turned off, the state's SMIL begins on its clock; turned on, nothing replays", async () => {
		const svg = `<svg class="e" data-rupa data-rupa-state="morph" width="200" height="20"><path d="M0 0H10V10H0Z"><animate data-rupa-s="morph" data-rupa-b="0" attributeName="d" from="M0 0H10V10H0Z" to="M0 0H110V10H0Z" dur="1s" fill="freeze" begin="indefinite"/></path><rect class="e__box" width="5" height="5"/></svg>`;
		const errors = pageErrors();
		await commands.emulateReducedMotion(true);
		const root = page(svg);
		snippet({ ...TABLE, e: null, s: [...TABLE.s, ["morph", 1000, 0, [["morph", 0]], 1000]] });
		const player = playerOf(root);
		const width = () => root.querySelector("path")!.getBBox().width;
		await wait(100);
		// Under reduced motion nothing began: the path is its design.
		expect(width()).toBeCloseTo(10, 0);
		await commands.emulateReducedMotion(false);
		await until(() => width() > 12, "the morph begun at its clock");
		// Begun at the state's time (about 100 ms and more in), not from its start.
		expect(width()).toBeGreaterThan(10 + (100 * (player.time - 60)) / 1000);
		await commands.emulateReducedMotion(true);
		await frame();
		await frame();
		const held = width();
		await wait(50);
		// Nothing replays from the start.
		expect(width()).toBeGreaterThanOrEqual(held - 1);
		expect(errors).toEqual([]);
	});

	it("100 roots on one page: each mounted once, each its own state, every listener released", async () => {
		const errors = pageErrors();
		const held = platform();
		const container = document.createElement("div");
		container.innerHTML = `<style>${CSS}</style>${MARKUP.repeat(100)}`;
		document.body.append(container);
		containers.push(container);
		const roots = [...container.querySelectorAll<HTMLElement>("[data-rupa]")];
		snippet();
		snippet();
		const players = roots.map(playerOf);
		expect(new Set(players).size).toBe(100);
		roots.forEach((root, index) => {
			if (index % 2) root.querySelector(".e__box")!.dispatchEvent(new PointerEvent("pointerenter"));
		});
		expect(players.map((player) => player.state)).toEqual(roots.map((_, index) => (index % 2 ? "hover" : "enter")));
		players[7]!.play("press");
		await wait(50);
		expect(players.flatMap((player, index) => (player.state === "press" ? [index] : []))).toEqual([7]);
		const before = held.left();
		// Each root's own (a hover's six, a click's two) and the page's (`visibilitychange`, `pageshow`, the media query's).
		expect(before.added).toBe(100 * 11);
		expect(before.listeners).toBe(before.added);
		for (const player of players) player.destroy();
		expect(roots.every((root) => (root as unknown as { rupa: unknown }).rupa === 0)).toBe(true);
		expect(held.left()).toEqual({ added: before.added, listeners: 0, observers: 0, timers: 0, frames: 0 });
		expect(errors).toEqual([]);
	});

	it("1,000 state changes in a row: the last one plays, nothing piles up, the page goes on", async () => {
		const errors = pageErrors();
		const root = page();
		snippet();
		const player = playerOf(root);
		let changes = 0;
		root.addEventListener("rupastatechange", () => changes++);
		const states = ["hover", "press", "long", "loop", "enter"];
		for (let n = 0; n < 1000; n++) player.play(states[n % states.length]!);
		expect(changes).toBe(1000);
		expect(player.state).toBe("enter");
		// No animation of an earlier state is left: only the last state's.
		expect(root.getAnimations({ subtree: true })).toHaveLength(1);
		// It still plays and releases as one.
		root.querySelector(".e__box")!.dispatchEvent(new PointerEvent("pointerenter"));
		await wait(60);
		root.querySelector(".e__box")!.dispatchEvent(new PointerEvent("pointerleave"));
		await until(() => player.state === "enter", "the resume");
		expect(errors).toEqual([]);
	});
});
