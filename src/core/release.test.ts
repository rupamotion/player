// A release, against a stand-in for the Web Animations API (a clock, start and hold times,
// the rate, the end delay, `play()`'s auto-rewind clamp, and what Chromium's compositor draws): a clip with a short
// early track and a later one runs back as the clip played backwards would. Moved from the Rupamotion app with the
// trigger script; the real engines run `mount.browser.test.ts` and `player.parity.browser.test.ts` here, and
// export-html's and export-svg's `flow-script.parity.browser.test.ts`.
import { afterEach, describe, expect, it, vi } from "vitest";

import type { PlayerData } from "../data";
import { start } from "./mount";

let clock = 0;

interface Timing {
	readonly delay: number;
	readonly duration: number;
	readonly iterations: number;
	readonly endDelay: number;
}

/** A CSS animation as far as the player uses it (spec "Web Animations": current, start and hold time, `play()`). */
class StandIn {
	start: number | null = null;
	hold: number | null = 0;
	rate = 1;
	endDelay = 0;
	/**
	 * Whether it runs back from a start time set through the API, not by `play()`: Chromium's compositor drew such one as
	 * not begun until its clock passed that start time (the FAB menu's scrim white, its actions gone, mid-release).
	 */
	notBegunOnCompositor = false;
	/**
	 * Whether its rate changed while it ran (or had finished) and was not paused first: Chromium's compositor kept drawing
	 * the transform it had (the card flip's faces frozen mid-release, both hidden).
	 */
	staleOnCompositor = false;
	paused = false;
	/** A CSS animation's (the player leaves out any other). */
	readonly animationName = "f-hover";
	readonly playState = "running";
	readonly finished = new Promise<void>(() => {});
	readonly effect: {
		getTiming: () => Timing;
		updateTiming: (timing: Partial<Timing>) => void;
		target: { closest: () => null };
	};
	constructor(
		readonly delay: number,
		readonly duration: number,
	) {
		this.effect = {
			getTiming: () => ({ delay, duration, iterations: 1, endDelay: this.endDelay }),
			updateTiming: (timing) => {
				this.endDelay = timing.endDelay ?? this.endDelay;
			},
			// Its element is in no root nested in the root (the nearest is none: the root itself holds it).
			target: { closest: () => null },
		};
	}
	/** Its end time (the effect's, with the end delay). */
	get end(): number {
		return this.delay + this.duration + this.endDelay;
	}
	get currentTime(): number {
		return this.hold ?? (clock - this.start!) * this.rate;
	}
	set currentTime(time: number) {
		if (this.hold === null) this.start = clock - time / this.rate;
		else this.hold = time;
	}
	get startTime(): number | null {
		return this.start;
	}
	set startTime(time: number) {
		this.start = time;
		this.hold = null;
		this.notBegunOnCompositor = this.rate < 0 && time > clock;
	}
	get playbackRate(): number {
		return this.rate;
	}
	set playbackRate(rate: number) {
		if (!this.paused && rate !== this.rate) this.staleOnCompositor = true;
		const time = this.currentTime;
		this.rate = rate;
		this.currentTime = time;
	}
	play(): void {
		let time = this.currentTime;
		// Auto-rewind: running back from past its own end, it starts at its end.
		if (this.rate < 0 && (time <= 0 || time > this.end)) time = this.end;
		this.start = clock - time / this.rate;
		this.hold = null;
		this.notBegunOnCompositor = false;
		this.paused = false;
	}
	pause(): void {
		this.hold = this.currentTime;
		this.paused = true;
		this.staleOnCompositor = false;
	}
	/** The time its keyframes show (its active time: held before its delay and after its end). */
	get shown(): number {
		return Math.min(Math.max(this.currentTime, this.delay), this.delay + this.duration) - this.delay;
	}
}

afterEach(() => {
	vi.unstubAllGlobals();
	vi.useRealTimers();
});

/**
 * A root whose hover (540 ms) has a short track (0–270 ms, the front face's fold) and a later one (270–540 ms), the
 * player mounted on it and the hover fired at 1000 ms.
 */
function hovered() {
	clock = 1000;
	const tracks = [new StandIn(0, 270), new StandIn(270, 270)];
	const attributes = new Map<string, string>();
	const listeners = new Map<string, (event: { type: string }) => void>();
	const target = {
		addEventListener: (type: string, listener: (event: { type: string }) => void) => listeners.set(type, listener),
	};
	const send = (type: string) => () => listeners.get(type)!({ type });
	const root = {
		isConnected: true,
		getAttribute: (name: string) => attributes.get(name) ?? null,
		setAttribute: (name: string, value: string) => attributes.set(name, value),
		removeAttribute: (name: string) => attributes.delete(name),
		getAnimations: () => (attributes.get("data-rupa-state") === "hover" ? tracks : []),
		querySelectorAll: () => [],
		matches: () => false,
		querySelector: () => target,
		dispatchEvent: () => true,
		contains: () => true,
		ownerDocument: {
			addEventListener: () => {},
			defaultView: null,
			hidden: false,
			// The root's own document's timeline: the player's clock.
			timeline: {
				get currentTime() {
					return clock;
				},
			},
		},
	};
	class Observer {
		observe(): void {}
		takeRecords(): void {}
		disconnect(): void {}
	}
	vi.stubGlobal("MutationObserver", Observer);
	// A sync cancels the frame it may have asked for (none here: no SMIL).
	vi.stubGlobal("cancelAnimationFrame", () => {});
	const data: PlayerData = {
		v: 1,
		r: "f",
		e: "idle",
		w: 0,
		m: 0,
		s: [["hover", 540, 0, [["hover", 0]], 540]],
		t: [["hover", ".f__box", "hover", 1]],
		p: [],
	};
	// The checked table's player (`start`; `mount`'s own checks run in the browser tests).
	expect(start(root as unknown as Element, data)).toBeTypeOf("object");
	send("pointerenter")();
	expect(attributes.get("data-rupa-state")).toBe("hover");
	return { tracks, attributes, root, leave: send("pointerleave") };
}

describe("a release", () => {
	it("released at the end, the short early track waits until the run back reaches its end, then runs back", () => {
		const { tracks, leave } = hovered();
		const [short, later] = tracks;
		clock += 600;
		leave();
		expect(tracks.every((track) => track.playbackRate === -1)).toBe(true);
		clock += 100;
		// The clip back at 440 ms: the later track is folding back, the short one still shows its end.
		expect(later!.shown).toBe(170);
		expect(short!.shown).toBe(270);
		clock += 200;
		// At 240 ms: the later track is back at its start, the short one 30 ms into its run back.
		expect(later!.shown).toBe(0);
		expect(short!.shown).toBe(240);
	});

	it("runs every track back paused first, then through play(): what the compositor draws (a start time set reached it as not begun)", () => {
		const { tracks, leave } = hovered();
		clock += 600;
		leave();
		expect(tracks.map((track) => track.notBegunOnCompositor)).toEqual([false, false]);
		// Paused before its rate changes: the compositor's animation is dropped and `play()` starts it anew.
		expect(tracks.map((track) => track.staleOnCompositor)).toEqual([false, false]);
		// Its end delay holds the short one's end until the run back reaches it; the later one's is 0.
		expect(tracks.map((track) => track.endDelay)).toEqual([270, 0]);
	});

	it("released mid-way, before the later track starts, both run back from the clip's time", () => {
		const { tracks, leave } = hovered();
		const [short, later] = tracks;
		clock += 200;
		leave();
		clock += 50;
		expect(short!.shown).toBe(150);
		expect(later!.shown).toBe(0);
		expect(later!.currentTime).toBe(150);
	});
});

// Chromium sometimes stops updating an animation run back past its start (`fill: forwards`): its `playState` reads
// `finished`, its `currentTime` goes on below 0, and its `finished` never settles (found while testing the export dialog). The stand-in's `finished` never settles either: the run back ends on the player's clock.
describe("a run back whose finished never settles", () => {
	it("ends on the clock 50 ms after its end, taking what is past it, and the state it interrupted resumes", () => {
		vi.useFakeTimers();
		const { attributes, leave } = hovered();
		clock += 200;
		leave();
		// Due at 200 ms on the clock: not before 50 ms past it.
		clock += 249;
		vi.advanceTimersByTime(249);
		expect(attributes.get("data-rupa-state")).toBe("hover");
		clock += 1;
		vi.advanceTimersByTime(1);
		expect(attributes.has("data-rupa-state")).toBe(false);
	});

	it("waits for the timeline when its timer comes first (a frame late), and never ends while paused", () => {
		vi.useFakeTimers();
		const { attributes, root, leave } = hovered();
		clock += 200;
		leave();
		// The timer is due, the timeline has not reached the end yet: it asks again.
		clock += 150;
		vi.advanceTimersByTime(250);
		expect(attributes.get("data-rupa-state")).toBe("hover");
		const player = (root as unknown as { rupa: { pause(): void; play(): void } }).rupa;
		player.pause();
		clock += 1000;
		vi.advanceTimersByTime(1000);
		expect(attributes.get("data-rupa-state")).toBe("hover");
		player.play();
		clock += 100;
		vi.advanceTimersByTime(100);
		expect(attributes.has("data-rupa-state")).toBe(false);
	});

	it("does nothing once its root left the page", () => {
		vi.useFakeTimers();
		const { attributes, root, leave } = hovered();
		clock += 200;
		leave();
		(root as { isConnected: boolean }).isConnected = false;
		clock += 300;
		vi.advanceTimersByTime(300);
		expect(attributes.get("data-rupa-state")).toBe("hover");
	});
});
