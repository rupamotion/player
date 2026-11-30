// The file fuzz (its model and invariants: `test/file-fuzz.ts`) in Chromium, Firefox and
// WebKit (`test:parity`), with more runs than a normal `test` and another seed.
import { describe, it } from "vitest";

import { fileFuzz } from "../test/file-fuzz";

describe("the file fuzz in three engines", () => {
	it("gives an error or a sanitised mount for random bytes, cut files, JSON, fields, markup and CSS", async () => {
		await fileFuzz({ runs: 60, seed: 20261126 });
	}, 360_000);
});
