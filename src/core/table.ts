// The table at the player's entry: a `PlayerData` given to `mount` (from a snippet a developer may have edited by hand,
// or fetched), or from a `<script type="application/json" data-rupa-data>` of the page. Its schema is checked
// by hand: selectors only `.class`, numbers finite, a known version; a part that fails is left out (with a warning in
// the dev build), never thrown on. `find` is not part of the inline copy (its table comes with its code).

import type { PlayerData, PlayerPose, PlayerState, PlayerTrigger } from "../data";
import { LoopAt, PoseAt, StateAt, TriggerAt } from "../data";

/** A table without states: what the player controls without one (the root's animations alone). */
export const EMPTY: PlayerData = { v: 1, r: "", e: null, w: 0, m: 0, s: [], t: [], p: [] };

/** A dev build's console warning; every call sits under `if (RUPA_DEV)`. */
const warn = (message: string): void => console.warn(`@rupamotion/player: ${message}`);

const isString = (value: unknown): value is string => typeof value == "string";

const isArray = (value: unknown): value is unknown[] => Array.isArray(value);

/** A finite number, or `null` when `orNull`. */
const isNumber = (value: unknown, orNull?: 1): boolean => (orNull && value === null) || Number.isFinite(value);

/** A selector the player queries: one class, `.name`. */
export const isClass = (value: unknown): boolean => isString(value) && /^\.[\w-]+$/.test(value);

/** The items of `list` that are arrays and pass `ok`; the others are left out (`what`: the dev build's word for them). */
const kept = <T>(list: unknown, ok: (item: unknown[]) => boolean, what: string | false): T[] => {
	const all = isArray(list) ? list : [];
	const items = all.filter((item) => isArray(item) && ok(item));
	if (RUPA_DEV && items.length < all.length) warn(`${all.length - items.length} ${what} of the table ignored`);
	return items as T[];
};

/** `input` as a table: the parts that pass the schema, `EMPTY` for an unknown version. */
export const clean = (input: unknown): PlayerData => {
	const table = Object(input) as Record<string, unknown>;
	if (table.v !== 1) {
		if (RUPA_DEV) warn(`unknown table version ${String(table.v)}: the table is ignored`);
		return EMPTY;
	}
	const states = kept<PlayerState>(
		table.s,
		(state) =>
			isString(state[StateAt.Name]) &&
			isNumber(state[StateAt.FirstEnd], 1) &&
			isArray(state[StateAt.Chain]) &&
			isNumber(state[StateAt.Length], 1) &&
			(state.length < StateAt.Loop + 1 ||
				(isArray(state[StateAt.Loop]) &&
					isString(state[StateAt.Loop][LoopAt.State]) &&
					isNumber(state[StateAt.Loop][LoopAt.Time]))),
		RUPA_DEV && "states",
	);
	const names: unknown[] = states.map((state) => state[StateAt.Name]);
	if (RUPA_DEV && table.e != null && !names.includes(table.e)) warn(`unknown default state ${String(table.e)} ignored`);
	// `w` and `m` are read as true or false: kept as they are.
	return {
		...(table as unknown as PlayerData),
		r: isClass(`.${String(table.r)}`) ? (table.r as string) : "",
		e: names.includes(table.e) ? (table.e as string) : null,
		s: states,
		t: kept<PlayerTrigger>(
			table.t,
			// An unknown kind: left out by the dev build here, by the wiring (which knows the three) in every build.
			(trigger) =>
				(!RUPA_DEV || ["hover", "click", "inView"].includes(trigger[TriggerAt.Kind] as string)) &&
				isClass(trigger[TriggerAt.Selector]) &&
				names.includes(trigger[TriggerAt.State]),
			RUPA_DEV && "triggers",
		),
		// A pose's variable is a custom property (`--…`): a pose writes it on an element of the page, so a table edited by
		// hand cannot set any other style there.
		p: kept<PlayerPose>(
			table.p,
			(pose) =>
				isClass(pose[PoseAt.Selector]) &&
				isArray(pose[PoseAt.Properties]) &&
				pose[PoseAt.Properties].every(
					(pair) => isArray(pair) && isString(pair[0]) && isString(pair[1]) && pair[1].startsWith("--"),
				),
			RUPA_DEV && "poses",
		),
	};
};

/**
 * The table of `root` when `mount` is given none (the npm and CDN builds, whose export writes the table as JSON): the
 * `<script type="application/json" data-rupa-data="<class>">` of its document whose class the root has. Malformed
 * JSON or none: `EMPTY`.
 */
export const find = (root: Element): PlayerData => {
	for (const script of root.ownerDocument.querySelectorAll<HTMLScriptElement>(
		'script[type="application/json"][data-rupa-data]',
	)) {
		if (root.classList.contains(script.dataset.rupaData!)) {
			try {
				return clean(JSON.parse(script.text));
			} catch {
				if (RUPA_DEV) warn("the table's JSON is malformed: it is ignored");
				return EMPTY;
			}
		}
	}
	if (RUPA_DEV) warn("mount without a table: the root's animations only, no state");
	return EMPTY;
};
