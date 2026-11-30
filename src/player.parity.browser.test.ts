// The committed inline copy (`src/snippet.ts`, the bytes every export pastes) in Chromium, Firefox and WebKit
// (`test:parity`): run as the snippet's classic `<script>`, on small hand-written roots and CSS,
// driven by synthetic events, and controlled through `root.rupa`. The export's own behaviour tests stay export-html's
// and export-svg's `flow-script.parity.browser.test.ts`. Every wait is on the page's own frames.
import { commands } from "@vitest/browser/context";
import { afterEach, describe, expect, it } from "vitest";

import type { Player } from "./core/mount";
import type { PlayerData } from "./data";
import { PLAYER_SNIPPET } from "./snippet";

declare module "@vitest/browser/context" {
	interface BrowserCommands {
		emulateReducedMotion: (on: boolean) => Promise<void>;
	}
}

const CSS = `
@keyframes p-fade { from { opacity: 1 } to { opacity: 0.5 } }
@keyframes p-grow { from { scale: 1 } to { scale: 2 } }
.p { display: block; width: 100px; height: 100px }
.p__box { width: 40px; height: 40px }
:where(.p:not([data-rupa-state])) .p__box, :where(.p[data-rupa-state="enter"]) .p__box { animation: p-fade 150ms linear both }
:where(.p[data-rupa-state="hover"]) .p__box { animation: p-grow 300ms linear both }
:where(.p[data-rupa-state="press"]) .p__btn { animation: p-fade 300ms linear both }
:where(.p[data-rupa-state="long"]) .p__box { animation: p-grow 400ms linear both }
.p[data-rupa-wait] * { animation-play-state: paused }
@media (prefers-reduced-motion: reduce) { .p * { animation: none !important } }
`;

const MARKUP = `<div class="p" data-rupa><div class="p__box">x</div><button class="p__btn">b</button></div>`;

const TABLE: PlayerData = {
	v: 1,
	r: "p",
	e: "enter",
	w: 0,
	m: 1,
	s: [
		["enter", 150, 0, [["enter", 0]], 150],
		["hover", 300, 0, [["hover", 0]], 300],
		["press", 300, 0, [["press", 0]], 300],
		["long", 400, 0, [["long", 0]], 400],
	],
	t: [
		["hover", ".p__box", "hover", 1],
		["click", ".p__btn", "press", 1],
	],
	p: [],
};

type Inline = (
	data: PlayerData,
	auto?: 1,
) => {
	mount(root: Element): Player | undefined;
	setState(root: Element, state: string | null): void;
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

/** The copy as the files mode's module calls it: without `1`, its `mount` and `setState`. */
const inline = (data: PlayerData = TABLE): ReturnType<Inline> =>
	(new Function(`return (${PLAYER_SNIPPET})`)() as Inline)(data);

/** The player the snippet mounted on `root`. */
const playerOf = (root: Element): Player => (root as Element & { rupa: Player }).rupa;

const now = (): number => document.timeline.currentTime as number;

const frame = (): Promise<void> => new Promise((resolve) => requestAnimationFrame(() => resolve()));

async function until(ok: () => boolean, label: string, ms = 5000): Promise<void> {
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

function events(root: Element): (string | null)[] {
	const list: (string | null)[] = [];
	root.addEventListener("rupastatechange", (event) =>
		list.push((event as CustomEvent<{ state: string | null }>).detail.state),
	);
	return list;
}

/** Errors and unhandled rejections the page reports. */
function pageErrors(): unknown[] {
	const list: unknown[] = [];
	const error = (event: ErrorEvent) => {
		list.push(event.error);
		event.preventDefault();
	};
	const rejection = (event: PromiseRejectionEvent) => list.push(event.reason);
	window.addEventListener("error", error);
	window.addEventListener("unhandledrejection", rejection);
	cleanups.push(() => {
		window.removeEventListener("error", error);
		window.removeEventListener("unhandledrejection", rejection);
	});
	return list;
}

const box = (root: Element): HTMLElement => root.querySelector(".p__box")!;
const btn = (root: Element): HTMLElement => root.querySelector(".p__btn")!;

describe("the inline copy", () => {
	it("mounts every root of the page; a hover runs back on release, then the default chain resumes", async () => {
		const one = page();
		const two = page();
		const sent = events(one);
		snippet();
		expect(typeof (two as { rupa?: unknown }).rupa).toBe("object");
		box(one).dispatchEvent(new PointerEvent("pointerenter"));
		expect(sent).toEqual(["hover"]);
		await wait(120);
		box(one).dispatchEvent(new PointerEvent("pointerleave"));
		const grow = box(one).getAnimations()[0]!;
		expect(grow.playbackRate).toBe(-1);
		expect(one.getAttribute("data-rupa-state")).toBe("hover");
		await until(() => sent.length === 2, "the resume");
		expect(sent).toEqual(["hover", "enter"]);
		expect(one.hasAttribute("data-rupa-state")).toBe(false);
	});

	it("toggles a click by its keys, plays a state the attribute names, and mounts a root once", async () => {
		const root = page();
		const sent = events(root);
		snippet();
		const player = playerOf(root);
		snippet();
		expect(playerOf(root)).toBe(player);
		btn(root).dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", cancelable: true }));
		expect(sent).toEqual(["press"]);
		await wait(60);
		btn(root).dispatchEvent(new KeyboardEvent("keydown", { key: " ", cancelable: true }));
		await until(() => sent.length === 2, "the resume");
		root.setAttribute("data-rupa-state", "hover");
		await until(() => sent.length === 3, "the attribute");
		expect(sent).toEqual(["press", "enter", "hover"]);
	});

	it("waits for the root to enter the viewport, then loops back on the clock", async () => {
		const root = page();
		root.style.cssText = "position: fixed; top: 300vh";
		const sent = events(root);
		snippet({
			...TABLE,
			w: 1,
			s: [["enter", 150, 0, [["enter", 0]], null, ["enter", 150]], ...TABLE.s.slice(1)],
			t: [["inView", ".p", "enter", 0]],
		});
		expect(root.hasAttribute("data-rupa-wait")).toBe(true);
		await wait(50);
		expect(sent).toEqual([]);
		expect(box(root).getAnimations()[0]!.currentTime).toBe(0);
		root.style.top = "0";
		await until(() => sent.length === 1, "in view");
		expect(root.hasAttribute("data-rupa-wait")).toBe(false);
		await until(() => sent.length === 2, "the loop");
		expect(sent).toEqual(["enter", "enter"]);
	});

	it("begins a state's SMIL anew, none under reduced motion", async () => {
		const svg = `<svg class="p" data-rupa data-rupa-state="hover"><path d="M0 0H1"><animate data-rupa-s="hover" data-rupa-b="0" attributeName="d" to="M0 0H2" dur="1s" begin="0s"/></path></svg>`;
		const root = page(svg);
		const first = root.querySelector("animate");
		inline().mount(root);
		expect(root.querySelector("animate")).not.toBe(first);
		expect(root.querySelector("animate")!.getAttribute("begin")).toBe("indefinite");
		await commands.emulateReducedMotion(true);
		const reduced = page(svg);
		const kept = reduced.querySelector("animate");
		inline().mount(reduced);
		expect(reduced.querySelector("animate")).toBe(kept);
	});
});

describe("root.rupa controls the CSS animations ", () => {
	it("pause freezes them and the clock, seek moves them, play goes on; the events come once each", async () => {
		const root = page();
		snippet();
		const player = playerOf(root);
		const heard: string[] = [];
		for (const type of ["pause", "play", "statechange", "complete"] as const) {
			player.on(type, (event) => heard.push(`${event.type}:${event.state}`));
		}
		player.play("long");
		const grow = box(root).getAnimations()[0]!;
		await wait(50);
		player.pause();
		const at = player.time;
		expect(grow.playState).toBe("paused");
		await wait(80);
		expect(player.time).toBe(at);
		// Within 0.05 ms: Firefox keeps an animation's clock in steps of 20 µs, so the paused animation can be one step
		// from the player's time (on Linux it was, in two runs out of two).
		expect(Math.abs(Number(grow.currentTime) - at)).toBeLessThanOrEqual(0.05);
		player.seek(300);
		expect(grow.currentTime).toBeCloseTo(300, 3);
		expect(getComputedStyle(box(root)).scale).toBe("1.75");
		player.seek(9999);
		expect(player.time).toBe(400);
		player.seek(200);
		player.play();
		await until(() => heard.includes("complete:long"), "complete");
		expect(heard).toEqual(["statechange:long", "pause:long", "play:long", "complete:long"]);
	});

	it("speed sets each animation's rate and the timers, carried to the next state; a wrong value is a RangeError", async () => {
		const root = page();
		snippet();
		const player = playerOf(root);
		player.setSpeed(2);
		player.play("long");
		const grow = box(root).getAnimations()[0]!;
		expect(grow.playbackRate).toBe(2);
		const at = now();
		let done = 0;
		player.on("complete", () => {
			done = now();
		});
		await until(() => done > 0, "complete at twice the speed");
		expect(done - at).toBeLessThan(350);
		expect(() => {
			player.setSpeed(0);
		}).toThrow(RangeError);
		// Read-only: an assignment throws, the speed stays.
		expect(() => {
			(player as { speed: number }).speed = 3;
		}).toThrow(TypeError);
		expect(player.speed).toBe(2);
		expect(() => player.seek(Number.NaN)).toThrow(RangeError);
		expect(() => player.play("nope")).toThrow(RangeError);
		box(root).dispatchEvent(new PointerEvent("pointerenter"));
		expect(box(root).getAnimations()[0]!.playbackRate).toBe(2);
		await wait(60);
		box(root).dispatchEvent(new PointerEvent("pointerleave"));
		expect(box(root).getAnimations()[0]!.playbackRate).toBe(-2);
	});

	it("a trigger plays while paused; a listener's error is reported (reportError) and the player goes on; calls from it wait their turn", async () => {
		const errors: unknown[] = [];
		const report = window.reportError;
		window.reportError = (reported) => errors.push(reported);
		cleanups.push(() => {
			window.reportError = report;
		});
		const root = page();
		snippet();
		const player = playerOf(root);
		const error = new Error("listener");
		player.on("statechange", (event) => {
			if (event.state === "hover") player.play("press");
			throw error;
		});
		player.pause();
		box(root).dispatchEvent(new PointerEvent("pointerenter"));
		expect([player.state, player.paused]).toEqual(["hover", false]);
		expect(errors).toEqual([error]);
		await until(() => player.state === "press", "the queued play");
		expect(errors).toEqual([error, error]);
	});

	it("under reduced motion plays and seeks without motion, and still tells each state change", async () => {
		await commands.emulateReducedMotion(true);
		const root = page();
		snippet();
		const player = playerOf(root);
		const heard: (string | null)[] = [];
		player.on("statechange", (event) => heard.push(event.state));
		player.play("long");
		player.seek(200);
		expect(box(root).getAnimations()).toEqual([]);
		expect(getComputedStyle(box(root)).scale).toBe("none");
		expect(heard).toEqual(["long"]);
	});
});

describe("SMIL under the clock ", () => {
	const svg = `<svg class="p" data-rupa data-rupa-state="morph" width="200" height="20"><path d="M0 0H10V10H0Z"><animate data-rupa-s="morph" data-rupa-b="0" attributeName="d" from="M0 0H10V10H0Z" to="M0 0H110V10H0Z" dur="1s" fill="freeze" begin="indefinite"/></path></svg>`;
	const MORPH: PlayerData = { ...TABLE, s: [...TABLE.s, ["morph", 1000, 0, [["morph", 0]], 1000]] };
	const width = (root: Element): number => root.querySelector("path")!.getBBox().width;

	it("begins a state at the clock's time, seeks and pauses the <svg>'s time with it, in every engine", async () => {
		const root = page(svg);
		const player = inline(MORPH).mount(root)!;
		player.pause();
		player.seek(500);
		expect(width(root)).toBeCloseTo(60, 0);
		await wait(80);
		expect(width(root)).toBeCloseTo(60, 0);
		player.play();
		await wait(100);
		expect(width(root)).toBeGreaterThan(65);
		player.pause();
		player.seek(0);
		expect(width(root)).toBeCloseTo(10, 0);
	});

	it("takes the state's 0 at the time its SMIL begins, however long the task ran since the <svg> was put", () => {
		const root = page(svg);
		// The page busy in the same task: Firefox answers the <svg>'s time it last kept (when the <svg> was put) until an
		// animation element changes, and begins the state's animations at the time that has passed since.
		const end = performance.now() + 20;
		while (performance.now() < end);
		const player = inline(MORPH).mount(root)!;
		player.pause();
		player.seek(500);
		expect(width(root)).toBeCloseTo(60, 0);
		player.destroy();
	});

	it("runs at the player's speed from frames (no SMIL speed of its own)", async () => {
		const root = page(svg);
		const player = inline(MORPH).mount(root)!;
		player.pause();
		player.seek(0);
		player.setSpeed(0.5);
		const start = now();
		player.play();
		await wait(400);
		const elapsed = now() - start;
		// Half the page's time, 10 + 100 × t / 1000 at t = elapsed / 2 (a frame's slack either way).
		expect(width(root)).toBeGreaterThan(10 + (100 * (elapsed / 2 - 40)) / 1000);
		expect(width(root)).toBeLessThan(10 + (100 * (elapsed / 2 + 40)) / 1000);
	});
});

describe("never crash", () => {
	it("its destroy leaves nothing that answers, and its module form sets a state on a root mounted or not", async () => {
		const root = page();
		const sent = events(root);
		const api = inline();
		const player = api.mount(root)!;
		api.setState(root, "press");
		expect(sent).toEqual(["press"]);
		player.destroy();
		box(root).dispatchEvent(new PointerEvent("pointerenter"));
		api.setState(root, "hover");
		expect(root.getAttribute("data-rupa-state")).toBe("hover");
		await wait(50);
		expect(sent).toEqual(["press"]);
		expect(() => {
			player.pause();
			player.seek(Number.NaN);
			player.setSpeed(-1);
		}).not.toThrow();
	});

	it("throws nothing into the page for a table edited by hand, nor when a run back is canceled", async () => {
		const errors = pageErrors();
		const bad = page();
		const badSent = events(bad);
		snippet({ ...TABLE, t: [["click", "!bad", "press", 1], ...TABLE.t] });
		btn(bad).click();
		expect(badSent).toEqual(["press"]);
		bad.parentElement!.remove();
		const root = page();
		const sent = events(root);
		snippet();
		box(root).dispatchEvent(new PointerEvent("pointerenter"));
		await wait(120);
		box(root).dispatchEvent(new PointerEvent("pointerleave"));
		root.style.display = "none";
		await wait(200);
		// The run back canceled ends there: the default chain resumes.
		expect(sent).toEqual(["hover", "enter"]);
		expect(errors).toEqual([]);
	});
});
