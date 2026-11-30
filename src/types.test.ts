// The public types as a developer's project sees them, checked by the TypeScript compiler (Node): a table imported from
// the export's `<base>.player.json` (TypeScript widens its numbers and tuples) is taken by `mount` and `useRupaPlayer`
// as it is, the npm core checks it when it mounts; the states are named by the generic; `speed` is read-only and
// `setSpeed` sets it; `<RupaPlayer ref>` gives the `Player`; `usePlayerState` reads a ref or a player.
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import ts from "typescript";
import { describe, expect, it } from "vitest";

const SRC = dirname(fileURLToPath(import.meta.url));

/** A table as the export writes it into `<base>.player.json`. */
const JSON_TABLE = JSON.stringify({
	v: 1,
	r: "hero",
	e: "enter",
	w: 0,
	m: 1,
	s: [
		["enter", 800, 0, [["enter", 0]], 800],
		["hover", 300, 0, [["hover", 0]], null, ["hover", 300]],
	],
	t: [["hover", ".hero__box", "hover", 1]],
	p: [[".hero__box", [["opacity", "--rupa-opacity"]]]],
});

const USAGE = `
import { createElement, useRef } from "react";
import data from "./hero.player.json";
import { mount } from "./index";
import type { Player, PlayerData } from "./index";
import { RupaPlayer, usePlayerState, useRupaPlayer } from "./react";
import type { PlayerView } from "./react";

type HeroState = "enter" | "hover";
declare const root: Element;

const player: Player<HeroState> = mount<HeroState>(root, data);
player.play("hover");
// @ts-expect-error: no such state
player.play("hovr");
player.setSpeed(2);
const rate: number = player.speed;
// @ts-expect-error: read-only, setSpeed sets it
player.speed = 2;
mount(root);
const typed: PlayerData = { v: 1, r: "hero", e: null, w: 0, m: 0, s: [], t: [], p: [] };
mount(root, typed);
mount(root, { v: 1, r: "hero" });
// @ts-expect-error: a table is an object
mount(root, "hero");

export function Snippet() {
	const ref = useRef<HTMLDivElement>(null);
	const found = useRupaPlayer<HeroState>(ref, data);
	found?.setSpeed(0.5);
	const view: PlayerView<HeroState> = usePlayerState(found);
	const state: HeroState | null = view.state;
	const paused: boolean = view.paused;
	view.player?.play("enter");
	return createElement("div", { ref }, String([state, paused, rate]));
}

export function File() {
	const ref = useRef<Player<HeroState>>(null);
	const { player, state, paused } = usePlayerState(ref);
	const now: HeroState | null = state;
	player?.pause();
	ref.current?.root.getBoundingClientRect();
	return createElement(RupaPlayer, { ref, src: "/hero.rupaplay", className: "hero", title: String([now, paused]) });
}

export function Untyped() {
	const ref = useRef<Player>(null);
	const { state } = usePlayerState(ref);
	const any: string | null = state;
	// @ts-expect-error: the ref is a Player's, not an element's
	const wrong = createElement(RupaPlayer, { ref: useRef<HTMLDivElement>(null), src: "/hero.rupaplay" });
	return [any, wrong];
}
`;

/** The compiler's messages for `usage.ts` beside the table, under `src/` (so `react` resolves from the package). */
function typeErrors(usage: string): string[] {
	const sources: Record<string, string> = {
		[join(SRC, "usage.virtual.ts")]: usage,
		[join(SRC, "hero.player.json")]: JSON_TABLE,
	};
	const known = (name: string) => sources[name.replaceAll("/", "\\")] ?? sources[name];
	const options: ts.CompilerOptions = {
		target: ts.ScriptTarget.ES2022,
		module: ts.ModuleKind.ESNext,
		moduleResolution: ts.ModuleResolutionKind.Bundler,
		resolveJsonModule: true,
		strict: true,
		noEmit: true,
		skipLibCheck: true,
		lib: ["lib.es2022.d.ts", "lib.dom.d.ts", "lib.dom.iterable.d.ts"],
		types: [],
	};
	const host = ts.createCompilerHost(options);
	const read = host.readFile.bind(host);
	host.readFile = (name) => known(name) ?? read(name);
	const exists = host.fileExists.bind(host);
	host.fileExists = (name) => known(name) !== undefined || exists(name);
	const getSourceFile = host.getSourceFile.bind(host);
	host.getSourceFile = (name, version) => {
		const text = known(name);
		return text === undefined ? getSourceFile(name, version) : ts.createSourceFile(name, text, version, true);
	};
	const program = ts.createProgram([join(SRC, "usage.virtual.ts")], options, host);
	return ts
		.getPreEmitDiagnostics(program)
		.filter((diagnostic) => diagnostic.file === undefined || diagnostic.file.fileName.endsWith("usage.virtual.ts"))
		.map((diagnostic) => {
			const line = diagnostic.file?.getLineAndCharacterOfPosition(diagnostic.start ?? 0).line;
			return `${line ?? "-"}: ${ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n")}`;
		});
}

describe("the public types in a developer's project", () => {
	it("take a table imported from <base>.player.json, name the states by the generic, and type the React API", () => {
		expect(typeErrors(USAGE)).toEqual([]);
		// The expectations hold: a wrong line that is right fails as an unused directive.
		const fixed = USAGE.replace('player.play("hovr");', 'player.play("hover");');
		expect(typeErrors(fixed)).toEqual([expect.stringContaining("Unused '@ts-expect-error' directive.")]);
	}, 30_000);
});
