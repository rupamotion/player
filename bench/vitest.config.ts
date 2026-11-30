/// <reference types="@vitest/browser/providers/playwright" />
import { fileURLToPath } from "node:url";

import { defineConfig } from "vitest/config";

/**
 * `pnpm bench`: `bench/*.bench.ts` in headless Chromium, on its own (no coverage, no other test, one file at a time).
 * It measures and prints; it holds no limit, so only a crash or a failed install fails it.
 */
export default defineConfig({
	root: fileURLToPath(new URL("..", import.meta.url)),
	test: {
		include: ["bench/*.bench.ts"],
		testTimeout: 600_000,
		fileParallelism: false,
		browser: { enabled: true, provider: "playwright", headless: true, instances: [{ browser: "chromium" }] },
	},
});
