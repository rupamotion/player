// `/react` on a server: rendered to a string in Node, without a DOM, nothing thrown; the children
// of `keep` in the HTML (way 1's markup, SEO), an injection container empty, `useRupaPlayer` null.
import { createElement, useRef } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { RupaPlayer, usePlayerState, useRupaPlayer } from "../react";

describe("/react on a server", () => {
	it("renders the container and keep's children, touching no DOM", () => {
		expect(typeof document).toBe("undefined");
		const html = renderToString(
			createElement(
				RupaPlayer,
				{ src: "/hero.rupaplay", className: "hero" },
				createElement("h1", { className: "x__title" }, "Title"),
			),
		);
		expect(html).toBe('<div class="hero"><h1 class="x__title">Title</h1></div>');
		expect(renderToString(createElement(RupaPlayer, { src: "/a", markup: "replace" }, "x"))).toBe("<div></div>");
	});

	it("useRupaPlayer gives null", () => {
		const seen: unknown[] = [];
		const Scene = () => {
			const ref = useRef<HTMLDivElement>(null);
			seen.push(useRupaPlayer(ref));
			return createElement("div", { ref });
		};
		expect(renderToString(createElement(Scene))).toBe("<div></div>");
		expect(seen).toEqual([null]);
	});

	it("usePlayerState shows no player, from a ref or a player", () => {
		const seen: unknown[] = [];
		const Scene = () => {
			const ref = useRef<null>(null);
			seen.push(usePlayerState(ref), usePlayerState(null));
			return createElement(RupaPlayer, { ref, src: "/hero.rupaplay" });
		};
		expect(renderToString(createElement(Scene))).toBe("<div></div>");
		const none = { player: null, state: null, paused: false };
		expect(seen).toEqual([none, none]);
	});
});
