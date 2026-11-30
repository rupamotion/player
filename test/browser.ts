// What the player's browser tests share (the core's in Chromium, the inline copy's in three engines): the page's own
// frames to wait on, and `platform()`, the page's timers, frames, listeners and observers as the player asks for them:
// held as a background tab or the back / forward cache would hold them, and counted to prove each one released. Outside
// `src/`: neither the fence nor the coverage reads it.
import { vi } from "vitest";

/** The callbacks the tests give the platform: `platform()` leaves them alone and does not count them. */
export const ours = new WeakSet<object>();

/** The page's timeline time: the player's clock. */
export const now = (): number => document.timeline.currentTime as number;

/** The next frame of the page. */
export const frame = (): Promise<void> =>
	new Promise((resolve) => {
		const step = () => resolve();
		ours.add(step);
		requestAnimationFrame(step);
	});

/** Frames until `ok`; fails after `ms` of the page's time (a timeout, not a bound the test asserts). */
export async function until(ok: () => boolean, label: string, ms = 5000): Promise<void> {
	const end = performance.now() + ms;
	while (!ok()) {
		if (performance.now() > end) throw new Error(`timed out: ${label}`);
		await frame();
	}
}

/** Frames until the timeline has moved `ms` on. */
export async function wait(ms: number): Promise<void> {
	const end = now() + ms;
	await until(() => now() >= end, `${ms} ms`, ms + 5000);
}

/** What `platform()` counts: each listener (its signal), observer, timer and frame the player asked for. */
export interface Left {
	/** Listeners added, and those whose signal is not aborted. */
	readonly added: number;
	readonly listeners: number;
	readonly observers: number;
	readonly timers: number;
	readonly frames: number;
}

/** What `platform()` gives a test. */
export interface Platform {
	/**
	 * `true`: every pending timer and frame of the player (and each new one) is held (a background tab's throttling, a
	 * page frozen in the back / forward cache); `false`: each runs at the delay it had left, as the browser lets it go.
	 */
	hold(on: boolean): void;
	/** The delay (ms) each pending timer of the player was set with, in the order they were set. */
	delays(): number[];
	/** What the player holds now. */
	left(): Left;
}

type Add = typeof EventTarget.prototype.addEventListener;

/** The page's timers, frames, listeners and observers, spied on (`vi.restoreAllMocks` lets them go). */
export function platform(): Platform {
	const signals: (AbortSignal | undefined)[] = [];
	for (const target of [EventTarget.prototype, window]) {
		const add: Add = target.addEventListener;
		vi.spyOn(target, "addEventListener").mockImplementation(function (
			this: EventTarget,
			type: string,
			listener: EventListenerOrEventListenerObject | null,
			options?: boolean | AddEventListenerOptions,
		) {
			if (listener && !ours.has(listener)) signals.push(typeof options == "object" ? options.signal : undefined);
			add.call(this, type, listener, options);
		});
	}
	const kinds = [MutationObserver, IntersectionObserver];
	const observed = kinds.map((kind) => vi.spyOn(kind.prototype, "observe"));
	const disconnected = kinds.map((kind) => vi.spyOn(kind.prototype, "disconnect"));

	let held = false;
	let next = 1e6;
	const native = {
		set: window.setTimeout.bind(window),
		clear: window.clearTimeout.bind(window),
		ask: window.requestAnimationFrame.bind(window),
		cancel: window.cancelAnimationFrame.bind(window),
	};
	/** A timer of the player: its handler, its delay, when it is due (or, held, what is left of it), its native id. */
	const timers = new Map<number, { run: () => void; ms: number; due: number; id?: number }>();
	const frames = new Map<number, { run: FrameRequestCallback; id?: number }>();
	const armTimer = (key: number) => {
		const timer = timers.get(key)!;
		timer.id = native.set(
			() => {
				timers.delete(key);
				timer.run();
			},
			Math.max(0, timer.due - performance.now()),
		);
	};
	const armFrame = (key: number) => {
		const request = frames.get(key)!;
		request.id = native.ask((time) => {
			frames.delete(key);
			request.run(time);
		});
	};
	vi.spyOn(window, "setTimeout").mockImplementation(((handler: () => void, ms = 0) => {
		if (ours.has(handler)) return native.set(handler, ms);
		const key = next++;
		timers.set(key, { run: handler, ms, due: performance.now() + ms });
		if (!held) armTimer(key);
		return key;
	}) as typeof setTimeout);
	vi.spyOn(window, "clearTimeout").mockImplementation((key) => {
		const timer = timers.get(key as number);
		if (!timer) return native.clear(key);
		if (timer.id !== undefined) native.clear(timer.id);
		timers.delete(key as number);
	});
	vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
		if (ours.has(callback)) return native.ask(callback);
		const key = next++;
		frames.set(key, { run: callback });
		if (!held) armFrame(key);
		return key;
	});
	vi.spyOn(window, "cancelAnimationFrame").mockImplementation((key) => {
		const request = frames.get(key);
		if (!request) return native.cancel(key);
		if (request.id !== undefined) native.cancel(request.id);
		frames.delete(key);
	});
	return {
		hold(on) {
			held = on;
			for (const [key, timer] of timers) {
				if (on && timer.id !== undefined) {
					native.clear(timer.id);
					timer.id = undefined;
					// Held: what was left of its delay stays left.
					timer.due -= performance.now();
				} else if (!on && timer.id === undefined) {
					timer.due += performance.now();
					armTimer(key);
				}
			}
			for (const [key, request] of frames) {
				if (on && request.id !== undefined) {
					native.cancel(request.id);
					request.id = undefined;
				} else if (!on && request.id === undefined) armFrame(key);
			}
		},
		delays: () => [...timers.values()].map((timer) => timer.ms),
		left() {
			const gone = disconnected.flatMap((spy) => spy.mock.contexts as unknown[]);
			return {
				added: signals.length,
				listeners: signals.filter((signal) => !signal?.aborted).length,
				observers: observed.flatMap((spy) => spy.mock.contexts as unknown[]).filter((o) => !gone.includes(o)).length,
				timers: timers.size,
				frames: frames.size,
			};
		},
	};
}
