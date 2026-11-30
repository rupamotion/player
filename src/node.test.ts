// The player in Node or SSR: importing an entry touches no DOM, and a call without one throws nothing.
import { describe, expect, it } from "vitest";

describe("without a DOM", () => {
	it("imports the entry and the inline entry, and a call throws nothing", async () => {
		expect(typeof document).toBe("undefined");
		const { mount } = await import("./index");
		const { inline } = await import("./inline");
		const data = { v: 1, r: "f", e: null, w: 0, m: 0, s: [], t: [], p: [] } as const;
		// Not an element: its player cannot read it and is inert at once, nothing thrown; its methods do nothing.
		const player = mount({} as Element, data);
		expect(() => [player.state, player.time, player.paused]).not.toThrow();
		expect(player.pause()).toBeUndefined();
		// Without a table to read, nothing; no root at all is the caller's error (a TypeError at its line).
		expect(mount({} as Element)).toBeUndefined();
		expect(() => mount(null as unknown as Element)).toThrow(TypeError);
		expect(inline(data, 1)).toBeUndefined();
	});

	it("imports /file, which loads a file and mounts nothing", async () => {
		const { loadFile, mountFile } = await import("./file");
		const allow = await import("./file/allow");
		expect(typeof loadFile).toBe("function");
		expect(typeof allow.allowElement).toBe("function");
		const file = await loadFile({ format: "x" } as never);
		expect(file.error?.code).toBe("format");
		expect((await mountFile({} as Element, file as never)).error?.code).toBe("unsupported");
	});

	it("imports /element, whose effect finds no customElements and no document and throws nothing", async () => {
		expect(typeof customElements).toBe("undefined");
		expect(Object.keys(await import("./element"))).toEqual([]);
		// Run again (a second copy of the player on the page): still nothing.
		const { start } = await import("./element/define");
		expect(start()).toBeUndefined();
	});

	it("imports /react without a DOM", async () => {
		const { RupaPlayer, usePlayerState, useRupaPlayer } = await import("./react");
		// A component React renders: `forwardRef` keeps the function as `render`.
		expect(typeof (RupaPlayer as unknown as { render: unknown }).render).toBe("function");
		expect(typeof usePlayerState).toBe("function");
		expect(typeof useRupaPlayer).toBe("function");
	});
});
