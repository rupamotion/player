// The file fuzz (its model and invariants: `test/file-fuzz.ts`) in Chromium, bounded for a
// normal `test`: random bytes, files cut short or changed, random JSON, random fields, random markup and CSS through the
// sanitiser; always `{ error }` or a sanitised mount, never an exception, a rejection, a payload run or a refused request.
import { describe, it } from "vitest";

import { fileFuzz } from "../test/file-fuzz";

describe("the file fuzz", () => {
	it("gives an error or a sanitised mount for random bytes, cut files, JSON, fields, markup and CSS", async () => {
		await fileFuzz({ runs: 25, seed: 20261125 });
	}, 120_000);
});
