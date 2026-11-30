// `<RupaPlayer>` and `useRupaPlayer`, with `createElement` (no JSX runtime).
//
// - `<RupaPlayer src markup integrity cloak onReady onError …>` renders a `div` (the props it does not take go to it)
//   and mounts `src` into it after the render (`mountFile`, `markup` `keep` by default: the children, such as markup
//   rendered on the server, stay React's; the player only sets attributes and variables on them). `auto` and `replace`
//   write the file's markup, so the `div` then has no React children: React never reconciles what the player wrote
//   (the development build warns when children are given). A `src`, `markup`, `integrity` or `cloak` change destroys
//   the player and mounts again at once (a load in flight holds nothing back); unmount destroys it; a result that comes
//   after either is destroyed and reports nothing (`../element/host`); StrictMode's double mount keeps the load in
//   flight (one load, one player). `onReady` / `onError` are those of the
//   render React committed last (an effect keeps them, never a render React may throw away), read when the result
//   comes; one that throws is reported (`reportError`) as an `EventTarget`'s listener is. Its `ref` (`forwardRef`, so
//   React 18 passes one too) is given the `Player` once mounted, `null` before and after (the `div` is
//   `player.root`).
// - `useRupaPlayer(ref, data?)` (the markup written in JSX, `data` the table, e.g. imported from `<base>.player.json`)
//   mounts the ref's element after the render and returns its `Player` (`null` before, on the server, without an
//   element: the development build warns). The element and the table are read when it mounts (another one needs a new
//   `key`); unmount (and StrictMode's first mount) destroys the player.
// - `usePlayerState(source)` (a ref `<RupaPlayer>` fills, or a player as `useRupaPlayer` gives it): `{ player, state,
//   paused }` for a UI, read again at each `statechange`, `play` and `pause` (`useSyncExternalStore`). A ref is
//   told when `<RupaPlayer>` gives it another player (React does not render a ref's owner again).
//
// Each component is `guard(0, …)`: what it catches (React's own error, a second copy of React) is logged in the
// development build. Each effect and the cleanup it returns is `guard(life, …)` (`scripts/fence.ts`). On a server
// neither effect runs: no DOM is touched.

import {
	createElement,
	forwardRef,
	useCallback,
	useEffect,
	useImperativeHandle,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";
import type { ForwardedRef, HTMLAttributes, ReactElement, RefAttributes, RefObject } from "react";

import { guard, raise } from "../core/guard";
import type { Life } from "../core/guard";
import { host, load, stop } from "../element/host";
import type { Host } from "../element/host";
import type { FileError, FileSource, MarkupChoice, MountFileResult } from "../file";
import { mount } from "../index";
import type { Player, PlayerDataInput } from "../index";

/**
 * The props of `<RupaPlayer>`: the file's, and any prop of the `div` it renders (`className`, `style`, `id`, …).
 * A change of `src`, `markup`, `integrity` or `cloak` destroys the player and loads again.
 */
export interface RupaPlayerProps extends Omit<HTMLAttributes<HTMLDivElement>, "onError"> {
	/**
	 * The `.rupaplay` file: a URL (a `URL` is compared by its `href`, so one made at each render loads once), or what
	 * `mountFile` takes (a `Blob`, bytes, a `Response`, a file already parsed).
	 */
	readonly src: FileSource;
	/**
	 * `keep` (default): the children are the markup (written in JSX or rendered on the server) and stay React's. `auto`,
	 * `replace`: the file's markup is written into the `div` and the children are not rendered (React never touches
	 * what the player wrote; the development build warns when children are given).
	 */
	readonly markup?: MarkupChoice;
	/** The file's `sha256-<base64>` hash, checked before the file is read. */
	readonly integrity?: string;
	/** Hides the `div` until the file's CSS is installed, or the load failed. */
	readonly cloak?: boolean;
	/**
	 * Called with the player once the file is mounted (the latest `onReady` rendered is the one called). One that
	 * throws is reported to the page (`reportError`).
	 */
	readonly onReady?: (player: Player) => void;
	/**
	 * Called with the load's error (`error.code`, see `FileErrorCode`); the `div` is left as it was. One that throws is
	 * reported to the page (`reportError`).
	 */
	readonly onError?: (error: FileError) => void;
}

/**
 * `f(...args)`; what it throws goes on to the component's guard, logged first in the development build (the guard
 * would hide React's own error: a hook called with a second copy of React).
 */
const loud = <A extends unknown[], R>(call: (...args: A) => R, ...args: A): R => {
	try {
		return call(...args);
	} catch (error) {
		if (RUPA_DEV) console.error("@rupamotion/player:", error);
		throw error;
	}
};

/** What tells each `usePlayerState` of a ref that `<RupaPlayer>` gave it another player (made at the first one). */
let watchers: WeakMap<object, Set<() => void>> | 0 = 0;

/** Tells the hooks that read `ref` it holds another player. */
const tell = (ref: unknown): void => {
	// `get` of a callback ref or of none is `undefined`: only an object ref has hooks.
	if (watchers) watchers.get(ref as object)?.forEach((notify) => notify());
};

const render = (props: RupaPlayerProps, forwarded: ForwardedRef<Player>): ReactElement => {
	const { src: given, markup = "keep", integrity, cloak, onReady: _ready, onError: _error, children, ...rest } = props;
	// A `URL` by its `href`: one made at every render (`new URL(…, import.meta.url)`) is the same file, never a reload.
	const src = given instanceof URL ? given.href : given;
	const ref = useRef<HTMLDivElement>(null);
	const last = useRef(props);
	// One host, made at the first render.
	const box = useRef<Host>(undefined);
	const loads = box.current || (box.current = host());
	// The player the ref is given (`null` until the load wanted is mounted).
	const [player, setPlayer] = useState<Player | null>(null);
	useImperativeHandle(forwarded, guard(loads, () => player) as () => Player, [player]);
	// After React set the ref (and once more when it clears it: a change, an unmount), the hooks that read it look again.
	useEffect(
		guard(loads, () => {
			tell(forwarded);
			return guard(loads, () => tell(forwarded));
		}),
		[player],
	);
	// The props React committed, before the load's effect (effects run in order).
	useEffect(
		guard(loads, () => {
			last.current = props;
		}),
	);
	useEffect(
		guard(loads, () => {
			if (RUPA_DEV && markup != "keep" && children != null) {
				console.warn(
					`@rupamotion/player: <RupaPlayer markup="${markup}"> renders no children (the file's markup is written into its div): markup="keep" keeps them`,
				);
			}
			load(loads, [ref.current!, src, markup, integrity, cloak], (result: MountFileResult) => {
				const { onReady, onError } = last.current;
				try {
					if (result.player) {
						setPlayer(result.player);
						onReady?.(result.player);
					} else onError?.(result.error);
				} catch (error) {
					raise(error);
				}
			});
			return guard(loads, () => {
				stop(loads);
				setPlayer(null);
			});
		}),
		[src, markup, integrity, cloak],
	);
	return createElement("div", { ...rest, ref }, markup == "keep" ? children : undefined);
};

const component = guard(0, (props: RupaPlayerProps, ref: ForwardedRef<Player>) => loud(render, props, ref));

/**
 * A `div` the `.rupaplay` file `src` is mounted into, after the render (on a server it renders the `div` alone). Its
 * `ref` is given the `Player` once the file is mounted, `null` before and after (`player.root` is the `div`, or the
 * element of the file's root class inside it). Unmounting destroys the player.
 *
 * @param props The file's props and the `div`'s (see `RupaPlayerProps`); `ref` receives the `Player`.
 * @returns The `div`.
 * @example
 * ```tsx
 * import { useRef } from "react";
 * import type { Player } from "@rupamotion/player";
 * import { RupaPlayer } from "@rupamotion/player/react";
 *
 * export function Hero() {
 * 	const player = useRef<Player>(null);
 * 	return (
 * 		<RupaPlayer
 * 			ref={player}
 * 			src="/hero.rupaplay"
 * 			markup="auto"
 * 			cloak
 * 			onReady={(ready) => ready.play("intro")}
 * 			onError={(error) => console.warn(error.code)}
 * 		/>
 * 	);
 * }
 * ```
 */
export const RupaPlayer = /* @__PURE__ */ forwardRef(component) as unknown as (
	props: RupaPlayerProps & RefAttributes<Player>,
) => ReactElement;

const use = (ref: RefObject<Element | null>, data?: PlayerDataInput): Player | null => {
	const [player, setPlayer] = useState<Player | null>(null);
	const life = useRef<Life>({ o: [] }).current;
	useEffect(
		guard(life, () => {
			const element = ref.current;
			if (RUPA_DEV && !element) {
				console.warn(
					"@rupamotion/player: useRupaPlayer found no element in its ref when mounted (a new element needs a new key)",
				);
			}
			// `mount` gives nothing when its guard caught an error.
			const mounted = (element && mount(element, data)) || null;
			setPlayer(mounted);
			return guard(life, () => mounted?.destroy());
		}),
		[ref],
	);
	return player;
};

/**
 * Mounts the player on the element of `ref` after the render, for markup written in JSX, and destroys it on unmount.
 * The element and the table are read once, when it mounts: another element needs a new `key`.
 *
 * @param ref A ref to the export's root element (the one with `data-rupa`).
 * @param data The flow's table (`PlayerData`, e.g. imported from the export's `<base>.player.json`); none to read it
 *   from the page, as `mount` does.
 * @returns The `Player`; `null` before it is mounted, on a server, or without an element in `ref` (the development
 *   build warns).
 * @example
 * ```tsx
 * import { useRef } from "react";
 * import { useRupaPlayer } from "@rupamotion/player/react";
 * import data from "./card.player.json";
 *
 * export function Card() {
 * 	const root = useRef<HTMLDivElement>(null);
 * 	const player = useRupaPlayer<"idle" | "open">(root, data);
 * 	return (
 * 		<div ref={root} className="card" data-rupa="">
 * 			<button onClick={() => player?.play("open")}>Open</button>
 * 		</div>
 * 	);
 * }
 * ```
 */
export const useRupaPlayer = guard(0, (ref: RefObject<Element | null>, data?: PlayerDataInput) =>
	loud(use, ref, data),
) as <S extends string = string>(ref: RefObject<Element | null>, data?: PlayerDataInput) => Player<S> | null;

/** What `usePlayerState` returns: the player, the state that plays and whether it is paused. */
export interface PlayerView<S extends string = string> {
	/** `null` until a player is mounted (and after it is destroyed). */
	readonly player: Player<S> | null;
	/** `player.state`; `null` without a player. */
	readonly state: S | null;
	/** `player.paused`; `false` without a player (the CSS plays on its own). */
	readonly paused: boolean;
}

/**
 * Where `usePlayerState` reads the player: the ref given to `<RupaPlayer ref>` (followed when it is given another
 * player), or a player as it is (what `useRupaPlayer` returns); `null` or `undefined` for none.
 */
export type PlayerSource<S extends string = string> = RefObject<Player<S> | null> | Player<S> | null | undefined;

/** The events that change what a view shows. */
const SHOWN = ["statechange", "play", "pause"] as const;

const view = (source: PlayerSource): PlayerView => {
	const life = useRef<Life>({ o: [] }).current;
	// The changes heard: what React compares (the view itself is read at each render).
	const heard = useRef(0);
	// A ref (it has `current`; a player has none), else the player itself.
	const ref = source && "current" in source ? source : 0;
	const current = (): Player | null => (ref ? ref.current : (source as Player | null | undefined)) || null;
	const read = guard(life, () => heard.current);
	useSyncExternalStore(
		useCallback(
			guard(life, (change: () => void) => {
				const told = guard(life, () => {
					heard.current++;
					change();
				});
				let removers: (() => void)[] = [];
				// The player's listeners; again (and told) when `<RupaPlayer>` gives the ref another player.
				const attach = guard(life, (quiet?: 1) => {
					for (const remove of removers) remove();
					const player = current();
					removers = player ? SHOWN.map((type) => player.on(type, told)) : [];
					if (!quiet) told();
				});
				const list = ref ? (watchers ||= new WeakMap()).get(ref) || new Set<() => void>() : 0;
				if (list) (watchers as WeakMap<object, Set<() => void>>).set(ref as object, list.add(attach));
				attach(1);
				return guard(life, () => {
					if (list) list.delete(attach);
					for (const remove of removers) remove();
				});
			}) as (change: () => void) => () => void,
			[source],
		),
		read,
		read,
	);
	const player = current();
	return { player, state: player && player.state, paused: !!player && player.paused };
};

/**
 * The player's state for a UI: the component renders again at each `statechange`, `play` and `pause` of the player.
 *
 * @param source The ref given to `<RupaPlayer ref>`, or the player `useRupaPlayer` returns (see `PlayerSource`).
 * @returns `{ player, state, paused }` (see `PlayerView`).
 * @example
 * ```tsx
 * import { useRef } from "react";
 * import type { Player } from "@rupamotion/player";
 * import { RupaPlayer, usePlayerState } from "@rupamotion/player/react";
 *
 * export function Controls() {
 * 	const ref = useRef<Player>(null);
 * 	const { player, state, paused } = usePlayerState(ref);
 * 	return (
 * 		<>
 * 			<RupaPlayer ref={ref} src="/hero.rupaplay" markup="auto" />
 * 			<p>Playing: {state ?? "none"}</p>
 * 			<button disabled={!player} onClick={() => (paused ? player?.play() : player?.pause())}>
 * 				{paused ? "Play" : "Pause"}
 * 			</button>
 * 		</>
 * 	);
 * }
 * ```
 */
export const usePlayerState = guard(0, (source: PlayerSource) => loud(view, source)) as <S extends string = string>(
	source: PlayerSource<S>,
) => PlayerView<S>;
