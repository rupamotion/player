// `<rupa-player>` in Chromium, Firefox and WebKit: defined at the import with the page's
// snippet root mounted, a file written into the element (`rupaready`) and played through `player`, kept when moved,
// released when taken out of the page, and a failed load's `rupaerror` with the element left as it was, in each engine.
import { afterEach, beforeAll, describe, expect, it } from "vitest";

import { until } from "../test/browser";
import { boxColor, rupaFile, rupaUrl } from "../test/rupaplay";
import type { Root } from "./core/mount";
import type { Player } from "./index";

let page: Root;

beforeAll(async () => {
	const table = { v: 1, r: "page", e: null, w: 0, m: 0, s: [["p", null, 0, [], 0]], t: [], p: [] };
	document.body.innerHTML = `<div class="page" data-rupa></div>
		<script type="application/json" data-rupa-data="page">${JSON.stringify(table)}</script>`;
	page = document.querySelector(".page")!;
	await import("./element");
});

afterEach(() => {
	document.body.replaceChildren();
});

describe("<rupa-player> in three engines", () => {
	it("mounts the page's snippet root at the import, and defines the element", () => {
		expect((page.rupa as Player).states).toEqual(["p"]);
		expect(customElements.get("rupa-player")).toBeDefined();
	});

	it("loads its file into itself, plays it through player, keeps it when moved, releases it when taken out", async () => {
		const file = rupaFile();
		const before = document.adoptedStyleSheets.length;
		const el = document.createElement("rupa-player");
		el.setAttribute("src", await rupaUrl(file));
		const ready: Player[] = [];
		document.addEventListener("rupaready", (event) => ready.push((event as CustomEvent).detail.player), { once: true });
		document.body.append(el);
		await until(() => ready.length > 0, "rupaready");
		const player = el.player!;
		expect(ready).toEqual([player]);
		expect(player.root.className).toBe(file.root);
		expect(boxColor(el, file.root)).toBe("rgb(1, 2, 3)");
		const seen: (string | null)[] = [];
		player.on("statechange", (event) => seen.push(event.state));
		player.play("a");
		await until(() => seen.length > 0, "statechange");
		expect(seen).toEqual(["a"]);
		expect(player.root.getAttribute("data-rupa-state")).toBe("a");
		// Moved (disconnected and connected in one task): the same player, in its state.
		document.body.prepend(document.createElement("i"), el);
		await Promise.resolve();
		expect(el.player).toBe(player);
		expect(player.root.getAttribute("data-rupa-state")).toBe("a");
		el.remove();
		await Promise.resolve();
		expect(el.player).toBeNull();
		expect((player.root as Root).rupa).toBe(0);
		expect(document.adoptedStyleSheets.length).toBe(before);
	});

	it("sends rupaerror for a file it cannot read, the element left as it was", async () => {
		const el = document.createElement("rupa-player");
		el.innerHTML = "<i>fallback</i>";
		const codes: string[] = [];
		el.addEventListener("rupaerror", (event) => codes.push((event as CustomEvent).detail.error.code));
		el.setAttribute("src", URL.createObjectURL(new Blob(["not gzip"])));
		document.body.append(el);
		await until(() => codes.length > 0, "rupaerror");
		expect(codes).toEqual(["gzip"]);
		expect(el.player).toBeNull();
		expect(el.innerHTML).toBe("<i>fallback</i>");
	});
});
