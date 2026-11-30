// @vitest-environment jsdom
// `<rupa-player>` in jsdom, `mountFile` replaced so each load's result
// comes when the test says: the four observed attributes (read together, once the callbacks of a task are done), a
// move (the player kept), a disconnect, a `src` change, a result that arrives after it is no longer wanted
// (destroyed), a change back during a load (the load in flight kept), `rupaready`, an element upgraded when the entry
// is imported. The real loader in a browser: `src/element.browser.test.ts`.
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import type { MountFileOptions, MountFileResult } from "../file";
import type { Player } from "../index";
import type { RupaPlayerElement } from "./define";

interface Load {
	readonly root: Element;
	readonly src: unknown;
	readonly options: MountFileOptions;
	readonly resolve: (result: MountFileResult) => void;
}

const loads = vi.hoisted(() => [] as Load[]);

vi.mock("../file", () => ({
	mountFile: (root: Element, src: unknown, options: MountFileOptions) =>
		new Promise((resolve) => loads.push({ root, src, options, resolve })),
}));

type Fake = NonNullable<MountFileResult["player"]> & { destroy: ReturnType<typeof vi.fn> };

/** A stand-in player: `destroy` and its root (`rupa`: the player holds it, `isConnected`) are read. */
const fake = (): Fake => {
	const player = { destroy: vi.fn() } as unknown as Fake;
	Object.assign(player, { root: { rupa: player, isConnected: true } });
	return player;
};

/** A stand-in player's root. */
const rootOf = (player: Fake) => player.root as unknown as { rupa?: unknown; isConnected: boolean };

/** The microtasks and promise continuations run (the element read its attributes, a result handed over is taken). */
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

/** A `<rupa-player>` with `attributes`, in the page unless `out`. */
const element = (attributes: Record<string, string> = {}, out = false): RupaPlayerElement => {
	const el = document.createElement("rupa-player");
	for (const [name, value] of Object.entries(attributes)) el.setAttribute(name, value);
	if (!out) document.body.append(el);
	return el;
};

/** A player that throws when it is destroyed. */
const broken = () =>
	({
		get destroy(): never {
			throw new Error("broken");
		},
	}) as unknown as NonNullable<MountFileResult["player"]>;

let upgraded: RupaPlayerElement;

beforeAll(async () => {
	// In the page before the entry defines it: upgraded at the import, one load.
	upgraded = element({ src: "up.rupaplay" });
	await import("../element");
	await settle();
});

afterEach(() => {
	document.body.replaceChildren();
	loads.length = 0;
});

describe("<rupa-player>", () => {
	it("is defined at the import; an element already in the page is upgraded and loads once", () => {
		expect(customElements.get("rupa-player")).toBeDefined();
		expect(upgraded).toBeInstanceOf(customElements.get("rupa-player")!);
		expect(loads.map((load) => [load.root, load.src])).toEqual([[upgraded, "up.rupaplay"]]);
	});

	it("mounts its src when connected, with its markup, integrity and cloak; player is the result's", async () => {
		const el = element({ src: "a.rupaplay", markup: "replace", integrity: "sha256-x", cloak: "" });
		await settle();
		expect(loads).toHaveLength(1);
		expect(loads[0]!.root).toBe(el);
		expect(loads[0]!.src).toBe("a.rupaplay");
		expect(loads[0]!.options).toEqual({ markup: "replace", integrity: "sha256-x", cloak: true });
		expect(el.player).toBeNull();
		const player = fake();
		loads[0]!.resolve({ player });
		await settle();
		expect(el.player).toBe(player);
		expect(player.destroy).not.toHaveBeenCalled();
	});

	it("defaults: markup auto (also for a value it does not know), no integrity, no cloak; keep is kept", async () => {
		element({ src: "a" });
		element({ src: "b", markup: "bogus" });
		element({ src: "c", markup: "keep" });
		await settle();
		// No integrity is `null` (the loader takes it as none).
		expect(loads.map((load) => load.options)).toEqual([
			{ markup: "auto", integrity: null, cloak: false },
			{ markup: "auto", integrity: null, cloak: false },
			{ markup: "keep", integrity: null, cloak: false },
		]);
	});

	it("loads nothing without a src, or with an empty one, nor before it is connected", async () => {
		element();
		element({ src: "" });
		const out = element({ src: "a" }, true);
		out.setAttribute("src", "b");
		await settle();
		expect(loads).toEqual([]);
		expect(out.player).toBeNull();
	});

	it("destroys its player when taken out of the page; put back later, loads again", async () => {
		const el = element({ src: "a" });
		await settle();
		const player = fake();
		loads[0]!.resolve({ player });
		await settle();
		el.remove();
		await settle();
		expect(player.destroy).toHaveBeenCalledTimes(1);
		expect(el.player).toBeNull();
		document.body.append(el);
		await settle();
		expect(loads).toHaveLength(2);
		const again = fake();
		loads[1]!.resolve({ player: again });
		await settle();
		expect(el.player).toBe(again);
		expect(player.destroy).toHaveBeenCalledTimes(1);
	});

	it("moved in the page after its load (a keyed reorder, a portal): its player kept, nothing loaded again", async () => {
		const first = document.body.appendChild(document.createElement("i"));
		const el = element({ src: "a" });
		await settle();
		const player = fake();
		loads[0]!.resolve({ player });
		await settle();
		document.body.insertBefore(el, first);
		document.body.appendChild(document.createElement("div")).append(el);
		await settle();
		expect(player.destroy).not.toHaveBeenCalled();
		expect(el.player).toBe(player);
		expect(loads).toHaveLength(1);
	});

	it("a src change destroys the player and loads the new one; the same value again changes nothing", async () => {
		const el = element({ src: "a" });
		await settle();
		const player = fake();
		loads[0]!.resolve({ player });
		await settle();
		el.setAttribute("src", "a");
		await settle();
		expect(loads).toHaveLength(1);
		el.setAttribute("src", "b");
		await settle();
		expect(player.destroy).toHaveBeenCalledTimes(1);
		expect(el.player).toBeNull();
		expect(loads.map((load) => load.src)).toEqual(["a", "b"]);
		const next = fake();
		loads[1]!.resolve({ player: next });
		await settle();
		expect(el.player).toBe(next);
	});

	it("reads markup, integrity and cloak with src, whatever order a framework sets them in", async () => {
		const el = element({ src: "a", integrity: "sha256-old" });
		await settle();
		const player = fake();
		loads[0]!.resolve({ player });
		await settle();
		// A framework switching files sets src first, then integrity: one load, with the new hash.
		el.setAttribute("src", "b");
		el.setAttribute("integrity", "sha256-new");
		await settle();
		expect(loads.map((load) => [load.src, load.options.integrity])).toEqual([
			["a", "sha256-old"],
			["b", "sha256-new"],
		]);
		// No src first, then src and integrity: checked.
		const bare = element();
		await settle();
		bare.setAttribute("src", "c");
		bare.setAttribute("integrity", "sha256-c");
		bare.setAttribute("markup", "keep");
		await settle();
		expect(loads.at(-1)!.options).toEqual({ markup: "keep", integrity: "sha256-c", cloak: false });
		expect(loads).toHaveLength(3);
		// Each of them alone loads again.
		loads[1]!.resolve({ player: fake() });
		loads[2]!.resolve({ player: fake() });
		await settle();
		bare.setAttribute("cloak", "");
		await settle();
		bare.setAttribute("markup", "replace");
		await settle();
		bare.setAttribute("integrity", "sha256-d");
		await settle();
		expect(loads.slice(3).map((load) => load.options)).toEqual([
			{ markup: "keep", integrity: "sha256-c", cloak: true },
			{ markup: "replace", integrity: "sha256-c", cloak: true },
			{ markup: "replace", integrity: "sha256-d", cloak: true },
		]);
	});

	it("src taken away: the player destroyed, nothing loaded", async () => {
		const el = element({ src: "a" });
		await settle();
		const player = fake();
		loads[0]!.resolve({ player });
		await settle();
		el.removeAttribute("src");
		await settle();
		expect(player.destroy).toHaveBeenCalledTimes(1);
		expect(el.player).toBeNull();
		expect(loads).toHaveLength(1);
	});

	it("a result that arrives after a disconnect is destroyed", async () => {
		const el = element({ src: "a" });
		await settle();
		el.remove();
		await settle();
		const late = fake();
		loads[0]!.resolve({ player: late });
		await settle();
		expect(late.destroy).toHaveBeenCalledTimes(1);
		expect(el.player).toBeNull();
	});

	it("a src change during a load starts the new load at once: a load that never settles blocks nothing", async () => {
		const ready: unknown[] = [];
		const el = element({ src: "a" });
		el.addEventListener("rupaready", (event) => ready.push((event as CustomEvent).detail.player));
		await settle();
		el.setAttribute("src", "b");
		await settle();
		el.setAttribute("src", "c");
		await settle();
		// `a` and `b` never come (a stalled body): `c` is loading all the same.
		expect(loads.map((load) => load.src)).toEqual(["a", "b", "c"]);
		const player = fake();
		loads[2]!.resolve({ player });
		await settle();
		expect(el.player).toBe(player);
		expect(ready).toEqual([player]);
		// The stale results, when they come: destroyed, reporting nothing; the player held is kept.
		const stale = fake();
		loads[0]!.resolve({ player: stale });
		loads[1]!.resolve({ error: Object.assign(new Error("x"), { code: "network" as const }) });
		await settle();
		expect(stale.destroy).toHaveBeenCalledTimes(1);
		expect(player.destroy).not.toHaveBeenCalled();
		expect(el.player).toBe(player);
		expect(ready).toEqual([player]);
		expect(loads).toHaveLength(3);
	});

	it("a stale result that is the player held (it found the root held) is kept", async () => {
		const el = element({ src: "a" });
		await settle();
		el.setAttribute("src", "b");
		await settle();
		const player = fake();
		loads[1]!.resolve({ player });
		await settle();
		loads[0]!.resolve({ player });
		await settle();
		expect(player.destroy).not.toHaveBeenCalled();
		expect(el.player).toBe(player);
	});

	it("a stale result that wrote its markup over the player held: the load wanted mounted again", async () => {
		const el = element({ src: "a" });
		await settle();
		el.setAttribute("src", "b");
		await settle();
		const player = fake();
		loads[1]!.resolve({ player });
		await settle();
		// `a` comes late, writes its markup: `b`'s root is taken out of the page.
		rootOf(player).isConnected = false;
		const stale = fake();
		loads[0]!.resolve({ player: stale });
		await settle();
		expect(stale.destroy).toHaveBeenCalledTimes(1);
		expect(player.destroy).toHaveBeenCalledTimes(1);
		expect(el.player).toBeNull();
		expect(loads.map((load) => load.src)).toEqual(["a", "b", "b"]);
		const again = fake();
		loads[2]!.resolve({ player: again });
		await settle();
		expect(el.player).toBe(again);
	});

	it("a result whose player a stale result destroyed first (both found the root held): loaded again", async () => {
		const el = element({ src: "a" });
		await settle();
		el.setAttribute("src", "b");
		await settle();
		// `b` found `a`'s player holding the root; `a`'s result came first and destroyed it.
		const shared = fake();
		loads[0]!.resolve({ player: shared });
		await settle();
		expect(shared.destroy).toHaveBeenCalledTimes(1);
		rootOf(shared).rupa = 0;
		loads[1]!.resolve({ player: shared });
		await settle();
		expect(el.player).toBeNull();
		expect(loads.map((load) => load.src)).toEqual(["a", "b", "b"]);
		const player = fake();
		loads[2]!.resolve({ player });
		await settle();
		expect(el.player).toBe(player);
	});

	it("moved during a load: the load in flight is kept", async () => {
		const el = element({ src: "a" });
		await settle();
		document.body.appendChild(document.createElement("div")).append(el);
		await settle();
		expect(loads).toHaveLength(1);
		const player = fake();
		loads[0]!.resolve({ player });
		await settle();
		expect(el.player).toBe(player);
		expect(player.destroy).not.toHaveBeenCalled();
	});

	it("a src changed and back in one task keeps the load in flight; a src change while disconnected loads nothing", async () => {
		const el = element({ src: "a" });
		await settle();
		el.setAttribute("src", "b");
		el.setAttribute("src", "a");
		await settle();
		const player = fake();
		loads[0]!.resolve({ player });
		await settle();
		expect(loads).toHaveLength(1);
		expect(el.player).toBe(player);
		el.remove();
		el.setAttribute("src", "c");
		await settle();
		expect(loads).toHaveLength(1);
		expect(player.destroy).toHaveBeenCalledTimes(1);
	});

	it("sends rupaready (bubbling, detail.player) once its player is mounted, player already set", async () => {
		const seen: [EventTarget | null, Player, Player | null][] = [];
		const listener = (event: Event): void => {
			const el = event.target as RupaPlayerElement;
			seen.push([event.target, (event as CustomEvent<{ player: Player }>).detail.player, el.player]);
		};
		document.addEventListener("rupaready", listener);
		const el = element({ src: "a" });
		await settle();
		expect(seen).toEqual([]);
		const player = fake();
		loads[0]!.resolve({ player });
		await settle();
		expect(seen).toEqual([[el, player, player]]);
		// A failure, or a result no longer wanted, sends none.
		el.setAttribute("src", "b");
		await settle();
		loads[1]!.resolve({ error: Object.assign(new Error("x"), { code: "network" as const }) });
		el.setAttribute("src", "c");
		await settle();
		el.remove();
		await settle();
		loads[2]!.resolve({ player: fake() });
		await settle();
		expect(seen).toHaveLength(1);
		document.removeEventListener("rupaready", listener);
	});

	it("a failed load: no player, nothing to destroy (the loader sends rupaerror on the element)", async () => {
		const el = element({ src: "a" });
		await settle();
		loads[0]!.resolve({ error: Object.assign(new Error("x"), { code: "network" as const }) });
		await settle();
		expect(el.player).toBeNull();
		el.remove();
		await settle();
		expect(el.player).toBeNull();
	});

	it("an internal error makes that element inert: its player destroyed, nothing loaded after, nothing thrown", async () => {
		const el = element({ src: "a" });
		await settle();
		el.setAttribute("src", "b");
		await settle();
		// The stale result's destroy throws inside the host's guard.
		loads[0]!.resolve({ player: broken() });
		await settle();
		expect(loads).toHaveLength(2);
		expect(el.player).toBeNull();
		// The load in flight: an inert host takes nothing more, its result is left as it comes.
		const late = fake();
		loads[1]!.resolve({ player: late });
		await settle();
		expect(late.destroy).not.toHaveBeenCalled();
		el.setAttribute("src", "c");
		el.remove();
		document.body.append(el);
		await settle();
		expect(loads).toHaveLength(2);
		// Another element is not affected.
		element({ src: "d" });
		await settle();
		expect(loads.map((load) => load.src)).toEqual(["a", "b", "d"]);
	});

	it("never reports an error to the page when its player is broken", async () => {
		// A custom element's callback that throws is not rethrown: the platform reports it on window.
		const errors: unknown[] = [];
		const report = (event: ErrorEvent): void => {
			event.preventDefault();
			errors.push(event.error);
		};
		window.addEventListener("error", report);
		const el = element({ src: "a" });
		await settle();
		loads[0]!.resolve({ player: broken() });
		await settle();
		el.remove();
		await settle();
		document.body.append(el);
		el.setAttribute("src", "b");
		await settle();
		window.removeEventListener("error", report);
		expect(errors).toEqual([]);
	});
});
