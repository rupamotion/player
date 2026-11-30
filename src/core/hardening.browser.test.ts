// What a "try to break it" review found in the core, in Chromium (each test fails until its fix): a destroy then a
// mount or a play(state) made in one listener, a seek while the root waits for the viewport, the animations of the root's
// subtree the export did not write (a page's own transition or `animate()`, a nested root's), and a root of another
// document (a same-origin iframe). Every wait is on the page's own frames.
import { afterEach, describe, expect, it, vi } from "vitest";

import { frame, wait } from "../../test/browser";
import type { PlayerData, PlayerState } from "../data";
import { mount } from "./mount";
import type { Player, Root } from "./mount";

const CSS = `
@keyframes f-move { from { translate: 0px } to { translate: 100px } }
@keyframes f-fade { from { opacity: 1 } to { opacity: 0 } }
@keyframes g-move { from { translate: 0px } to { translate: 50px } }
.f, .g { display: block; width: 100px; height: 100px }
.f__box, .f__own, .g__box { width: 40px; height: 40px }
:where(.f:not([data-rupa-state])) .f__box, :where(.f[data-rupa-state="enter"]) .f__box { animation: f-move 400ms linear both }
:where(.f[data-rupa-state="hover"]) .f__box { animation: f-fade 300ms linear both }
:where(.f[data-rupa-state="long"]) .f__box { animation: f-move 1000ms linear both }
:where(.g:not([data-rupa-state])) .g__box { animation: g-move 2000ms linear both }
.f[data-rupa-wait] * { animation-play-state: paused }
.f__own { opacity: 1; transition: opacity 2000ms linear }
.f__own.on { opacity: 0 }
`;

/** A root with the export's box and an element of the page's own (`.f__own`: its transition is the page's). */
const MARKUP = `<div class="f" data-rupa><div class="f__box"></div><div class="f__own"></div></div>`;

const ENTER: PlayerState = ["enter", 400, 0, [["enter", 0]], 400];
const HOVER: PlayerState = ["hover", 300, 0, [["hover", 0]], 300];
const LONG: PlayerState = ["long", 1000, 0, [["long", 0]], 1000];

const table = (over: Partial<PlayerData> = {}): PlayerData => ({
	v: 1,
	r: "f",
	e: "enter",
	w: 0,
	m: 0,
	s: [ENTER, HOVER, LONG],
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

function page(html = MARKUP): Root & HTMLElement {
	const container = document.createElement("div");
	container.innerHTML = `<style>${CSS}</style>${html}`;
	document.body.append(container);
	containers.push(container);
	return container.querySelector<HTMLElement>("[data-rupa]")!;
}

/** A task later: what the player queued from a listener has run. */
const task = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

const anim = (el: Element): Animation => el.getAnimations()[0]!;

describe("calls made together in one listener", () => {
	it("a mount right after destroy gives a new player that holds the root, not the one destroyed", async () => {
		const root = page();
		const player = mount(root, table());
		let again: Player | undefined;
		player.on("statechange", () => {
			if (again) return;
			player.destroy();
			// A developer's remount (a framework's effect run again from inside the event).
			again = mount(root, table());
		});
		player.play("long");
		await task();
		await task();
		expect(again).not.toBe(player);
		expect(root.rupa).toBe(again);
	});

	it("a play(state) right after destroy still sets the attribute, as it does outside a listener", async () => {
		const root = page();
		const player = mount(root, table());
		let once = 0;
		player.on("statechange", () => {
			if (once++) return;
			player.destroy();
			player.play("hover");
		});
		player.play("long");
		await task();
		await task();
		expect(root.rupa).toBe(0);
		expect(root.getAttribute("data-rupa-state")).toBe("hover");
	});

	it("a destroy right after play(state), both in one listener, still sets the attribute", async () => {
		const root = page();
		const player = mount(root, table());
		let once = 0;
		player.on("statechange", () => {
			if (once++) return;
			// Queued (an event is being sent), then the destroy lets go of the root at once: the state asked for is set.
			player.play("hover");
			player.destroy();
		});
		player.play("long");
		await task();
		await task();
		expect(root.rupa).toBe(0);
		expect(root.getAttribute("data-rupa-state")).toBe("hover");
	});

	it("a play() between play(state) and destroy, all in one listener, keeps the state asked for", async () => {
		const root = page();
		const player = mount(root, table());
		let once = 0;
		player.on("statechange", () => {
			if (once++) return;
			player.play("hover");
			player.play();
			player.destroy();
		});
		player.play("long");
		await task();
		await task();
		expect(root.rupa).toBe(0);
		expect(root.getAttribute("data-rupa-state")).toBe("hover");
	});
});

describe("the wait", () => {
	it("a seek while the root waits for the viewport leaves its time where the held animations are", async () => {
		const root = page();
		root.style.cssText = "position: fixed; top: 300vh";
		const player = mount(root, table({ w: 1, t: [["inView", ".f", "enter", 0]] }));
		player.seek(200);
		await wait(30);
		const held = anim(root.querySelector(".f__box")!);
		expect(held.currentTime).toBe(0);
		// The clock is the animations' time: the wait holds both at 0, whatever the API asked.
		expect(player.time).toBe(held.currentTime);
	});
});

describe("the animations a player does not own", () => {
	it("leaves a page's own transition and animate() inside the root alone: pause and speed change neither", async () => {
		const root = page();
		const player = mount(root, table());
		await wait(100);
		const own = root.querySelector<HTMLElement>(".f__own")!;
		own.classList.add("on");
		const transition = anim(own);
		const animated = own.animate([{ translate: "0px" }, { translate: "10px" }], { duration: 5000 });
		await wait(50);
		const at = transition.currentTime as number;
		player.pause();
		expect([transition.playState, animated.playState]).toEqual(["running", "running"]);
		// Not seeked to the state's time (it began 100 ms after the state).
		expect(transition.currentTime as number).toBeLessThan(at + 50);
		player.play();
		player.setSpeed(2);
		expect([transition.playbackRate, animated.playbackRate]).toEqual([1, 1]);
	});

	it("leaves a nested root's animations to its own player: the outer root's pause does not pause them", async () => {
		const root = page(
			`<div class="f" data-rupa><div class="f__box"></div><div class="g" data-rupa><div class="g__box"></div></div></div>`,
		);
		const inner = root.querySelector<Root & HTMLElement>(".g")!;
		const outer = mount(root, table());
		const nested = mount(inner, { ...table(), r: "g", e: null, s: [], t: [] });
		await wait(50);
		const theirs = anim(inner.querySelector(".g__box")!);
		outer.pause();
		expect(nested.paused).toBe(false);
		expect(theirs.playState).toBe("running");
		outer.play();
		outer.setSpeed(3);
		expect(theirs.playbackRate).toBe(1);
	});
});

describe("a root of another document", () => {
	it("mounted late in a same-origin iframe, nothing is rewound: its animations stay on their own document's clock", async () => {
		// The page's document is older than the iframe's: their timelines differ by at least this.
		await wait(300);
		const iframe = document.createElement("iframe");
		document.body.append(iframe);
		const cleanup = () => iframe.remove();
		try {
			const doc = iframe.contentDocument!;
			doc.body.innerHTML = `<style>${CSS}</style><div class="f" data-rupa><div class="f__box"></div></div>`;
			const root = doc.querySelector<Root>(".f")!;
			const box = anim(root.querySelector(".f__box")!);
			await frame();
			await frame();
			const before = box.currentTime as number;
			const player = mount(root, table({ s: [["enter", 4000, 0, [["enter", 0]], 4000]] }));
			// Mounted late: the time of the animation still running, nothing rewound. The sync writes its start
			// time back (`now - T`), so its time reads back within a float's rounding (a picosecond), never a rewind.
			expect(box.currentTime as number).toBeGreaterThanOrEqual(before - 1e-9);
			expect(box.currentTime as number).toBeCloseTo(player.time, 1);
			player.destroy();
		} finally {
			cleanup();
		}
	});
});
