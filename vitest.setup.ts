// The setup file of the `browser` and `parity` projects (`vitest.config.ts`): before each test, the real pointer leaves
// the page. Playwright's mouse starts at (0, 0), where the tester page's first element sits, and Chromium on Linux
// hovers it: a test's root would get a real `pointerenter` no test sent. Parked outside, nothing is hovered.
import { commands } from "@vitest/browser/context";
import { beforeEach } from "vitest";

declare module "@vitest/browser/context" {
	interface BrowserCommands {
		/** Moves the real pointer outside the page (`vitest.config.ts`). */
		parkPointer(): Promise<void>;
	}
}

beforeEach(async () => {
	await commands.parkPointer();
});
