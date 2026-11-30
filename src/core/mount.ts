// The player's core: it controls the CSS animations a Rupamotion export writes, from the flow's table (`PlayerData`:
// the root class, the states, the triggers, the properties a state's pose is read from). It carries no keyframe and
// evaluates nothing: every animation stays CSS. It runs the state machine, the triggers (hover, click, in view), the run
// back of a released trigger, the loop back, the pose a state starts from, SMIL `d` and the in-view start, and the
// `Player` controls them: pause, seek, speed, events. Every entry goes through `guard`: an error makes the player inert
// and never reaches the page.
//
// The clock: a state's time `stateTime()` is `baseTime` at the timeline's `baseClock`, going `direction` (1, or -1 while
// a release runs back) at `rate` (the speed), frozen while paused or waiting to enter the viewport, within `[0, the
// chain's length]`. Every CSS animation of the state started with it, so `currentTime` = `stateTime()`; `sync` writes
// the clock to them (rate, start time or pause), to SMIL (the outer `<svg>`'s clock) and to the one timer (the loop back
// or `complete`). What a timer or a promise ends (a loop back, a run back) takes the time past its end, so a state that
// follows is on the clock too, exactly as the editor's own playback (a differential test compares the two).
//
// The code is written for its gzipped size (the core is pasted into every snippet that needs a script): loose equality
// where it is exact, no helper that is used once. The build mangles every name, so the names here are for the reader;
// the fields of the internal objects end in `_`, which the build shortens too (`mangleProps`, `scripts/build.ts`).

import type { PlayerData, PlayerDataInput, PlayerLoop, PlayerState } from "../data";
import { LoopAt, StateAt, TriggerAt } from "../data";
import { emit, guard, inert, listen } from "./guard";
import type { Life, Listeners } from "./guard";
import { clean, find, isClass } from "./table";

/** A SMIL animation: its element, its state, its begin (s). */
type Smil = [element: SVGAnimationElement, state: string | undefined, begin: number];

/** The index of each field of a `Smil`. */
const enum SmilAt {
	Element,
	State,
	Begin,
}

/** The index of each value the `Player`'s getters read (`read`). */
const enum Field {
	State,
	States,
	Time,
	Duration,
	Paused,
	Speed,
}

/** The state attribute: the API without JavaScript. */
const STATE = "data-rupa-state";

/** Set while the default chain waits for the root to enter the viewport (its CSS pauses every animation). */
const WAIT = "data-rupa-wait";

/**
 * The events a `Player` sends (`player.on(type, listener)`):
 *
 * - `statechange`: a state began: a trigger fired or was released, `play(state)` ran, `data-rupa-state` was set from
 *   outside, a chain looped back, or a run back ended and resumed what it interrupted. The root also dispatches the DOM
 *   event `rupastatechange` (`event.detail.state`) at the same moment.
 * - `complete`: the chain of the state that plays reached its end (a chain with an end and no loop back), once each
 *   time the state begins or is sought.
 * - `play`: the player runs again after `pause()`: `play()` went on, or a state began (a state always plays).
 * - `pause`: `pause()` froze it.
 * - `error`: something threw inside the player, which went inert (`fatal: true`, `error`): its CSS animations play on
 *   by themselves, every call of it does nothing from then on.
 *
 * Mounting sends no event. A listener that calls the player (`play`, `seek`, …) is not interrupted: the call runs after
 * every listener of the event, in a task of its own.
 */
export type PlayerEventType = "statechange" | "complete" | "play" | "pause" | "error";

/**
 * What a player's listener is given.
 *
 * @example
 * ```ts
 * player.on("statechange", (event) => console.log(event.state, event.player.time));
 * player.on("error", (event) => reportToMonitoring(event.error));
 * ```
 */
export interface PlayerEvent<S extends string = string> {
	/** The event's type. */
	readonly type: PlayerEventType;
	/** The player that sends it. */
	readonly player: Player<S>;
	/** The state that plays once the event is sent (`player.state`). */
	readonly state: S | null;
	/** `error` only: always `true`, the player went inert. */
	readonly fatal?: true;
	/** `error` only: what was thrown inside the player. */
	readonly error?: unknown;
}

/** The options of `mount`: none yet (the `.rupaplay` loader's options are `MountFileOptions`, in `/file`). */
export type MountOptions = Readonly<Record<never, never>>;

/**
 * A player: it controls the CSS animations of one exported root. `mount` returns it, and the root holds it as
 * `root.rupa`.
 *
 * A call never throws once the player is inert (after an internal error) or destroyed; before that only a wrong
 * argument throws (`RangeError`), as said for each method. The getters keep telling where the player stopped after it
 * was destroyed. The type parameter `S` names the states (`mount<"idle" | "hover">(root, data)`).
 *
 * @example
 * ```ts
 * const player = mount<"idle" | "open">(document.querySelector(".card")!, data);
 * player.on("complete", () => player.play("idle"));
 * player.setSpeed(0.5);
 * player.play("open");
 * ```
 */
export interface Player<S extends string = string> {
	/** The element the player is mounted on (the export's root, with `data-rupa`). */
	readonly root: Element;
	/**
	 * The state that plays: the one `data-rupa-state` names, else the table's default state. `null` when there is
	 * none: no default chain, or the attribute names a state the table does not know.
	 */
	readonly state: S | null;
	/** The names of every state of the table, in its order (a new array at each read). */
	readonly states: readonly S[];
	/**
	 * Milliseconds since the state began, on its own clock: frozen while paused, going back while a released trigger
	 * runs back, within `[0, duration]`.
	 */
	readonly time: number;
	/** The length of the state's chain in milliseconds; `null` without an end (an endless clip, a loop back, no table). */
	readonly duration: number | null;
	/** Whether `pause()` froze the player. A state that begins plays again. */
	readonly paused: boolean;
	/** The rate the chain plays at: 1 by default, and 1 again once the player is destroyed. */
	readonly speed: number;
	/**
	 * Sets `speed`: the state that plays and the following ones run at that rate (2 is twice as fast), SMIL included.
	 *
	 * @param speed A number from `1e-6` to `1e6`.
	 * @throws {RangeError} When `speed` is not a number within that range.
	 * @example
	 * ```ts
	 * player.setSpeed(0.25); // a quarter of the speed, to check an animation
	 * ```
	 */
	setSpeed(speed: number): void;
	/**
	 * Without a state: goes on after `pause()` (nothing happens when it is not paused). With a state: plays that state
	 * from its start, as setting `data-rupa-state` does, paused or not; `null` plays the default chain from its start.
	 * A state a trigger plays starts as if that trigger fired (the table's first one for it): its release (a second
	 * click, the pointer leaving, the element leaving the viewport) runs back to what played before. Once the player is
	 * inert or destroyed, a state is still written to `data-rupa-state`, so the CSS plays it.
	 *
	 * @param state The state to play, or `null` for the default chain; none to go on.
	 * @throws {RangeError} When `state` is a name the table does not know.
	 * @example
	 * ```ts
	 * player.play("open"); // from the start of "open"
	 * player.pause();
	 * player.play(); // goes on where it was
	 * ```
	 */
	play(state?: S | null): void;
	/** Freezes the state where it is (its CSS animations and SMIL with it); `play()` goes on. */
	pause(): void;
	/**
	 * Goes to `ms` in the state's chain, clamped to `[0, duration]` (a chain that loops back: to its loop time). Paused,
	 * it stays paused there. A released trigger running back stops doing so: the state plays forward from `ms`. While
	 * the default chain waits to enter the viewport, it stays at 0.
	 *
	 * @param ms Milliseconds since the state began.
	 * @throws {RangeError} When `ms` is not a finite number.
	 * @example
	 * ```ts
	 * player.pause();
	 * player.seek(player.duration ?? 0); // shows the end of the chain
	 * ```
	 */
	seek(ms: number): void;
	/**
	 * Adds `listener` for the events of `type`. A listener that throws is reported to the page (`reportError`, as an
	 * `EventTarget` does) and the others still run.
	 *
	 * @param type The event to listen to (see `PlayerEventType`).
	 * @param listener Called with the `PlayerEvent`.
	 * @returns A function that removes the listener.
	 * @example
	 * ```ts
	 * const off = player.on("statechange", ({ state }) => console.log("now", state));
	 * off();
	 * ```
	 */
	on(type: PlayerEventType, listener: (event: PlayerEvent<S>) => void): () => void;
	/**
	 * Releases every listener, observer and timer of the player and lets go of the root (`root.rupa` becomes `0`, so it
	 * can be mounted again). The DOM and the CSS animations stay and play on forward at speed 1, as without the player.
	 * Sends no event.
	 */
	destroy(): void;
}

/** A root of the export, with the player that holds it (`0` once that one is destroyed). */
export type Root = Element & { rupa?: Player | 0 };

/** What plays, kept to resume on a release: its state, time, pose variables, trigger, and what that one resumes. */
interface Snap {
	readonly state_: string | null;
	readonly time_: number;
	readonly poses_: readonly string[];
	readonly trigger_: number;
	readonly back_: Snap | null;
}

/**
 * A run back: its trigger and the animations running back (the others stay paused). What it resumes is `back`: only a
 * state start changes that, and it ends the run back.
 */
interface Rev {
	readonly trigger_: number;
	readonly reversed_: Animation[];
}

/** An animation's timing as CSS gives it (numbers only). */
interface Timing {
	readonly delay: number;
	readonly duration: number;
	readonly iterations: number;
}

/**
 * The animations of the export in `root`: its CSS animations, not a page's transition or `animate()`, nor one of a root
 * nested in it (that root's own player controls those): the nearest root of its element (or none) holds `root`.
 */
const animationsOf = (root: Element): Animation[] =>
	root
		.getAnimations({ subtree: true })
		.filter(
			(animation) =>
				(animation as CSSAnimation).animationName &&
				((animation.effect as KeyframeEffect).target!.closest("[data-rupa]") || root).contains(root),
		);

/** Sets `data-rupa-state` on `root` (`null`: takes it away). */
export const put = (root: Element, state: string | null): void =>
	state == null ? root.removeAttribute(STATE) : root.setAttribute(STATE, state);

/**
 * The check of an entry given a root (`mount`, the inline `mount` and `setState`): a root that is not an object is the
 * caller's mistake, a `TypeError` without a message (its stack names the call).
 */
export const need = (root: unknown): void => {
	if (!root || typeof root != "object") throw TypeError();
};

/**
 * A state's loop back, if it has one above the timer's floor: a loop of 15 ms or less (or a time that is not a number,
 * from a table edited by hand) has none, so a timer can never spin.
 */
const loopOf = (state: PlayerState | undefined): PlayerLoop | undefined =>
	(state?.[StateAt.Loop]?.[LoopAt.Time] as number) > 15 ? state![StateAt.Loop] : undefined;

/**
 * The player of `root` (an element of the export with `data-rupa`) for the checked table `data`: its triggers and
 * observers. A root a player already holds (this copy's or another copy's of the player) returns that one.
 */
export const start = /* @__PURE__ */ guard(0, (root: Root, data: PlayerData): Player => {
	if (root.rupa) return root.rupa;
	const life: Life = { o: [] };
	const listeners: Listeners<PlayerEvent> = [];
	// API calls made while the player sends an event: run after it, in a task of their own (never recursive).
	const queue: (() => void)[] = [];
	// The triggers fired and not released: only these come back when a release resumes what it interrupted.
	const held = new Set<number>();
	const abort = new AbortController();
	const names = data.s.map((state) => state[StateAt.Name]);
	let current: string | null = null;
	// The animations of the state that plays, kept from its start: `getAnimations` leaves out one that has ended
	// without a fill (a split text unit's), which a run back (or a restart of an export without a flow) must play too.
	// One the browser canceled is dropped at the next sync: a state change cancels the last state's.
	let animations: Animation[] = [];
	let trigger = -1;
	let back: Snap | null = null;
	let reverse: Rev | null = null;
	let wait = data.w;
	let timer: ReturnType<typeof setTimeout> | undefined;
	let later: ReturnType<typeof setTimeout> | undefined;
	let frame = 0;
	let paused = 0;
	// `paused` as the events last told it.
	let told = 0;
	let rate = 1;
	let baseTime = 0;
	let baseClock = 0;
	let direction = 1;
	let completed = 0;
	let sending = 0;
	// The state a queued `play(state)` asks for, until it runs: a destroy before then still sets its attribute, as it
	// does outside a listener.
	let asked: string | null | undefined;
	// SMIL: the outer `<svg>` (its clock is every `<animate>`'s), and its time when this state's time was 0 (s).
	let svg: SVGSVGElement | null | undefined;
	let svgBase = 0;
	// The `<svg>`'s time as last read or written while it stands still: the same is not written again (Chromium truncates
	// each write to whole microseconds, so a time read and written back went back).
	let svgWritten: number | undefined;
	let smil: Smil[] = [];
	let poses: (readonly [element: HTMLElement, property: string, variable: string])[] = [];
	let observer: MutationObserver;
	// Reduced motion, when the export writes its block.
	let reducedMotion: MediaQueryList | undefined;
	const doc = root.ownerDocument;
	// The root's own document's timeline (a root in a same-origin iframe: the iframe's).
	const now = (): number => doc.timeline.currentTime as number;
	// The clock as it runs: past a run back's end it goes below 0, by what a resume takes (the editor's leftover).
	const rawTime = (): number => (paused || wait ? baseTime : baseTime + direction * rate * (now() - baseClock));
	// The state's time: within [0, its chain's length] (an endless one: up to 10¹² ms, so every time stays finite).
	const stateTime = (): number => Math.max(0, Math.min(rawTime(), playing()?.[StateAt.Length] ?? 1e12));
	const rebase = (time: number, towards: number): void => {
		baseTime = time;
		baseClock = now();
		direction = towards;
	};
	const stateOf = (name: string | null): PlayerState | undefined =>
		data.s.find((state) => state[StateAt.Name] == (name ?? data.e));
	const playing = (): PlayerState | undefined => stateOf(current);
	const playingName = (): string | null => playing()?.[StateAt.Name] ?? null;
	const isInFirstClip = (name: string | null, time: number): boolean | undefined => {
		const state = stateOf(name);
		return state && !(state[StateAt.Chain][1] && time >= (state[StateAt.FirstEnd] as number));
	};
	const inFirstClip = (): boolean | undefined => isInFirstClip(current, stateTime());
	const send = (type: PlayerEventType, extra?: object): void => {
		sending++;
		if (type == "statechange")
			root.dispatchEvent(new CustomEvent("rupastatechange", { detail: { state: current ?? data.e } }));
		emit(listeners, type, { type, player, state: playingName(), ...extra });
		sending--;
	};
	const detach = (): void => {
		inert(life);
		root.rupa = 0;
		if (asked !== undefined) put(root, asked);
	};
	// A root taken out of the page cleans itself up at the first chance.
	const connected = (): boolean => root.isConnected || (detach(), false);
	const posesOnScreen = (): string[] =>
		poses.map(([element, property]) => getComputedStyle(element).getPropertyValue(property));
	const writePoses = (values: readonly string[]): void =>
		poses.forEach(([element, , variable], index) => element.style.setProperty(variable, values[index]!));
	// What plays now, to resume on a release: its state, time, pose variables, trigger and what that resumes.
	const snapshot = (): Snap => ({
		state_: current,
		time_: stateTime(),
		poses_: poses.map(([element, , variable]) => element.style.getPropertyValue(variable)),
		trigger_: trigger,
		back_: back,
	});
	// Held triggers only, each once (the editor's `pruned`).
	const prune = (snap: Snap | null, fired?: number): Snap | null =>
		!snap || snap.trigger_ < 0
			? snap
			: held.has(snap.trigger_) && snap.trigger_ != fired
				? { ...snap, back_: prune(snap.back_, fired) }
				: isInFirstClip(snap.state_, snap.time_)
					? prune(snap.back_, fired)
					: { ...snap, trigger_: -1, back_: null };
	const setAttribute = (name: string | null): void => {
		put(root, name);
		observer.takeRecords();
	};
	// Begins state `name`'s SMIL animations anew from their begin, the outer `<svg>`'s time taken as the state's 0.
	// Without a state's own SMIL that time is kept, so the state rewinds the `<svg>` (an export without a flow). Under
	// reduced motion nothing begins and the `<svg>`'s time stays where it is (nothing replays).
	// `svgBase` from the `<svg>`'s time, `offset` (s) the state's time there; `svgWritten` what `writeSvg` writes now, so
	// it writes nothing.
	const readSvg = (offset: number): void => {
		svgWritten = (svgBase = svg!.getCurrentTime() - offset) + offset;
	};
	const beginSmil = (name: string | null): void => {
		const reduced = reducedMotion?.matches;
		if (!reduced)
			for (const item of smil) {
				const clone = item[SmilAt.Element].cloneNode() as SVGAnimationElement;
				clone.setAttribute("begin", "indefinite");
				item[SmilAt.Element].replaceWith(clone);
				item[SmilAt.Element] = clone;
				if (item[SmilAt.State] == name) clone.beginElementAt(item[SmilAt.Begin]);
			}
		// Read once they have begun: Firefox answers the time it last kept until an animation element changes, and begins
		// them at the time it is now.
		if (svg && (reduced || smil[0])) readSvg(reduced ? stateTime() / 1e3 : 0);
	};
	// Speed or a pause on SMIL: the `<svg>` paused, its time set from the clock, every frame while it runs, until a
	// finite chain's end (a seek asks again).
	const writeSvg = (): void => {
		const time = svgBase + stateTime() / 1e3;
		if (time != svgWritten) svg!.setCurrentTime((svgWritten = time));
	};
	const tick = guard(life, (): void => {
		if (connected()) {
			writeSvg();
			if (stateTime() < (playing()?.[StateAt.Length] ?? 1 / 0)) frame = requestAnimationFrame(tick);
		}
	});
	// The clock written to the state's animations (read anew every time: one made anew runs at rate 1; `read`, the
	// mount's, has just been read), SMIL and the timer. A canceled one (`idle`) is skipped: played through the API it
	// would run on as the page's own.
	const sync = (read?: Animation[]): void => {
		// The timer and the frame first: a release syncs, and nothing before them can fail.
		clearTimeout(timer);
		cancelAnimationFrame(frame);
		if (reverse) {
			// One that has reached its start is left as it is: `play()` would rewind it to its end and run it back again; its
			// pending `finished` ends the run back (a page shown again before its first frame, a pause then).
			for (const animation of reverse.reversed_)
				if (animation.playState != "idle" && (animation.currentTime as number) > 0) {
					animation.pause();
					animation.playbackRate = -rate;
					if (!paused) animation.play();
				}
		} else if (!wait)
			// Waiting, the CSS holds them: a rate or a time set through the API would start them.
			for (const animation of (animations = [
				...new Set([...animations.filter((each) => each.playState != "idle"), ...(read || animationsOf(root))]),
			])) {
				animation.playbackRate = rate;
				if (paused) {
					animation.pause();
					animation.currentTime = stateTime();
				} else animation.startTime = now() - stateTime() / rate;
			}
		// What runs on: never once the player is inert (a release syncs too).
		const running = !paused && !reverse && !life.x;
		if (svg) {
			if (!reverse) writeSvg();
			// Driven from frames only while it runs at a speed other than 1; during a run back SMIL runs on forward (it
			// cannot run backwards), and once inert it is left running with the CSS.
			if (paused || (rate != 1 && running)) {
				svg.pauseAnimations();
				if (running) frame = requestAnimationFrame(tick);
			} else {
				svg.unpauseAnimations();
				// Running on its own: its time is no longer the one last written.
				svgWritten = NaN;
			}
		}
		const state = playing();
		const loop = loopOf(state);
		const end = loop ? loop[LoopAt.Time] : state?.[StateAt.Length];
		// The loop back, or `complete` at the chain's end; never sooner than 16 ms (a chain of length 0 cannot spin).
		if (running && !wait && end != null && (loop || !completed))
			timer = setTimeout(
				guard(life, () => {
					if (connected()) {
						// On the clock: a timer the browser held back (a background tab) takes what is past the loop's time, within
						// the loop when it leads back to its own state. One run before the timeline reached its time (the
						// timeline moves with the frames, a timer with the wall clock) is set again: a loop never restarts early
						// (found by the differential test).
						if (stateTime() < end) sync();
						else if (loop)
							enter(
								loop[LoopAt.State],
								(stateTime() - loop[LoopAt.Time]) %
									(loop[LoopAt.State] == state![StateAt.Name] ? loop[LoopAt.Time] : 1 / 0),
							);
						else {
							completed = 1;
							send("complete");
						}
					}
				}),
				Math.min(Math.max((end - stateTime()) / rate || 0, 16), 2e9),
			);
		// A run back ends on the clock too, 50 ms after its `finished` was due, with what is past its end: Chromium sometimes
		// stops updating an animation run back past its start, and its `finished` never settles (a hover state stayed
		// on). One the timeline has not reached yet asks again; paused, none.
		if (reverse && !paused)
			timer = setTimeout(
				guard(life, () => {
					if (connected()) {
						if (rawTime() > 0) sync();
						else resume(back, -rawTime());
					}
				}),
				rawTime() / rate + 50,
			);
		if (told != paused) {
			told = paused;
			send(paused ? "pause" : "play");
		}
	};
	// Plays `snap`'s state from its time (and `past` beyond it) with its pose: the animations made anew (their keyframes
	// read the variables). A state change plays, paused or not.
	const resume = (snap: Snap | null, past = 0): void => {
		const target = prune(snap)!;
		reverse = null;
		wait = completed = paused = 0;
		writePoses(target.poses_);
		setAttribute("");
		animationsOf(root);
		setAttribute(target.state_);
		root.removeAttribute(WAIT);
		// Its trigger and what that resumes, before any event (a listener may fire another trigger at once).
		current = target.state_;
		trigger = target.trigger_;
		back = target.back_;
		rebase(target.time_ + past, 1);
		beginSmil(current ?? data.e);
		sync();
		send("statechange");
	};
	// A state from `from` (its start), from the pose on screen, for trigger `index` resuming `resumes`.
	const enter = (name: string | null, from = 0, index = -1, resumes: Snap | null = null): void =>
		resume({ state_: name, time_: from, poses_: posesOnScreen(), trigger_: index, back_: resumes });
	const fire = (index: number): void => {
		held.add(index);
		if (reverse?.trigger_ == index) {
			// Forward again from where it is: its trigger and what that resumes are still `trigger` and `back` (only a state
			// start changes them, and it ends the run back).
			rebase(stateTime(), 1);
			paused = 0;
			reverse = null;
			// A trigger's state: never the default chain (`null`).
			beginSmil(current);
			sync();
			return;
		}
		// What its release resumes: what plays now, with held triggers only. During another one's run back that one is not
		// held and still in its first clip: what it would have resumed.
		enter(data.t[index]![TriggerAt.State], 0, index, prune(snapshot(), index));
	};
	// 1 when it does nothing: its trigger is not the state that plays, runs back already, or has moved on from its first
	// clip (a click fires then).
	const release = (index: number): 1 | void => {
		const state = playing()!;
		if (!data.t[index]![TriggerAt.Back]) return 1;
		held.delete(index);
		if (trigger != index || reverse || !inFirstClip()) return 1;
		const from = Math.min(stateTime(), state[StateAt.FirstEnd] as number);
		if (state[StateAt.Endless] || from <= 0) return resume(back);
		const reversed: Animation[] = [];
		// Each one paused: one of the first clip, finite, runs back; the others stay paused. One that ended before the clip's
		// time holds its end until the run back reaches it, as the clip played backwards: its end delay reaches that time,
		// or `play()` would rewind it to its own end and run it back at once. Paused first, the rate set at once (WebKit's
		// `reverse()` applied later and ran some back from 0), then seeked and played (`sync`). Without the pause Chromium's
		// compositor kept the transform it drew (a card flip's faces frozen, both hidden); a start time set instead of
		// `play()` reached it as not begun yet, drawn without its fill until its turn.
		for (const animation of animations.filter((each) => each.playState != "idle")) {
			const timing = animation.effect!.getTiming() as Timing;
			animation.pause();
			if (timing.delay < (state[StateAt.FirstEnd] as number) && timing.iterations < 1 / 0) {
				reversed.push(animation);
				animation.effect!.updateTiming({
					endDelay: Math.max(0, from - timing.delay - timing.duration * timing.iterations),
				});
				animation.currentTime = from;
			}
		}
		rebase(from, -1);
		paused = 0;
		const run: Rev = (reverse = { trigger_: index, reversed_: reversed });
		sync();
		// Its end resumes what it interrupted, with what is past the end (on the clock, as the editor's playback). A run
		// back canceled (its root hidden) rejects `finished`: it ends there.
		const end = guard(life, () => reverse == run && resume(back, Math.max(-rawTime(), 0)));
		Promise.all(reversed.map((animation) => animation.finished)).then(end, end);
	};
	// A state set from outside (`play(state)`, the attribute) plays as its first trigger fired: what it cuts comes back on
	// that trigger's release. A state no trigger plays has nothing to come back to. From its start, also while it runs back.
	const ask = (name: string | null, index = data.t.findIndex((each) => each[TriggerAt.State] == name)): unknown =>
		index < 0 ? enter(name) : ((reverse = null), fire(index));
	// A click releases its state, else fires it (the release forgot it as held: the fire holds it again).
	const toggle = (index: number): unknown => release(index) && fire(index);
	// An API call or a DOM trigger: while an event is sent, queued to a task of its own (never recursive, and the
	// listeners see the states in the order they came).
	const defer = (call: () => void): void => {
		if (!sending) call();
		else if (queue.push(guard(life, call)) < 2) later = setTimeout(drain);
	};
	const api = <A extends unknown[]>(call: (...args: A) => void, check?: (...args: A) => void) =>
		guard(life, (...args: A): void => defer(() => call(...args)), check);
	const drain = guard(life, (): void => {
		for (const call of queue.splice(0)) call();
	});
	// What the getters read: never inert, so a destroyed player still tells where it stopped. `states` is a copy (a
	// caller that changes it changes nothing of the player).
	const read = guard(
		0,
		(field: Field) =>
			[playingName(), [...names], stateTime(), playing()?.[StateAt.Length] ?? null, !!paused, rate][field],
	);
	const go = api((name?: string | null): void => {
		asked = undefined;
		if (name !== undefined) ask(name);
		else if (paused) {
			rebase(baseTime, direction);
			paused = 0;
			sync();
		}
	});
	const setSpeed = api(
		(speed: number): void => {
			rebase(stateTime(), direction);
			rate = speed;
			sync();
		},
		// Within [10⁻⁶, 10⁶]: every time the clock gives the animations stays finite.
		(speed) => {
			if (typeof speed != "number" || !(speed >= 1e-6 && speed <= 1e6))
				throw RUPA_DEV ? RangeError(`speed ${String(speed)}`) : RangeError();
		},
	);
	const player: Player = {
		root,
		get state() {
			return read(Field.State) as string | null;
		},
		get states() {
			return read(Field.States) as string[];
		},
		get time() {
			return read(Field.Time) as number;
		},
		get duration() {
			return read(Field.Duration) as number | null;
		},
		get paused() {
			return read(Field.Paused) as boolean;
		},
		get speed() {
			return read(Field.Speed) as number;
		},
		// A method, not a setter: `player?.setSpeed(2)` works where an assignment cannot.
		setSpeed,
		// An inert or destroyed player still sets the attribute, so the CSS plays the state as without JavaScript.
		play: guard(
			0,
			(name?: string | null): void => {
				if (!life.x) go(name === undefined ? name : (asked = name));
				else if (name !== undefined) put(root, name);
			},
			(name) => {
				if (!life.x && name != null && !names.includes(name))
					throw RUPA_DEV ? RangeError(`state ${String(name)}`) : RangeError();
			},
		),
		pause: api((): void => {
			if (!paused) {
				rebase(stateTime(), direction);
				paused = 1;
				sync();
			}
		}),
		seek: api(
			(ms: number): void => {
				const state = playing();
				reverse = null;
				completed = 0;
				// Waiting, the CSS holds the animations at 0: the clock stays there.
				rebase(
					wait ? 0 : Math.min(Math.max(ms, 0), loopOf(state)?.[LoopAt.Time] ?? state?.[StateAt.Length] ?? 1 / 0),
					1,
				);
				sync();
			},
			(ms) => {
				if (!Number.isFinite(ms)) throw RUPA_DEV ? RangeError(`seek ${String(ms)}`) : RangeError();
			},
		),
		// A listener that is not a function is reported when it is called, as any that throws.
		on: guard(0, (type: PlayerEventType, listener: (event: PlayerEvent) => void) =>
			guard(0, listen(listeners, type, listener)),
		) as Player["on"],
		// Not queued: a listener that destroys lets go of the root at once, so a `mount` or `play(state)` after it works as
		// outside a listener; it sends no event.
		destroy: guard(life, detach),
	};
	root.rupa = player;
	guard(life, (): void => {
		// Released however the player ends, before anything that may fail: the wait (its CSS holds every animation at 0),
		// a run back (none left at a negative rate or paused by it), the CSS and SMIL left running at speed 1 (`sync` once
		// inert), the listeners; an error is sent first.
		life.o.push(
			() => abort.abort(),
			() => root.removeAttribute(WAIT),
			() => {
				clearTimeout(later);
				// Forward at speed 1, as the CSS alone plays: the CSS and SMIL run on together. The sync clears the timer and
				// the frame.
				rebase(stateTime(), 1);
				rate = 1;
				reverse = null;
				sync();
			},
			(error) => {
				// What was thrown, given to the developer's listeners as data (typed so: the fence takes an `unknown` for a function).
				if (error) send("error", { fatal: true, error: error[0] as Error });
				listeners.length = 0;
			},
		);
		current = root.getAttribute(STATE);
		animations = animationsOf(root);
		// Mounted late: the time of one still running or paused (one that has ended holds its end), else since the first
		// began. `playState` is idle, running, paused or finished: only the two between "i" and "s" pass.
		const started = animations.find((animation) => animation.playState[0]! > "i");
		rebase(
			wait
				? 0
				: started
					? (started.currentTime as number)
					: now() - ((animations[0]?.startTime as number | null) ?? now()),
			1,
		);
		smil = [...root.querySelectorAll<SVGAnimationElement>("[data-rupa-s]")].map((element) => [
			element,
			element.dataset.rupaS,
			parseFloat((element.dataset.rupaB ?? element.getAttribute("begin"))!),
		]);
		svg = root.querySelector<SVGElement>("animate,set")?.ownerSVGElement;
		while (svg?.ownerSVGElement) svg = svg.ownerSVGElement;
		if (svg) readSvg(stateTime() / 1e3);
		// Each element, property and pose variable of the table.
		poses = data.p.flatMap(([selector, properties]) =>
			isClass(selector)
				? [...root.querySelectorAll<HTMLElement>(selector)].flatMap((element) =>
						properties.map((pair) => [element, ...pair] as const),
					)
				: [],
		);
		// The attribute set from outside: the pose is read with the state it leaves, then the new one is set.
		observer = new MutationObserver(
			guard(life, () => {
				if (connected()) {
					const name = root.getAttribute(STATE);
					setAttribute(current);
					ask(name);
				}
			}),
		);
		life.o.push(() => observer.disconnect());
		observer.observe(root, { attributeFilter: [STATE] });
		// Every listener of the player: guarded, released with its signal.
		const hear = <E extends Event>(
			target: EventTarget,
			type: string,
			listener: (event: E) => unknown,
			capture?: boolean,
		): void => target.addEventListener(type, guard(life, listener) as EventListener, { signal: abort.signal, capture });
		data.t.forEach(([kind, selector], index) => {
			const element = isClass(selector) && (root.matches(selector) ? root : root.querySelector(selector));
			if (!element) return;
			// A DOM trigger, deferred while the player sends an event.
			const act = (action: (index: number) => void): void => defer(() => action(index));
			if (kind == "hover") {
				let holds = 0;
				// A touch is decided at its end, as `:hover` on a phone: a tap (its `pointerup` on the element) turns the hover
				// on and holds it until a tap outside (heard in the capture phase: a `stopPropagation` does not hide it); a pan
				// ends in `pointercancel`, never `pointerup`, so a scroll turns nothing on or off. Its enter and leave, and the
				// mouse events a browser emulates after a tap, are not listened to. A pen is a touch (most have no hover and
				// tap as a finger does): "pen" and "touch" sort after "o", "mouse" and a synthetic event's "" before. In a
				// closed shadow root a tap on the element looks outside from the document: its own `pointerup` turns the hover
				// on again at once (a run back taken forward, a chain moved on restarted).
				let tapped = 0;
				const touch = (event: PointerEvent): boolean => event.pointerType > "o";
				const inside = (event: FocusEvent): boolean => element.contains(event.relatedTarget as Node);
				const out = () => holds && !--holds && act(release);
				hear(element, "pointerenter", (event: PointerEvent) => touch(event) || holds++ || act(fire));
				hear(element, "pointerup", (event: PointerEvent) => touch(event) && !tapped++ && (holds++ || act(fire)));
				hear(element, "focusin", (event: FocusEvent) => inside(event) || holds++ || act(fire));
				hear(element, "pointerleave", (event: PointerEvent) => touch(event) || out());
				hear(element, "focusout", (event: FocusEvent) => inside(event) || out());
				hear(
					doc,
					"pointerup",
					(event: PointerEvent) => tapped && !event.composedPath().includes(element) && ((tapped = 0), out()),
					true,
				);
			} else if (kind == "click") {
				hear(element, "click", () => act(toggle));
				hear(element, "keydown", (event: KeyboardEvent) => {
					if (event.target == element && (event.key == "Enter" || event.key == " ")) {
						event.preventDefault();
						act(toggle);
					}
				});
			} else if (kind == "inView") {
				let visible = false;
				const seen = new IntersectionObserver(
					guard(life, (entries: IntersectionObserverEntry[]) => {
						if (!connected()) return;
						const shown = entries[entries.length - 1]!.intersectionRatio >= 0.25;
						if (shown == visible) return;
						visible = shown;
						(shown ? fire : release)(index);
					}),
					{ threshold: 0.25 },
				);
				seen.observe(element);
				life.o.push(() => seen.disconnect());
			}
		});
		// A page shown again (a background tab, the back / forward cache): its chain re-synced from the clock, not from a
		// timer the browser held back (hidden, the same sync is harmless).
		const resync = () => connected() && sync();
		hear(doc, "visibilitychange", resync);
		hear(doc.defaultView || doc, "pageshow", resync);
		if (data.m)
			// Reduced motion changed while open: the state's SMIL begun (or not) at the clock's time, its CSS made anew given
			// the clock.
			hear((reducedMotion = matchMedia("(prefers-reduced-motion:reduce)")), "change", () => {
				if (connected()) {
					if (!wait) beginSmil(current ?? data.e);
					sync();
				}
			});
		if (wait) {
			root.setAttribute(WAIT, "");
			for (const animation of animations) animation.currentTime = 0;
			beginSmil("");
		} else if (current != null) beginSmil(current);
		// The animations just read: a large export's cost Chromium tens of milliseconds a read.
		sync(animations);
	})();
	return player;
});

/**
 * Mounts a player on an exported root and returns it (`root.rupa` holds it too).
 *
 * With `data`, the table is checked first: a part that fails is left out (the development build warns), a table of an
 * unknown version is ignored. Without `data`, the page's `<script type="application/json" data-rupa-data="<class>">`
 * whose class the root has is read; without one the player controls the root's animations alone, with no state. A root
 * that a player holds already (of this copy of the player or another) returns that player.
 *
 * @param root The export's root element (the one with `data-rupa`).
 * @param data The flow's table (`PlayerData`, e.g. imported from the export's `<base>.player.json`); none to read it
 *   from the page.
 * @param options None yet.
 * @returns The root's player. Only when reading `data` itself throws (a hostile getter) is nothing mounted: `undefined`.
 * @throws {TypeError} When `root` is not an object. Nothing else throws: an internal error makes the player inert.
 * @example
 * ```ts
 * import { mount } from "@rupamotion/player";
 * import data from "./hero.player.json";
 *
 * const player = mount<"idle" | "hover">(document.querySelector(".hero")!, data);
 * player.on("statechange", ({ state }) => console.log(state));
 * ```
 */
export const mount = /* @__PURE__ */ guard(
	0,
	(root: Root, data?: PlayerDataInput) => root.rupa || start(root, data === undefined ? find(root) : clean(data)),
	need,
) as <S extends string = string>(root: Element, data?: PlayerDataInput, options?: MountOptions) => Player<S>;
