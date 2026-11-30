// The fuzz (its model and invariants: `test/fuzz.ts`) on the core in Chromium, in a normal `test` (for
// the coverage): 25 seeded runs; reduced motion through a stand-in media query whose `change` the player has at once.
// The same model on the committed inline copy in three engines: `fuzz.parity.browser.test.ts`.
import { afterEach, describe, it, vi } from "vitest";

import { fuzz } from "../../test/fuzz";
import { mount } from "./mount";

afterEach(() => {
	vi.restoreAllMocks();
});

/** A media query list for reduced motion that the run turns on and off, with its `change` event. */
function motion() {
	const list = new EventTarget() as MediaQueryList & { matches: boolean };
	list.matches = false;
	vi.spyOn(window, "matchMedia").mockReturnValue(list);
	return async (on: boolean) => {
		if (list.matches !== on) {
			list.matches = on;
			list.dispatchEvent(new Event("change"));
		}
		return true;
	};
}

describe("the fuzz", () => {
	it("keeps every invariant over seeded random runs of API calls, DOM events, reduced motion and time", async () => {
		await fuzz({ mount, runs: 25, seed: 20261125, motion });
	}, 240_000);
});
