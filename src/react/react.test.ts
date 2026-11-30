// @vitest-environment jsdom
// `/react` in jsdom, `mountFile` and `mount` replaced so each result comes
// when the test says: the container and its children, the options, `onReady` / `onError`, StrictMode's double mount
// (one load, one player), an unmount or a `src` change during a load (the late result destroyed), a developer callback
// that throws (reported, the player kept), the callbacks of the render React committed, the development build's
// warnings and errors, and `useRupaPlayer`. The real player in a browser:
// `src/react/react.browser.test.ts`; on a server: `src/react/ssr.test.ts`.
import { act, cleanup, render } from "@testing-library/react";
import { createElement, createRef, startTransition, StrictMode, Suspense, useRef, useState } from "react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { MountFileOptions, MountFileResult } from "../file";
import type { Player, PlayerData } from "../index";
import { RupaPlayer, usePlayerState, useRupaPlayer } from "../react";
import type { PlayerView, RupaPlayerProps } from "../react";

interface Load {
	readonly root: Element;
	readonly src: unknown;
	readonly options: MountFileOptions;
	readonly resolve: (result: MountFileResult) => void;
}

const calls = vi.hoisted(() => ({ loads: [] as Load[], mounts: [] as [Element, unknown, { destroy(): void }][] }));

vi.mock("../file", () => ({
	mountFile: (root: Element, src: unknown, options: MountFileOptions) =>
		new Promise((resolve) => calls.loads.push({ root, src, options, resolve })),
}));

vi.mock("../index", () => ({
	mount: (root: Element, data: unknown) => {
		// The core's guard caught an error: no player.
		if (root.classList.contains("broken")) return undefined;
		const player = { root, destroy: vi.fn() };
		calls.mounts.push([root, data, player]);
		return player;
	},
}));

type Fake = Player & { destroy: ReturnType<typeof vi.fn> };

/** A stand-in player: `destroy` and its root (`rupa`: the player holds it, `isConnected`) are read. */
const fake = (): Fake => {
	const player = { destroy: vi.fn() } as unknown as Fake;
	Object.assign(player, { root: { rupa: player, isConnected: true } });
	return player;
};

/** Every result handed over taken, inside React's `act`. */
const settle = (): Promise<void> => act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));

const view = (props: RupaPlayerProps, strict = false) => {
	const node = createElement(RupaPlayer, props);
	return render(strict ? createElement(StrictMode, null, node) : node);
};

afterEach(() => {
	cleanup();
	calls.loads.length = 0;
	calls.mounts.length = 0;
	vi.restoreAllMocks();
});

describe("<RupaPlayer>", () => {
	it("renders a div with the props it does not take, its children in keep, and loads src into it", async () => {
		const onReady = vi.fn();
		const { container } = view({
			src: "/hero.rupaplay",
			className: "hero",
			id: "h",
			onReady,
			children: createElement("p", { className: "x" }, "SEO"),
		});
		const div = container.firstElementChild!;
		expect(div.outerHTML).toBe('<div class="hero" id="h"><p class="x">SEO</p></div>');
		expect(calls.loads).toHaveLength(1);
		expect(calls.loads[0]!.root).toBe(div);
		expect(calls.loads[0]!.src).toBe("/hero.rupaplay");
		expect(calls.loads[0]!.options).toEqual({ markup: "keep", integrity: undefined, cloak: undefined });
		const player = fake();
		calls.loads[0]!.resolve({ player });
		await settle();
		expect(onReady).toHaveBeenCalledExactlyOnceWith(player);
	});

	it("passes markup, integrity and cloak; injection (auto, replace) uses a container whose children React leaves alone", async () => {
		const { container, rerender } = view({
			src: "a",
			markup: "replace",
			integrity: "sha256-x",
			cloak: true,
			children: createElement("p", null, "ignored"),
		});
		const div = container.firstElementChild!;
		expect(div.childNodes).toHaveLength(0);
		expect(calls.loads[0]!.options).toEqual({ markup: "replace", integrity: "sha256-x", cloak: true });
		// The player writes the file's markup; React re-rendering the container does not touch it.
		div.append(document.createElement("section"));
		calls.loads[0]!.resolve({ player: fake() });
		await settle();
		rerender(
			createElement(RupaPlayer, { src: "a", markup: "replace", integrity: "sha256-x", cloak: true, title: "t" }),
		);
		expect(div.outerHTML).toBe('<div title="t"><section></section></div>');
		expect(calls.loads).toHaveLength(1);
		cleanup();
		view({ src: "b", markup: "auto", children: createElement("p", null, "ignored") });
		expect(document.body.querySelector("div div")!.childNodes).toHaveLength(0);
	});

	it("calls onError with the load's error, and nothing else", async () => {
		const onReady = vi.fn();
		const onError = vi.fn();
		view({ src: "a", onReady, onError });
		const error = Object.assign(new Error("x"), { code: "network" as const });
		calls.loads[0]!.resolve({ error });
		await settle();
		expect(onError).toHaveBeenCalledExactlyOnceWith(error);
		expect(onReady).not.toHaveBeenCalled();
	});

	it("is StrictMode safe: one load, its player kept and given once", async () => {
		const onReady = vi.fn();
		view({ src: "a", onReady }, true);
		expect(calls.loads).toHaveLength(1);
		const player = fake();
		calls.loads[0]!.resolve({ player });
		await settle();
		expect(onReady).toHaveBeenCalledExactlyOnceWith(player);
		expect(player.destroy).not.toHaveBeenCalled();
	});

	it("destroys its player on unmount; a result after an unmount is destroyed, onReady not called", async () => {
		const onReady = vi.fn();
		const first = view({ src: "a", onReady });
		const player = fake();
		calls.loads[0]!.resolve({ player });
		await settle();
		first.unmount();
		expect(player.destroy).toHaveBeenCalledTimes(1);
		const second = view({ src: "a", onReady });
		second.unmount();
		const late = fake();
		calls.loads[1]!.resolve({ player: late });
		await settle();
		expect(late.destroy).toHaveBeenCalledTimes(1);
		expect(onReady).toHaveBeenCalledTimes(1);
	});

	it("a src change destroys the player and loads the new src at once, during a load too", async () => {
		const onReady = vi.fn();
		const onError = vi.fn();
		const { rerender } = view({ src: "a", onReady, onError });
		const player = fake();
		calls.loads[0]!.resolve({ player });
		await settle();
		rerender(createElement(RupaPlayer, { src: "b", onReady, onError }));
		expect(player.destroy).toHaveBeenCalledTimes(1);
		rerender(createElement(RupaPlayer, { src: "c", onReady, onError }));
		// `b` in flight (it may never settle) does not hold `c` back.
		expect(calls.loads.map((load) => load.src)).toEqual(["a", "b", "c"]);
		const last = fake();
		calls.loads[2]!.resolve({ player: last });
		await settle();
		// `b` comes late: destroyed, reporting nothing.
		const stale = fake();
		calls.loads[1]!.resolve({ player: stale });
		await settle();
		expect(stale.destroy).toHaveBeenCalledTimes(1);
		expect(last.destroy).not.toHaveBeenCalled();
		expect(onReady.mock.calls).toEqual([[player], [last]]);
		expect(onError).not.toHaveBeenCalled();
		// Callbacks are read when the result comes: a new one does not load again.
		const later = vi.fn();
		rerender(createElement(RupaPlayer, { src: "c", onReady: later }));
		expect(calls.loads).toHaveLength(3);
	});

	it("reports a developer callback that throws as an EventTarget would, and keeps the player", async () => {
		const report = vi.fn();
		vi.stubGlobal("reportError", report);
		const error = new Error("developer");
		view({
			src: "a",
			onReady: () => {
				throw error;
			},
		});
		const player = fake();
		calls.loads[0]!.resolve({ player });
		await settle();
		expect(report).toHaveBeenCalledExactlyOnceWith(error);
		expect(player.destroy).not.toHaveBeenCalled();
		vi.unstubAllGlobals();
	});

	it("calls the callbacks of the render React committed, not of one it threw away", async () => {
		const never = new Promise<never>(() => {});
		const Hang = (props: { on: boolean }): ReactNode => {
			if (props.on) throw never;
			return null;
		};
		let hang = (_: boolean): void => {};
		const committed = vi.fn();
		const discarded = vi.fn();
		const App = (): ReactNode => {
			const [on, set] = useState(false);
			hang = set;
			return createElement(
				Suspense,
				{ fallback: null },
				createElement(RupaPlayer, { src: "a", onReady: on ? discarded : committed }),
				createElement(Hang, { on }),
			);
		};
		render(createElement(App));
		// A transition that suspends: React renders <RupaPlayer> with the new props, then keeps the old tree.
		await act(async () => startTransition(() => hang(true)));
		const player = fake();
		calls.loads[0]!.resolve({ player });
		await settle();
		expect(committed).toHaveBeenCalledExactlyOnceWith(player);
		expect(discarded).not.toHaveBeenCalled();
	});

	it("warns in the development build: children given to auto or replace", () => {
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		view({ src: "a", markup: "auto", children: createElement("p", null, "SEO") });
		view({ src: "b", children: createElement("p", null, "SEO") });
		view({ src: "c", markup: "replace" });
		expect(warn.mock.calls).toEqual([
			[
				`@rupamotion/player: <RupaPlayer markup="auto"> renders no children (the file's markup is written into its div): markup="keep" keeps them`,
			],
		]);
	});

	it("gives its Player to a ref: null before the load, the player once mounted, null after a src change and unmount", async () => {
		const ref = createRef<Player>();
		const { rerender, unmount } = render(createElement(RupaPlayer, { src: "a", ref }));
		expect(ref.current).toBeNull();
		const player = fake();
		calls.loads[0]!.resolve({ player });
		await settle();
		expect(ref.current).toBe(player);
		// The div is the player's root: no ref of its own is handed out.
		expect(player.root).toBeDefined();
		rerender(createElement(RupaPlayer, { src: "b", ref }));
		expect(player.destroy).toHaveBeenCalledTimes(1);
		expect(ref.current).toBeNull();
		const next = fake();
		calls.loads[1]!.resolve({ player: next });
		await settle();
		expect(ref.current).toBe(next);
		unmount();
		expect(ref.current).toBeNull();
		// A callback ref is called the same way.
		const seen: (Player | null)[] = [];
		const callback = (value: Player | null): void => void seen.push(value);
		const again = render(createElement(RupaPlayer, { src: "c", ref: callback }));
		const third = fake();
		calls.loads[2]!.resolve({ player: third });
		await settle();
		again.unmount();
		expect(seen.filter((value) => value !== null)).toEqual([third]);
		expect(seen.at(-1)).toBeNull();
	});

	it("logs, in the development build, an error its guard caught (React's own: two copies of React)", () => {
		const error = vi.spyOn(console, "error").mockImplementation(() => {});
		// A hook called outside a render throws, as it does with a second copy of React.
		const component = RupaPlayer as unknown as { render(props: RupaPlayerProps, ref: null): unknown };
		expect(component.render({ src: "a" }, null)).toBeUndefined();
		expect(useRupaPlayer({ current: null })).toBeUndefined();
		expect(usePlayerState(null)).toBeUndefined();
		const ours = error.mock.calls.filter(([message]) => message === "@rupamotion/player:");
		expect(ours.map(([, caught]) => caught instanceof Error)).toEqual([true, true, true]);
	});
});

describe("useRupaPlayer", () => {
	const Scene = (props: {
		data?: PlayerData;
		seen: (player: Player | null) => void;
		none?: boolean;
		className?: string;
	}): ReactNode => {
		const ref = useRef<HTMLDivElement>(null);
		props.seen(useRupaPlayer(ref, props.data));
		return props.none ? null : createElement("div", { ref, className: props.className ?? "s" });
	};
	const data = { v: 1, r: "s", e: null, w: 0, m: 0, s: [], t: [], p: [] } satisfies PlayerData;

	it("mounts the ref's element with the data and returns its player; null first and on the server's render", () => {
		const seen = vi.fn();
		render(createElement(Scene, { data, seen }));
		expect(calls.mounts).toHaveLength(1);
		const [root, given, player] = calls.mounts[0]!;
		expect(root).toBe(document.querySelector(".s"));
		expect(given).toBe(data);
		expect(seen.mock.calls).toEqual([[null], [player]]);
	});

	it("is StrictMode safe: the first player destroyed, the second returned; unmount destroys it", () => {
		const seen = vi.fn();
		const { unmount } = render(createElement(StrictMode, null, createElement(Scene, { data, seen })));
		expect(calls.mounts).toHaveLength(2);
		const [first, second] = calls.mounts.map((mount) => mount[2]);
		expect(first!.destroy).toHaveBeenCalledTimes(1);
		expect(second!.destroy).not.toHaveBeenCalled();
		expect(seen.mock.calls.at(-1)).toEqual([second]);
		unmount();
		expect(second!.destroy).toHaveBeenCalledTimes(1);
	});

	it("reads the data once, when mounted; no element: null, nothing mounted", () => {
		const seen = vi.fn();
		const { rerender } = render(createElement(Scene, { data, seen }));
		rerender(createElement(Scene, { data: { ...data }, seen }));
		expect(calls.mounts).toHaveLength(1);
		cleanup();
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		const none = vi.fn();
		render(createElement(Scene, { seen: none, none: true }));
		expect(calls.mounts).toHaveLength(1);
		expect(none.mock.calls.length).toBeGreaterThan(0);
		expect(none.mock.calls.every(([player]) => player === null)).toBe(true);
		// The development build says why.
		expect(warn.mock.calls).toEqual([
			["@rupamotion/player: useRupaPlayer found no element in its ref when mounted (a new element needs a new key)"],
		]);
	});

	it("a mount that gives no player (its guard caught an error): null, never undefined", () => {
		const seen = vi.fn();
		render(createElement(Scene, { seen, className: "broken" }));
		expect(seen.mock.calls.at(-1)).toEqual([null]);
	});
});

describe("<RupaPlayer>'s src", () => {
	it("a URL made at every render (new URL(…, import.meta.url)) is the same file: loaded once, its player kept", async () => {
		const onReady = vi.fn();
		const href = "https://example.com/hero.rupaplay";
		const { rerender } = view({ src: new URL(href), onReady });
		const player = fake();
		calls.loads[0]!.resolve({ player });
		await settle();
		// The parent renders again (any state of its own): the URL is a new object for the same file.
		rerender(createElement(RupaPlayer, { src: new URL(href), onReady }));
		expect(calls.loads).toHaveLength(1);
		expect(player.destroy).not.toHaveBeenCalled();
	});
});

type Live = Fake & {
	/** Sends `type` with the state and pause it now has. */
	send(type: "statechange" | "play" | "pause", state: string | null, paused: boolean): void;
	/** The listeners held. */
	held(): number;
};

/** A stand-in player with a state, a pause and listeners (`on` returns what removes one). */
const live = (state: string | null = "enter"): Live => {
	const player = fake() as Live;
	const listeners = new Map<string, Set<(event: object) => void>>();
	let paused = false;
	Object.defineProperties(player, {
		state: { get: () => state },
		paused: { get: () => paused },
	});
	Object.assign(player, {
		on: (type: string, listener: (event: object) => void) => {
			const set = listeners.get(type) ?? listeners.set(type, new Set()).get(type)!;
			set.add(listener);
			return () => set.delete(listener);
		},
		send: (type: string, next: string | null, pause: boolean) => {
			state = next;
			paused = pause;
			for (const listener of listeners.get(type) ?? []) listener({ type, player, state });
		},
		held: () => [...listeners.values()].reduce((sum, set) => sum + set.size, 0),
	});
	return player;
};

const NO_PLAYER: PlayerView = { player: null, state: null, paused: false };

describe("usePlayerState", () => {
	it("follows <RupaPlayer ref>'s player: none before the load, its state and pause at each statechange, play and pause", async () => {
		const views: PlayerView[] = [];
		const App = (props: { src: string; second?: boolean }): ReactNode => {
			const ref = useRef<Player>(null);
			views.push(usePlayerState(ref));
			// Two hooks on one ref both follow it.
			const other = usePlayerState(ref);
			if (props.second) views.push(other);
			return createElement(RupaPlayer, { src: props.src, ref });
		};
		const { rerender, unmount } = render(createElement(App, { src: "a" }));
		expect(views.at(-1)).toEqual(NO_PLAYER);
		const player = live("enter");
		calls.loads[0]!.resolve({ player });
		await settle();
		expect(views.at(-1)).toEqual({ player, state: "enter", paused: false });
		expect(player.held()).toBe(6);
		act(() => player.send("pause", "enter", true));
		expect(views.at(-1)).toEqual({ player, state: "enter", paused: true });
		act(() => player.send("statechange", "hover", false));
		expect(views.at(-1)).toEqual({ player, state: "hover", paused: false });
		act(() => player.send("pause", "hover", true));
		act(() => player.send("play", "hover", false));
		expect(views.at(-1)).toEqual({ player, state: "hover", paused: false });
		// The second hook on the same ref shows the same.
		rerender(createElement(App, { src: "a", second: true }));
		expect(views.at(-2)).toEqual(views.at(-1));
		expect(player.held()).toBe(6);
		// A src change: the player destroyed, none again, its listeners let go.
		rerender(createElement(App, { src: "b" }));
		expect(views.at(-1)).toEqual(NO_PLAYER);
		expect(player.held()).toBe(0);
		const next = live("idle");
		calls.loads[1]!.resolve({ player: next });
		await settle();
		expect(views.at(-1)).toEqual({ player: next, state: "idle", paused: false });
		unmount();
		expect(next.held()).toBe(0);
	});

	it("reads a player given as it is (useRupaPlayer's), or none; a change of player follows the new one", () => {
		const views: PlayerView[] = [];
		const Show = (props: { player?: Player | null }): ReactNode => {
			views.push(usePlayerState(props.player));
			return null;
		};
		const { rerender, unmount } = render(createElement(Show));
		expect(views.at(-1)).toEqual(NO_PLAYER);
		const first = live("enter");
		rerender(createElement(Show, { player: first }));
		expect(views.at(-1)).toEqual({ player: first, state: "enter", paused: false });
		act(() => first.send("pause", "enter", true));
		expect(views.at(-1)).toEqual({ player: first, state: "enter", paused: true });
		const second = live(null);
		rerender(createElement(Show, { player: second }));
		expect(first.held()).toBe(0);
		expect(views.at(-1)).toEqual({ player: second, state: null, paused: false });
		rerender(createElement(Show, { player: null }));
		expect(second.held()).toBe(0);
		expect(views.at(-1)).toEqual(NO_PLAYER);
		unmount();
	});

	it("an internal error makes the hook inert: it listens no more, each render still reads the player", () => {
		const views: PlayerView[] = [];
		const broken = live("enter");
		Object.assign(broken, {
			on: () => {
				throw new Error("internal");
			},
		});
		const Show = (props: { player: Player }): ReactNode => {
			views.push(usePlayerState(props.player));
			return null;
		};
		const { rerender } = render(createElement(Show, { player: broken }));
		const next = live("idle");
		rerender(createElement(Show, { player: next }));
		expect(next.held()).toBe(0);
		act(() => next.send("pause", "idle", true));
		expect(views.at(-1)).toEqual({ player: next, state: "idle", paused: false });
		rerender(createElement(Show, { player: next }));
		expect(views.at(-1)).toEqual({ player: next, state: "idle", paused: true });
	});

	it("follows a ref <RupaPlayer> is taken away from: none once it unmounts", async () => {
		const views: PlayerView[] = [];
		const App = (props: { shown: boolean }): ReactNode => {
			const ref = useRef<Player>(null);
			views.push(usePlayerState(ref));
			return props.shown ? createElement(RupaPlayer, { src: "a", ref }) : null;
		};
		const { rerender } = render(createElement(App, { shown: true }));
		const player = live("enter");
		calls.loads[0]!.resolve({ player });
		await settle();
		expect(views.at(-1)!.player).toBe(player);
		rerender(createElement(App, { shown: false }));
		await settle();
		expect(views.at(-1)).toEqual(NO_PLAYER);
	});
});
