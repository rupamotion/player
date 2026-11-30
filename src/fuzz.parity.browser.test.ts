// The fuzz (its model and invariants: `test/fuzz.ts`) on the committed inline copy, the bytes every
// export pastes, as the files mode's module calls it, in Chromium, Firefox and WebKit (`test:parity`), with more runs
// than a normal `test`; reduced motion through the engine's own media query (`emulateReducedMotion`), whose `change`
// comes later.
import { commands } from "@vitest/browser/context";
import { afterEach, describe, it, vi } from "vitest";

import { fuzz } from "../test/fuzz";
import type { Player } from "./core/mount";
import type { PlayerData } from "./data";
import { PLAYER_SNIPPET } from "./snippet";

declare module "@vitest/browser/context" {
	interface BrowserCommands {
		emulateReducedMotion: (on: boolean) => Promise<void>;
	}
}

afterEach(async () => {
	vi.restoreAllMocks();
	await commands.emulateReducedMotion(false);
});

/** The copy as the files mode's module calls it: its `mount` for the table. */
const mount = (root: Element, data: PlayerData): Player =>
	(new Function(`return (${PLAYER_SNIPPET})`)() as (data: PlayerData) => { mount(root: Element): Player })(data).mount(
		root,
	);

const motion = () => async (on: boolean) => {
	await commands.emulateReducedMotion(on);
	return false;
};

describe("the fuzz on the inline copy", () => {
	it("keeps every invariant over seeded random runs of API calls, DOM events, reduced motion and time", async () => {
		await fuzz({ mount, runs: 40, seed: 20261126, motion });
	}, 360_000);
});
