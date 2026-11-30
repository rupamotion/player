// `PlayerData`, version 1: the table of a flow, as the Rupamotion export writes it into every snippet that needs a
// script (short keys: it is pasted into each one). With `RupaFile`, the `.rupaplay` file. Types only, and no DOM: a
// tool without the DOM types (the exporter) can read them.

/**
 * Where a chain that leads back to one of its clips goes on: `[state, ms]`, that clip's state, at `ms` since the state
 * began. A loop of 15 ms or less is not looped (a timer could spin).
 */
export type PlayerLoop = readonly [state: string, ms: number];

/**
 * One state of the table: `[name, firstEnd, endless, chain, length, loop?]`.
 *
 * - `name`: what `data-rupa-state` and `player.play(name)` call it.
 * - `firstEnd`: the end of the chain's first clip, in ms since the state began; `null` when that clip has no end. A
 *   trigger's release runs the state back only while it is in that clip.
 * - `endless`: `1` when that first clip repeats forever: a release jumps back at once instead of running back.
 * - `chain`: each clip of the chain, `[state, start]` (its start in ms since the state began).
 * - `length`: the chain's length in ms; `null` without an end (an endless clip, or a loop back).
 * - `loop`: where the chain goes on when it leads back to one of its clips (`PlayerLoop`), when it does.
 */
export type PlayerState =
	| readonly [
			name: string,
			firstEnd: number | null,
			endless: 0 | 1,
			chain: readonly (readonly [state: string, start: number])[],
			length: number | null,
	  ]
	| readonly [
			name: string,
			firstEnd: number | null,
			endless: 0 | 1,
			chain: readonly (readonly [state: string, start: number])[],
			length: number | null,
			loop: PlayerLoop,
	  ];

/**
 * One trigger: `[on, selector, state, back]`.
 *
 * - `on`: `hover` (a pointer over the element, or keyboard focus in it; on a touch screen a tap turns it on and a tap
 *   outside off), `click` (a click, or Enter / Space on the focused element; the next one releases it while the state
 *   can run back, else plays it again), `inView` (a quarter of the element in the viewport; leaving it releases it).
 * - `selector`: the element, one class (`.name`) inside the root, or the root itself.
 * - `state`: the state it plays.
 * - `back`: `1` when its release runs the state back to what it interrupted; `0` when a release does nothing.
 */
export type PlayerTrigger = readonly [on: "hover" | "click" | "inView", selector: string, state: string, back: 0 | 1];

/**
 * The pose a state starts from: `[selector, properties]`. For each element of `selector` (one class inside the root),
 * each `[property, variable]` pair: the CSS property's value on screen is written to the custom property `variable`
 * (`--…`) when a state begins, and the state's keyframes start from it, so a state that interrupts another starts
 * where that one was.
 */
export type PlayerPose = readonly [
	selector: string,
	properties: readonly (readonly [property: string, variable: string])[],
];

// The index of each field of the tuples above, for the player's own code (`state[StateAt.Length]`): a `const enum`,
// so the build writes the number itself. Internal: no public type names them.

/** The index of each field of a `PlayerState`. */
export const enum StateAt {
	Name,
	FirstEnd,
	Endless,
	Chain,
	Length,
	Loop,
}

/** The index of each field of a `PlayerLoop`. */
export const enum LoopAt {
	State,
	Time,
}

/** The index of each field of a `PlayerTrigger`. */
export const enum TriggerAt {
	Kind,
	Selector,
	State,
	Back,
}

/** The index of each field of a `PlayerPose`. */
export const enum PoseAt {
	Selector,
	Properties,
}

/**
 * The table of a flow: its states, triggers and poses, as the export writes it (into the snippet, into
 * `<base>.player.json`, into a `.rupaplay` file). The keys are short because the table is pasted into every snippet.
 * `mount` checks a table it is given and leaves out a part that fails.
 *
 * @example
 * ```ts
 * // A card that runs a 300 ms "hover" state while the pointer is over it, and runs it back when it leaves.
 * const data: PlayerData = {
 * 	v: 1,
 * 	r: "card",
 * 	e: "idle",
 * 	w: 0,
 * 	m: 0,
 * 	s: [
 * 		["idle", null, 1, [["idle", 0]], null],
 * 		["hover", 300, 0, [["hover", 0]], 300],
 * 	],
 * 	t: [["hover", ".card", "hover", 1]],
 * 	p: [],
 * };
 * ```
 */
export interface PlayerData {
	/** The format's version, `1`: raised only when the format changes. */
	readonly v: 1;
	/** The root's class (the export's prefix): the root is the element with this class and `data-rupa`. */
	readonly r: string;
	/** The state of the default chain, which plays while `data-rupa-state` names none; `null` without one. */
	readonly e: string | null;
	/** `1` when the default chain waits for the root to enter the viewport before it starts. */
	readonly w: 0 | 1;
	/** `1` when the export writes the reduced motion block: under `prefers-reduced-motion` no SMIL animation begins. */
	readonly m: 0 | 1;
	/** The states (`PlayerState`). */
	readonly s: readonly PlayerState[];
	/** The triggers (`PlayerTrigger`). */
	readonly t: readonly PlayerTrigger[];
	/** The poses a state starts from (`PlayerPose`). */
	readonly p: readonly PlayerPose[];
}

/**
 * A table given to `mount` / `useRupaPlayer`: a `PlayerData`, or any object as it comes (imported from the export's
 * `<base>.player.json`, whose numbers and tuples TypeScript widens, or fetched). The player checks it when it mounts and
 * leaves out what fails; the states are named by the generic (`mount<"enter" | "hover">(root, data)`).
 */
export type PlayerDataInput = PlayerData | object;

/**
 * A `.rupaplay` file, version 1: what the export writes (gzipped JSON) and `loadFile` reads. Its `html` and `css` are
 * untrusted text: only `mountFile` writes them into the page, sanitised.
 */
export interface RupaFile {
	/** Always `"rupaplay"`. */
	readonly format: "rupaplay";
	/** The file format's version, `1`. */
	readonly version: 1;
	/** The oldest player that reads it (`x.y.z`): an older player refuses the file (`version`). */
	readonly player: string;
	/** The root's class. */
	readonly root: string;
	/** Every class of the markup's nodes (the `auto` markup choice looks for each). */
	readonly classes: readonly string[];
	/** The root's markup (the root element itself). Untrusted text: only `mountFile` writes it, sanitised. */
	readonly html: string;
	/** The design and animation CSS, scoped by the root class. Untrusted text: only `mountFile` installs it, sanitised. */
	readonly css: string;
	/** The font stylesheets of an export whose fonts stay external (Fontsource on jsDelivr only); empty when embedded. */
	readonly fonts: readonly string[];
	/** The flow's table. */
	readonly data: PlayerData;
}
