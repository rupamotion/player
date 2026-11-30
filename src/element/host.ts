// One root's loads, for `<rupa-player>` and `<RupaPlayer>`. The last load asked for wins and starts at once, even while
// another is in flight (a load that never settles blocks nothing); a result no longer wanted is destroyed when it
// arrives and reports nothing (the loader takes no `AbortSignal`: a load cannot be stopped, only its result dropped). A
// stop then the same load while it is in flight keeps that load (React StrictMode's double mount, an element moved in
// the page): nothing is loaded twice. Two loads in flight on one root (a root held is never mounted twice) are made
// safe by the results: a load whose player another result destroyed (both found the root held) mounts again, and a
// result no longer wanted that came after the one wanted and wrote its markup over it (the wanted player's root out of
// the page) mounts the wanted load again.

import { guard, noop } from "../core/guard";
import type { Life } from "../core/guard";
import type { Root } from "../core/mount";
import { mountFile } from "../file";
import type { FileSource, MarkupChoice, MountFileResult } from "../file";
import type { Player } from "../index";

/**
 * A load: its root, `src`, markup choice, integrity (`null` or none: not checked), cloak, and the root's root node
 * (`<rupa-player>`: moved into another, a shadow root, it loads again, its CSS installed there).
 */
export type Run = readonly [
	root: Element,
	src: FileSource,
	markup: MarkupChoice,
	integrity?: string | null,
	cloak?: boolean,
	node?: Node,
];

/** The index of each field of a `Run`. */
const enum RunAt {
	Root,
	Src,
	Markup,
	Integrity,
	Cloak,
}

/** One root's loads; an internal error makes it inert, which destroys its player. */
export interface Host extends Life {
	/** The player of the load wanted, once it came; `null` before, after a failure or a stop. */
	player_?: Player | null;
	/** The load last started, while it is in flight (none: `0`). */
	flight_?: Run | 0;
	/** Whether its result is wanted. */
	wanted_?: 0 | 1;
	/** The load whose result was taken last (`player_`'s). */
	taken_?: Run;
	/** Takes the result wanted. */
	deliver_?: (result: MountFileResult) => void;
}

/** Destroys `loads`'s player, `null` first (a player that throws leaves nothing held). */
const drop = (loads: Host): void => {
	const player = loads.player_;
	loads.player_ = null;
	player?.destroy();
};

/** Whether the loads `one` and `other` ask for the same thing (none, `0`: never, as `one`'s root is not `undefined`). */
export const same = (one: Run, other?: Run | 0): boolean =>
	one.every((item, index) => item === (other as Run | undefined)?.[index]);

/** A new host. */
export const host = (): Host => {
	const loads: Host = { o: [] };
	loads.o.push(() => drop(loads));
	return loads;
};

/** Mounts `run`: its result is taken if it is still the load wanted, else destroyed (unless it is the player held). */
const go = (loads: Host, run: Run): void => {
	loads.flight_ = run;
	loads.wanted_ = 1;
	// An integrity of `null` (`<rupa-player>` without one) is none: the loader reads it with `== null`.
	mountFile(run[RunAt.Root], run[RunAt.Src], {
		markup: run[RunAt.Markup],
		integrity: run[RunAt.Integrity] as string,
		cloak: run[RunAt.Cloak],
	}).then(
		guard(loads, (result: MountFileResult) => {
			const player = result.player as (Player & { root: Root }) | undefined;
			if (loads.flight_ == run) {
				loads.flight_ = 0;
				if (loads.wanted_) {
					// Found the root held by a result no longer wanted, which destroyed that player first: mounted again.
					if (player?.root.rupa != player) return go(loads, run);
					loads.taken_ = run;
					loads.player_ = player || null;
					return loads.deliver_!(result);
				}
			}
			// Not wanted: destroyed, unless it is the player held (this load found the root held by it).
			if (player != loads.player_) {
				player?.destroy();
				// It came after the load wanted and wrote its markup over it: the load wanted mounted again.
				if (loads.player_ && !loads.player_.root.isConnected) {
					drop(loads);
					go(loads, loads.taken_!);
				}
			}
		}),
		noop,
	);
};

/**
 * Loads `run` on `loads` (its player destroyed first); `done` takes the result if it is still wanted when it comes.
 * During a load: the same one keeps it, another starts at once.
 */
export const load = (loads: Host, run: Run, done: (result: MountFileResult) => void): void => {
	// Inert: nothing more (a result could no longer be destroyed).
	if (loads.x) return;
	drop(loads);
	loads.deliver_ = guard(loads, done);
	if (same(run, loads.flight_)) loads.wanted_ = 1;
	else go(loads, run);
};

/** No load wanted: the player destroyed, the result in flight destroyed when it comes. */
export const stop = (loads: Host): void => {
	loads.wanted_ = 0;
	drop(loads);
};
