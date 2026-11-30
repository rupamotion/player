// `/react` in Chromium with the real loader and core: way 1 (`keep`: the server's markup as
// children, the player on it, React's text kept), injection (`replace`: the file's markup in a container React leaves
// alone, re-rendered without a clash), StrictMode (one player, its CSS installed once), unmount (all released), and
// `useRupaPlayer` on markup written in JSX with its table.
import { createElement, StrictMode, useRef, useState } from "react";
import type { ReactNode } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import type { Root as ReactRoot } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";

import { until } from "../../test/browser";
import { boxColor, rupaFile, rupaUrl } from "../../test/rupaplay";
import type { Root } from "../core/mount";
import type { Player, PlayerData } from "../index";
import { RupaPlayer, usePlayerState, useRupaPlayer } from "../react";

const roots: ReactRoot[] = [];

/** `node` rendered into a new element of the page. */
const show = (node: ReactNode): { host: HTMLElement; root: ReactRoot } => {
	const host = document.body.appendChild(document.createElement("section"));
	const root = createRoot(host);
	roots.push(root);
	flushSync(() => root.render(node));
	return { host, root };
};

afterEach(() => {
	for (const root of roots.splice(0)) root.unmount();
	document.body.replaceChildren();
});

describe("/react in Chromium", () => {
	it("keep: mounts the player on the children, React's text kept; unmount releases what the file installed", async () => {
		const file = rupaFile();
		const before = document.adoptedStyleSheets.length;
		const ready: Player[] = [];
		const { host, root } = show(
			createElement(
				RupaPlayer,
				{ src: await rupaUrl(file), className: "hero", onReady: (player) => ready.push(player) },
				createElement(
					"div",
					{ className: file.root, "data-rupa": "" },
					createElement("p", { className: `${file.root}__box` }, "React's"),
				),
			),
		);
		await until(() => ready.length > 0, "onReady");
		const el = host.querySelector(`.${file.root}`)!;
		expect(ready[0]!.root).toBe(el);
		expect(el.textContent).toBe("React's");
		expect(boxColor(host, file.root)).toBe("rgb(1, 2, 3)");
		flushSync(() => root.unmount());
		expect((el as Root).rupa).toBe(0);
		expect(document.adoptedStyleSheets.length).toBe(before);
	});

	it("replace: the file's markup in a container React leaves alone, through a re-render; StrictMode: one player", async () => {
		const file = rupaFile();
		const before = document.adoptedStyleSheets.length;
		const src = await rupaUrl(file);
		const ready: Player[] = [];
		let bump = (): void => {};
		const App = (): ReactNode => {
			const [n, set] = useState(0);
			bump = () => set((x) => x + 1);
			return createElement(RupaPlayer, {
				src,
				markup: "replace",
				title: String(n),
				onReady: (player) => ready.push(player),
			});
		};
		const { host } = show(createElement(StrictMode, null, createElement(App)));
		await until(() => ready.length > 0, "onReady");
		const container = host.firstElementChild!;
		expect(container.firstElementChild!.className).toBe(file.root);
		expect(ready).toHaveLength(1);
		// The root's sheet and the document's (`@font-face`, `@property`), once.
		expect(document.adoptedStyleSheets.length).toBe(before + 2);
		flushSync(() => bump());
		expect(container.getAttribute("title")).toBe("1");
		expect(container.firstElementChild).toBe(ready[0]!.root);
		expect((ready[0]!.root as Root).rupa).toBe(ready[0]);
	});

	it("useRupaPlayer mounts markup written in JSX with its table, and destroys it on unmount", async () => {
		const data: PlayerData = { v: 1, r: "jsx", e: null, w: 0, m: 0, s: [["on", null, 0, [], 0]], t: [], p: [] };
		const seen: (Player | null)[] = [];
		const Scene = (): ReactNode => {
			const ref = useRef<HTMLDivElement>(null);
			seen.push(useRupaPlayer(ref, data));
			return createElement("div", { ref, className: "jsx", "data-rupa": "" });
		};
		const { host, root } = show(createElement(StrictMode, null, createElement(Scene)));
		await until(() => !!seen.at(-1), "player");
		const player = seen.at(-1)!;
		expect(player.root).toBe(host.firstElementChild);
		expect(player.states).toEqual(["on"]);
		expect((player.root as Root).rupa).toBe(player);
		flushSync(() => root.unmount());
		expect((player.root as Root).rupa).toBe(0);
	});

	it("gives a ref the real player, and usePlayerState shows its state and pause as they change", async () => {
		const file = rupaFile();
		const src = await rupaUrl(file);
		const shown: { state: string | null; paused: boolean; player: Player | null }[] = [];
		let held: { current: Player | null } = { current: null };
		const App = (): ReactNode => {
			const ref = useRef<Player>(null);
			held = ref;
			const { player, state, paused } = usePlayerState(ref);
			shown.push({ player, state, paused });
			return createElement(RupaPlayer, { ref, src, markup: "replace" });
		};
		const { host, root } = show(createElement(StrictMode, null, createElement(App)));
		await until(() => !!shown.at(-1)!.player, "the player in the view");
		const player = held.current!;
		expect(shown.at(-1)!.player).toBe(player);
		expect(player.root).toBe(host.querySelector(`.${file.root}`));
		const [state] = player.states;
		flushSync(() => player.play(state!));
		await until(() => shown.at(-1)!.state === state, "the state in the view");
		flushSync(() => player.pause());
		await until(() => shown.at(-1)!.paused, "the pause in the view");
		flushSync(() => player.setSpeed(2));
		expect(player.speed).toBe(2);
		flushSync(() => root.unmount());
		expect(held.current).toBeNull();
		expect((player.root as Root).rupa).toBe(0);
	});
});
