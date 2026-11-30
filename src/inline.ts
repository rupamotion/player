// The entry of the inline copy (`scripts/build.ts`): the export pastes `(<it>)(<table>,1)` into a classic `<script>`,
// which mounts every root of the page with the table's class; the export's files mode calls it from its module
// without `1` and exports the `mount` and `setState` it returns.
//
// Its table is written with its code, so it is not run through `clean` (the schema check would cost about 280 bytes
// gzipped in every snippet): what a hand edit could break is checked where it is used (a selector that is not `.class`
// and a trigger of an unknown kind are left out, a state the table does not know plays nothing, a loop time that is not
// a number above 15 ms does not loop), and anything else that fails makes the player inert (its error is caught, the
// CSS alone plays). `mount` (`index.ts`) checks a table in full.

import { guard } from "./core/guard";
import { need, put, start } from "./core/mount";
import type { Root } from "./core/mount";
import { isClass } from "./core/table";
import type { PlayerData } from "./data";

/** The core for one table `data`: with `auto`, mounts every root of the page now. */
export const inline = guard(0, (data: PlayerData, auto?: 1) => {
	if (auto && isClass(`.${data.r}`))
		for (const root of document.querySelectorAll(`.${data.r}[data-rupa]`)) start(root, data);
	return {
		// A root that is not an object is the caller's `TypeError`, as for the core's `mount`.
		mount: guard(0, (root: Root) => start(root, data), need),
		// A mounted root: its player's `play`, run as the check so its `RangeError` (a state the table does not know)
		// reaches the caller; an inert one sets the attribute, so the CSS plays the state. Another root: the attribute alone,
		// as without JavaScript.
		setState: guard(
			0,
			(root: Root, state: string | null) => {
				if (!root.rupa) put(root, state);
			},
			(root: Root, state: string | null) => {
				need(root);
				if (root.rupa) root.rupa.play(state);
			},
		),
	};
});
