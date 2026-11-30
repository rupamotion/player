// The property-based fuzz, one model for the core (`src/core/fuzz.browser.test.ts`, Chromium) and the
// committed inline copy (`src/fuzz.parity.browser.test.ts`, three engines): random sequences of API calls (`play` with a
// state, `null`, nothing or a wrong one, `pause`, `seek` and `speed` with any number, `on` with listeners that throw or
// call the API, `off`, `destroy`, a mount again, `states` changed by the caller), DOM events (hover by a mouse, a touch
// or a pen, a tap on the element or outside, a pan that starts on it, focus, click, keys, in view and out, the
// attribute written, the root hidden and shown, taken out and put back, the tab hidden and shown, the page shown from
// the cache), reduced motion turned on and off, and time: frames, waits long enough to cross the chain's timers, the
// page's timers and frames held for a while around a hidden tab or the cache (a loop back or `complete` held back, a
// run back ended by the clock with nothing run), and a page that wakes with its run back over before its first frame.
//
// After every step: no exception but the documented synchronous `RangeError` of a wrong argument (and only then), no
// error or unhandled rejection in the page, no `error` event (an internal error), `state` one of `states` or `null`,
// `time` finite within `[0, duration]`, `speed` within its range; a mount answers a wrong argument (it did not go inert
// while mounting); a pan changes no state; after each step that syncs the clock, every running animation follows it
// (its time is the player's: forward, or the ones running back); at every state start no animation runs back; after
// `destroy` none at a negative rate, and every listener, observer, timer and frame the run's players made released.
//
// Seeded: the same cases on every run. `RUPA_FUZZ_SEED` and `RUPA_FUZZ_RUNS` (environment, read by `vitest.config.ts`)
// run other seeds or more runs (a deeper local or nightly run); a failure names its seed.
import fc from "fast-check";
import { expect, vi } from "vitest";

import type { Player, PlayerEventType, Root } from "../src/core/mount";
import type { PlayerData, PlayerState } from "../src/data";
import { frame, ours, platform, wait } from "./browser";

declare global {
	/** `RUPA_FUZZ_SEED` and `RUPA_FUZZ_RUNS` of the environment, `""` when unset (`vitest.config.ts` `define`). */
	const RUPA_FUZZ: { readonly seed: string; readonly runs: string };
}

const CSS = `
@keyframes z-move { from { translate: 0px } to { translate: 100px } }
@keyframes z-fade { from { opacity: 1 } to { opacity: 0 } }
.z { display: block; width: 100px; height: 100px }
.z__box, .z__btn, .z__far { width: 40px; height: 40px }
.z__far { position: fixed; left: 0 }
:where(.z:not([data-rupa-state])) .z__box, :where(.z[data-rupa-state="enter"]) .z__box { animation: z-move 300ms linear both }
:where(.z[data-rupa-state="other"]) .z__box { animation: z-fade 200ms linear both }
:where(.z[data-rupa-state="loop"]) .z__box { animation: z-move 100ms linear both }
:where(.z[data-rupa-state="spin"]) .z__box { animation: z-move 150ms linear infinite }
:where(.z[data-rupa-state="hover"]) .z__box { animation: z-fade 250ms linear both, z-move 100ms 200ms linear both }
:where(.z[data-rupa-state="hover"]) .z__btn { animation: z-move 150ms linear infinite }
:where(.z[data-rupa-state="press"]) .z__btn { animation: z-fade 200ms linear both }
:where(.z[data-rupa-state="chain"]) .z__box { animation: z-fade 100ms linear both, z-move 100ms 100ms linear both }
`;

const MARKUP = `<div class="z" data-rupa><div class="z__box" tabindex="0"><i class="z__in">x</i></div><button class="z__btn">b</button><div class="z__far"></div><svg class="z__svg"><path d="M0 0H1"><animate data-rupa-s="hover" data-rupa-b="0" attributeName="d" to="M0 0H2" dur="0.3s" begin="indefinite"/></path></svg><p class="z__out">o</p></div>`;

const STATES: PlayerState[] = [
	["enter", 300, 0, [["enter", 0]], 300],
	["other", 200, 0, [["other", 0]], 200],
	["loop", 100, 0, [["loop", 0]], null, ["loop", 100]],
	["spin", null, 1, [["spin", 0]], null],
	["hover", 250, 0, [["hover", 0]], 300],
	["press", 200, 0, [["press", 0]], 200],
	[
		"chain",
		100,
		0,
		[
			["chain", 0],
			["other", 100],
		],
		200,
	],
];
const NAMES = STATES.map((state) => state[0]);

const TABLE: PlayerData = {
	v: 1,
	r: "z",
	e: "enter",
	w: 0,
	m: 1,
	s: STATES,
	t: [
		["hover", ".z__box", "hover", 1],
		["click", ".z__btn", "press", 1],
		["inView", ".z__far", "chain", 1],
		["click", ".z__box", "other", 0],
	],
	p: [[".z__box", [["opacity", "--rupa-opacity"]]]],
};

type Pointer = "mouse" | "touch" | "pen";

type Command =
	| { k: "play"; s: unknown }
	| { k: "pause" | "destroy" | "mount" | "states" | "off" | "pageshow" | "detach" | "attach" | "click" | "pan" }
	| { k: "seek"; ms: unknown }
	| { k: "speed"; v: unknown }
	| { k: "on"; type: string; does: "record" | "throw" | "play" | "pause" | "destroy" | "seek" | "none" }
	| { k: "hover"; enter: boolean; by: Pointer }
	| { k: "tap"; outside: boolean; by: "touch" | "pen" }
	| { k: "focus"; enter: boolean }
	| { k: "key"; key: string }
	| { k: "view"; enter: boolean }
	| { k: "attr"; s: string | null }
	| { k: "hide"; on: boolean }
	| { k: "tab"; hidden: boolean }
	| { k: "motion"; on: boolean }
	| { k: "wait"; frames: number }
	| { k: "sleep"; ms: number }
	| { k: "freeze"; ms: number; by: "tab" | "cache" }
	| { k: "wake"; by: "tab" | "cache" };

const numbers = fc.oneof(
	fc.double(),
	fc.integer({ min: -500, max: 3000 }),
	fc.constantFrom(Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -0, 1e-7, 1e7, "2", null),
);

const command: fc.Arbitrary<Command> = fc.oneof(
	{
		arbitrary: fc.record({ k: fc.constant("play"), s: fc.constantFrom(...NAMES, null, undefined, "nope", 7) }),
		weight: 4,
	},
	{ arbitrary: fc.record({ k: fc.constant("seek"), ms: numbers }), weight: 2 },
	{
		arbitrary: fc.record({
			k: fc.constant("speed"),
			v: fc.oneof(numbers, fc.double({ min: 0.25, max: 4, noNaN: true })),
		}),
		weight: 2,
	},
	{
		arbitrary: fc.record({
			k: fc.constant("on"),
			type: fc.constantFrom("statechange", "complete", "play", "pause", "error", "nope"),
			does: fc.constantFrom("record", "throw", "play", "pause", "destroy", "seek", "none"),
		}),
		weight: 1,
	},
	{
		arbitrary: fc
			.constantFrom(
				...(["pause", "destroy", "mount", "states", "off", "pageshow", "detach", "attach", "click", "pan"] as const),
			)
			.map((k) => ({ k }) as Command),
		weight: 5,
	},
	{
		arbitrary: fc.record({
			k: fc.constant("hover"),
			enter: fc.boolean(),
			by: fc.constantFrom<Pointer>("mouse", "mouse", "touch", "pen"),
		}),
		weight: 4,
	},
	{
		arbitrary: fc.record({ k: fc.constant("tap"), outside: fc.boolean(), by: fc.constantFrom("touch", "pen") }),
		weight: 2,
	},
	{ arbitrary: fc.record({ k: fc.constant("focus"), enter: fc.boolean() }), weight: 1 },
	{ arbitrary: fc.record({ k: fc.constant("key"), key: fc.constantFrom("Enter", " ", "a") }), weight: 1 },
	{ arbitrary: fc.record({ k: fc.constant("view"), enter: fc.boolean() }), weight: 1 },
	{ arbitrary: fc.record({ k: fc.constant("attr"), s: fc.constantFrom(...NAMES, "nope", null) }), weight: 2 },
	{ arbitrary: fc.record({ k: fc.constant("hide"), on: fc.boolean() }), weight: 1 },
	{ arbitrary: fc.record({ k: fc.constant("tab"), hidden: fc.boolean() }), weight: 1 },
	{ arbitrary: fc.record({ k: fc.constant("motion"), on: fc.boolean() }), weight: 1 },
	{ arbitrary: fc.record({ k: fc.constant("wait"), frames: fc.integer({ min: 0, max: 4 }) }), weight: 5 },
	{ arbitrary: fc.record({ k: fc.constant("sleep"), ms: fc.integer({ min: 50, max: 700 }) }), weight: 2 },
	{
		arbitrary: fc.record({
			k: fc.constant("freeze"),
			ms: fc.integer({ min: 100, max: 1500 }),
			by: fc.constantFrom("tab", "cache"),
		}),
		weight: 1,
	},
	{ arbitrary: fc.record({ k: fc.constant("wake"), by: fc.constantFrom("tab", "cache") }), weight: 1 },
) as fc.Arbitrary<Command>;

/** A listener's error the fuzz throws on purpose: reported (`reportError`), never the player's. */
class Thrown extends Error {}

/**
 * Within it, an animation's time is the player's: a time written as a start time and read back is rounded, by about
 * `FOLLOW_TIMELINE` ms of the timeline (Firefox), which the playback rate multiplies.
 */
const FOLLOW = 0.05;
const FOLLOW_TIMELINE = 0.1;

/** What a fuzz runs against: the player's `mount`, the runs, the seed, and reduced motion as the engine changes it. */
export interface FuzzOptions {
	readonly mount: (root: Element, data: PlayerData) => Player;
	readonly runs: number;
	readonly seed: number;
	/**
	 * Before the first mount of a run: what turns reduced motion on or off from then on. It resolves `true` when the
	 * player has had the change once it resolves (a stand-in media query), `false` when the engine sends it later.
	 */
	readonly motion: () => (on: boolean) => Promise<boolean>;
}

/** The seed and the runs: the options', or the environment's (`RUPA_FUZZ_SEED`, `RUPA_FUZZ_RUNS`). */
function settings(options: Pick<FuzzOptions, "runs" | "seed">): { seed: number; runs: number } {
	const seed = Number(RUPA_FUZZ.seed || options.seed);
	const runs = Number(RUPA_FUZZ.runs || options.runs);
	return { seed, runs };
}

/** One run: a fresh root, the commands, the invariants after each, then the release of everything. */
async function run(options: FuzzOptions, seed: number, commands: readonly Command[]): Promise<void> {
	const held = platform();
	const motion = options.motion();
	const reported: unknown[] = [];
	vi.spyOn(window, "reportError").mockImplementation((error) => reported.push(error));
	const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(false);
	const pageErrors: unknown[] = [];
	const onError = (event: ErrorEvent) => pageErrors.push(event.error);
	const onRejection = (event: PromiseRejectionEvent) => pageErrors.push(event.reason);
	ours.add(onError);
	ours.add(onRejection);
	window.addEventListener("error", onError);
	window.addEventListener("unhandledrejection", onRejection);
	const container = document.createElement("div");
	container.innerHTML = `<style>${CSS}</style>${MARKUP}`;
	document.body.append(container);
	const root = container.querySelector<Root & HTMLElement>("[data-rupa]")!;
	const box = root.querySelector<HTMLElement>(".z__box")!;
	const far = root.querySelector<HTMLElement>(".z__far")!;
	far.style.top = "300vh";
	const failures: string[] = [];
	const offs: (() => void)[] = [];
	let player!: Player;
	let changes = 0;
	const at = (where: string) =>
		`${where} (seed ${seed}): ${JSON.stringify([player.state, player.time, player.duration, player.speed, player.paused])}`;
	const check = (where: string) => {
		if (player.state !== null && !NAMES.includes(player.state)) failures.push(`state, ${at(where)}`);
		const { time, duration } = player;
		if (!Number.isFinite(time) || time < 0 || (duration !== null && time > duration))
			failures.push(`time, ${at(where)}`);
		if (!(player.speed >= 1e-6 && player.speed <= 1e6)) failures.push(`speed, ${at(where)}`);
		if (typeof player.paused != "boolean") failures.push(`paused, ${at(where)}`);
	};
	const animations = () => root.getAnimations({ subtree: true });
	const backwards = () => animations().filter((animation) => animation.playbackRate < 0);
	const live = () => root.rupa === player && root.isConnected;
	/**
	 * Right after a step that syncs the clock (same task, the timeline has not moved): every running or paused animation
	 * is at the player's time; during a run back, each one running back (those it paused hold where they were).
	 */
	const follows = (where: string) => {
		if (!live()) return;
		const list = animations().filter((a) => a.playState === "running" || a.playState === "paused");
		// A run back (also one whose animations have all reached their start, the pending end of a page that woke up).
		const back = backwards().length > 0;
		for (const a of list) {
			if (back && a.playbackRate > 0) continue;
			const time = a.currentTime as number;
			if (!(Math.abs(time - player.time) <= FOLLOW + FOLLOW_TIMELINE * Math.abs(a.playbackRate))) {
				failures.push(`an animation at ${time} (rate ${a.playbackRate}) off the clock, ${at(where)}`);
				return;
			}
		}
	};
	const watch = (next: Player) => {
		player = next;
		next.on("error", (event) => failures.push(`error event: ${String(event.error)}`));
		next.on("statechange", () => {
			changes++;
			if (backwards().length > 0) failures.push(`a state started while an animation ran back (${next.state})`);
		});
		// A wrong argument is the caller's `RangeError`, unless the player went inert while mounting.
		if (live()) {
			try {
				next.seek(Number.NaN);
				failures.push(`the player went inert while mounting, ${at("mount")}`);
			} catch (error) {
				if (!(error instanceof RangeError)) failures.push(`seek(NaN) after mount threw ${String(error)}`);
			}
		}
	};
	watch(options.mount(root, TABLE));
	const current = () => root.rupa === player;
	/** A call of the API: a `RangeError` exactly when the argument is wrong for a live player, nothing else. */
	const call = (wrong: boolean, f: () => void, what: string): boolean => {
		const expected = wrong && current();
		try {
			f();
			if (expected) failures.push(`${what} did not throw`);
			return !wrong;
		} catch (error) {
			if (!(expected && error instanceof RangeError)) failures.push(`${what} threw ${String(error)}`);
			return false;
		}
	};
	const send = (el: EventTarget, event: Event) => el.dispatchEvent(event);
	const pointer = (el: Element, type: string, by: Pointer) =>
		send(el, new PointerEvent(type, { bubbles: !/enter|leave/.test(type), pointerType: by }));
	const tab = (on: boolean) => {
		hidden.mockReturnValue(on);
		document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));
	};
	const shown = (by: "tab" | "cache") =>
		by === "tab" ? tab(false) : window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
	for (const [index, step] of commands.entries()) {
		const where = `step ${index} ${JSON.stringify(step)}`;
		switch (step.k) {
			case "play": {
				const { s } = step;
				const wrong = s !== undefined && s !== null && !NAMES.includes(s as string);
				const paused = player.paused;
				if (call(wrong, () => player.play(s as string), `play(${String(s)})`) && (s !== undefined || paused)) {
					follows(where);
				}
				break;
			}
			case "seek": {
				const { ms } = step;
				if (call(!Number.isFinite(ms), () => player.seek(ms as number), `seek(${String(ms)})`)) follows(where);
				break;
			}
			case "speed": {
				const { v } = step;
				const wrong = typeof v != "number" || !(v >= 1e-6 && v <= 1e6);
				const set = () => {
					player.setSpeed(v as number);
				};
				if (call(wrong, set, `setSpeed(${String(v)})`)) follows(where);
				break;
			}
			case "pause": {
				const paused = player.paused;
				if (call(false, () => player.pause(), "pause") && !paused) follows(where);
				break;
			}
			case "destroy":
				call(false, () => player.destroy(), "destroy");
				if (root.rupa === 0 && backwards().length > 0) failures.push("an animation runs back after destroy");
				break;
			case "mount":
				call(false, () => watch(options.mount(root, TABLE)), "mount");
				break;
			case "states":
				(player.states as string[]).length = 0;
				if (current() && player.states.length !== NAMES.length) failures.push("states changed by its caller");
				break;
			case "on": {
				const { does } = step;
				const target = player;
				const listener = () => {
					if (does === "throw") throw new Thrown();
					if (does === "play") target.play("other");
					else if (does === "pause") target.pause();
					else if (does === "destroy") target.destroy();
					else if (does === "seek") target.seek(50);
				};
				call(false, () => offs.push(target.on(step.type as PlayerEventType, listener)), "on");
				break;
			}
			case "off":
				call(false, () => offs.pop()?.(), "off");
				break;
			case "hover":
				pointer(box, step.enter ? "pointerenter" : "pointerleave", step.by);
				break;
			case "tap": {
				const el = step.outside ? root.querySelector(".z__out")! : box;
				for (const type of ["pointerover", "pointerenter", "pointerdown", "pointerup", "pointerout", "pointerleave"]) {
					pointer(el, type, step.by);
				}
				break;
			}
			case "pan": {
				// A scroll that starts on the element: the browser takes the gesture (`pointercancel`), no `pointerup`.
				const before = [player.state, changes];
				for (const type of [
					"pointerover",
					"pointerenter",
					"pointerdown",
					"pointercancel",
					"pointerout",
					"pointerleave",
				]) {
					pointer(box, type, "touch");
				}
				if (current() && JSON.stringify([player.state, changes]) !== JSON.stringify(before)) {
					failures.push(`a pan changed the state, ${at(where)}`);
				}
				break;
			}
			case "focus":
				send(box, new FocusEvent(step.enter ? "focusin" : "focusout", { relatedTarget: document.body }));
				break;
			case "click":
				root.querySelector<HTMLElement>(".z__btn")!.click();
				break;
			case "key":
				send(
					root.querySelector(".z__btn")!,
					new KeyboardEvent("keydown", { key: step.key, bubbles: true, cancelable: true }),
				);
				break;
			case "view":
				far.style.top = step.enter ? "0" : "300vh";
				break;
			case "attr":
				if (step.s === null) root.removeAttribute("data-rupa-state");
				else root.setAttribute("data-rupa-state", step.s);
				break;
			case "hide":
				root.style.display = step.on ? "none" : "";
				break;
			case "detach":
				root.remove();
				break;
			case "attach":
				if (!root.isConnected) container.append(root);
				break;
			case "tab":
				tab(step.hidden);
				follows(where);
				break;
			case "pageshow":
				shown("cache");
				follows(where);
				break;
			case "motion":
				if (await motion(step.on)) follows(where);
				break;
			case "wait":
				for (let n = 0; n < step.frames; n++) await frame();
				break;
			case "sleep":
				await wait(step.ms);
				break;
			case "freeze":
				// Hidden or put in the cache, its timers and frames held for a while, then shown again: what the browser held
				// back (a loop back, `complete`, the SMIL frames) comes from the clock.
				if (step.by === "tab") tab(true);
				else window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }));
				held.hold(true);
				await wait(step.ms);
				held.hold(false);
				shown(step.by);
				follows(where);
				break;
			case "wake":
				// A page frozen past its run back's end wakes before its first frame: the animations running back are at 0,
				// their `finished` not yet sent.
				for (const a of backwards()) if (a.playState === "running") a.currentTime = 0;
				shown(step.by);
				follows(where);
				break;
		}
		check(where);
		if (failures.length > 0) break;
	}
	// The end: the player destroyed (a mount again if it took itself down), nothing left of any player of the run.
	held.hold(false);
	if (!root.isConnected) container.append(root);
	player.destroy();
	if (backwards().length > 0) failures.push("an animation runs back after destroy");
	await frame();
	await frame();
	const { added, ...remaining } = held.left();
	if (Object.values(remaining).some((n) => n > 0)) {
		failures.push(`left after destroy (seed ${seed}): ${JSON.stringify(remaining)} of ${added} listeners`);
	}
	if (pageErrors.length > 0) failures.push(`page errors: ${pageErrors.map(String).join(", ")}`);
	const foreign = reported.filter((error) => !(error instanceof Thrown));
	if (foreign.length > 0) failures.push(`reported: ${foreign.map(String).join(", ")}`);
	window.removeEventListener("error", onError);
	window.removeEventListener("unhandledrejection", onRejection);
	container.remove();
	await motion(false);
	vi.restoreAllMocks();
	expect(failures).toEqual([]);
}

/** The fuzz: `runs` seeded runs of up to 30 random steps, each keeping every invariant. */
export async function fuzz(options: FuzzOptions): Promise<void> {
	const { seed, runs } = settings(options);
	await fc.assert(
		fc.asyncProperty(fc.array(command, { minLength: 5, maxLength: 30 }), (commands) => run(options, seed, commands)),
		{ seed, numRuns: runs, endOnFailure: true },
	);
}
