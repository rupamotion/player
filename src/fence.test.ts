// The static half of the guard rule: every entry into the player's code goes through `guard`. `scripts/fence.ts` reads
// the sources with the TypeScript checker (not a grep): each rule is shown to catch a bad source first, then the real
// sources must have no finding.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

import { afterAll, describe, expect, it, vi } from "vitest";

import { ENTRIES, INLINE_ENTRY } from "../scripts/build";
import { fenceFindings, PLAYER_SOURCES, playerEffects, playerEntries } from "../scripts/fence";

// Each test builds a TypeScript program (about 1.6 s alone): under `pnpm check`, every package at once, that took over
// vitest's 5 s. The rule's work is not timed here, so a longer timeout hides nothing.
vi.setConfig({ testTimeout: 30_000 });

const GUARD = readFileSync(join(PLAYER_SOURCES, "core/guard.ts"), "utf8");
const dirs: string[] = [];

afterAll(() => {
	for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

/**
 * The findings for a source tree of the real guard and `files` (path under `src/` → text); `entries` as public, `effects`
 * as the files with an effect.
 */
function findings(
	files: Record<string, string>,
	entries: readonly string[] = ["index.ts"],
	effects: readonly string[] = [],
	react = false,
): string[] {
	// `react`: the tree sits under the package's `node_modules` (git-ignored), so `import "react"` resolves to React's
	// own declarations, outside the tree as the platform's are.
	const parent = react ? join(PLAYER_SOURCES, "..", "node_modules", ".fence") : tmpdir();
	mkdirSync(parent, { recursive: true });
	const dir = mkdtempSync(join(parent, "rupa-fence-"));
	dirs.push(dir);
	for (const [path, text] of Object.entries({ "core/guard.ts": GUARD, ...files })) {
		mkdirSync(dirname(join(dir, path)), { recursive: true });
		writeFileSync(join(dir, path), text);
	}
	return fenceFindings(dir, entries, effects);
}

const IMPORT =
	'import { guard, noop } from "./core/guard";\nimport type { Life } from "./core/guard"; const l: Life = { o: [] };\n';

describe("the guard rule catches", () => {
	it("a listener, timer, frame or microtask not wrapped in guard", () => {
		const result = findings({
			"index.ts": `${IMPORT}export const run = guard(0, (el: Element) => {
	el.addEventListener("click", () => {});
	setTimeout(() => {}, 1);
	setInterval(() => {}, 1);
	requestAnimationFrame(() => {});
	queueMicrotask(() => {});
	el.addEventListener("click", guard(l, () => {}));
	setTimeout(guard(l, () => {}), 1);
});
`,
		});
		expect(result).toEqual([
			"index.ts:4 a function given to addEventListener is not guard(life, ...)",
			"index.ts:5 a function given to setTimeout is not guard(life, ...)",
			"index.ts:6 a function given to setInterval is not guard(life, ...)",
			"index.ts:7 a function given to requestAnimationFrame is not guard(life, ...)",
			"index.ts:8 a function given to queueMicrotask is not guard(life, ...)",
		]);
	});

	it("an observer's callback, and a listener passed by a name that is not a guarded binding", () => {
		const result = findings({
			"index.ts": `${IMPORT}const plain = () => {};
const kept = guard(l, () => {});
export const run = guard(0, (el: Element) => {
	new MutationObserver(() => {});
	new IntersectionObserver(plain);
	new ResizeObserver(kept);
	el.addEventListener("click", plain);
	el.addEventListener("click", kept);
	el.addEventListener("click", guard(l, plain) as EventListener);
});
`,
		});
		expect(result).toEqual([
			"index.ts:6 a function given to MutationObserver is not guard(life, ...)",
			"index.ts:7 a function given to IntersectionObserver is not guard(life, ...)",
			"index.ts:9 a function given to addEventListener is not guard(life, ...)",
		]);
	});

	it("a promise continuation not guarded, without a rejection handler, or by catch / finally / await", () => {
		const result = findings({
			"index.ts": `${IMPORT}export const run = guard(0, (p: Promise<void>) => {
	p.then(() => {}, noop);
	p.then(guard(l, () => {}));
	p.then(guard(l, () => {}), () => {});
	p.catch(noop);
	p.finally(noop);
	p.then(guard(l, () => {}), noop);
});
export const later = guard(0, async (p: Promise<void>) => {
	await p;
});
`,
		});
		expect(result).toEqual([
			"index.ts:4 a function given to then is not guard(life, ...)",
			"index.ts:5 then without its rejection handler (noop or guard(...))",
			"index.ts:6 a function given to then is not guard(life, ...)",
			"index.ts:7 catch on a promise: use then(guard(...), noop)",
			"index.ts:8 finally on a promise: use then(guard(...), noop)",
			"index.ts:11 an async function: its continuations are not guarded",
			"index.ts:12 await: its continuation is not guarded",
		]);
	});

	it("a public function not wrapped in guard, re-exported or declared", () => {
		const result = findings({
			"core/run.ts": `import { guard } from "./guard";
export const safe = guard(0, () => 1);
export const bare = () => 1;
`,
			"index.ts": `export { safe, bare } from "./core/run";
export function declared(): number {
	return 1;
}
export type { Life } from "./core/guard";
`,
		});
		expect(result).toEqual([
			"index.ts:1 the public bare is not a const set to guard(...)",
			"index.ts:2 the public declared is not a const set to guard(...)",
		]);
	});

	it("a function handed out through an object, a property, an array or a return, unless guarded", () => {
		const result = findings({
			"index.ts": `${IMPORT}const inner = () => 1;
const kept = guard(l, inner);
export const run = guard(0, (root: { rupa?: unknown }) => {
	root.rupa = inner;
	root.rupa = kept;
	const api = { play: inner, stop: kept, ok: 1 };
	const list = [inner];
	return [api, list];
});
export const make = guard(0, () => () => 1);
`,
		});
		expect(result).toEqual([
			"index.ts:6 a function handed out (assigned to a property) is not guard(...)",
			"index.ts:8 a function handed out (an object's property) is not guard(...)",
			"index.ts:9 a function handed out (an array's item) is not guard(...)",
			"index.ts:12 a function handed out (returned) is not guard(...)",
		]);
	});

	it("work at module evaluation, and a method or class (no guard can wrap one)", () => {
		const result = findings({
			"index.ts": `${IMPORT}const at = document.title;
const n = 1 + 2;
export const ok = guard(0, () => ({ get x() { return 1; } }));
class Thing {
	run(): void {}
}
export const make = guard(0, () => new Thing());
`,
		});
		expect(result).toEqual([
			"index.ts:3 runs at module evaluation: only declarations, literals and guard(...)",
			"index.ts:4 runs at module evaluation: only declarations, literals and guard(...)",
			"index.ts:5 a method or accessor: no guard can wrap it",
			"index.ts:6 a class: its methods cannot be wrapped in guard",
		]);
	});
});

describe("the guard rule, past what a type or a helper hides", () => {
	it("a callback whose parameter takes a function: by the platform's parameter type, a cast or a wider type", () => {
		const result = findings({
			"index.ts": `${IMPORT}const on = (el: Element, t: string, f: EventListenerOrEventListenerObject) => el.addEventListener(t, f);
const later = (f: TimerHandler) => setTimeout(f, 1);
export const run = guard(0, (el: Element, f: Function) => {
	on(el, "click", () => {});
	later(() => {});
	el.addEventListener("click", (() => {}) as any);
	setTimeout(f as TimerHandler, 1);
	setTimeout(f as unknown as () => void, 1);
	el.addEventListener("click", guard(0, () => {}));
	el.addEventListener("click", guard(l, () => {}));
	setTimeout("1", 1);
	console.warn(f.name, Number.isFinite(f as unknown));
});
`,
		});
		expect(result).toEqual([
			"index.ts:3 a function given to addEventListener is not guard(life, ...)",
			"index.ts:4 a function given to setTimeout is not guard(life, ...)",
			"index.ts:8 a function given to addEventListener is not guard(life, ...)",
			"index.ts:9 a function given to setTimeout is not guard(life, ...)",
			"index.ts:10 a function given to setTimeout is not guard(life, ...)",
			"index.ts:11 a function given to addEventListener is not guard(life, ...)",
		]);
	});

	it("a function passed through a generic, read from an options object, or kept by a collection's mutator", () => {
		const result = findings({
			"index.ts": `${IMPORT}const id = <T,>(x: T): T => x;
const pick = (opts: { cb: () => void }) => opts.cb;
export const run = guard(0, (opts: { cb: () => void }) => {
	setTimeout(id(() => {}), 1);
	setTimeout(opts.cb, 1);
	const q: (() => void)[] = [];
	q.push(() => {});
	q.unshift(guard(l, () => {}));
	new Set<() => void>().add(() => {});
	new Map<string, () => void>().set("a", () => {});
	q.splice(0, 0, () => {});
	l.o.push(() => {});
	setTimeout(q[0]!, 1);
	return pick(opts);
});
`,
		});
		expect(result).toEqual([
			"index.ts:3 a function handed out (returned) is not guard(...)",
			"index.ts:4 a function handed out (returned) is not guard(...)",
			"index.ts:6 a function given to setTimeout is not guard(life, ...)",
			"index.ts:7 a function given to setTimeout is not guard(life, ...)",
			"index.ts:9 a function handed out (kept by push) is not guard(...)",
			"index.ts:11 a function handed out (kept by add) is not guard(...)",
			"index.ts:12 a function handed out (kept by set) is not guard(...)",
			"index.ts:13 a function handed out (kept by splice) is not guard(...)",
			"index.ts:15 a function given to setTimeout is not guard(life, ...)",
		]);
	});

	it("module evaluation behind a computed key or inside guard's own arguments", () => {
		const result = findings({
			"index.ts": `${IMPORT}const make = () => guard(0, () => 1);
const o = { [String(1)]: 1 };
export const x = guard(0, make());
export const y = guard(0, make, () => {});
`,
		});
		expect(result).toEqual([
			"index.ts:4 runs at module evaluation: only declarations, literals and guard(...)",
			"index.ts:5 runs at module evaluation: only declarations, literals and guard(...)",
		]);
	});

	it("an accessor other than a getter or setter that calls one guarded const with plain arguments", () => {
		const result = findings({
			"index.ts": `${IMPORT}const read = guard(0, (i: number) => i);
const plain = (i: number) => i;
const make = () => guard(0, (v: number) => v);
export const run = guard(0, () => {
	const write = make();
	return {
		get a() {
			return read(1);
		},
		get b() {
			return plain(1);
		},
		get c() {
			return read(Math.random());
		},
		get d() {
			read(1);
			return read(2);
		},
		set e(v: number) {
			write(v);
		},
		set f(v: number) {
			plain(v);
		},
	};
});
`,
		});
		expect(result).toEqual([
			"index.ts:12 a method or accessor: no guard can wrap it",
			"index.ts:15 a method or accessor: no guard can wrap it",
			"index.ts:18 a method or accessor: no guard can wrap it",
			"index.ts:25 a method or accessor: no guard can wrap it",
		]);
	});

	it("a plain enum (an object made at module evaluation); a const enum is erased, its members plain arguments", () => {
		const result = findings({
			"index.ts": `${IMPORT}const enum Field {
	Time,
	State,
}
enum Loose {
	A,
}
const read = guard(0, (i: number) => i);
const other = { Time: 0 };
export const run = guard(0, () => ({
	get a() {
		return read(Field.State);
	},
	get b() {
		return read(other.Time);
	},
	get c() {
		return read(Loose.A);
	},
}));
`,
		});
		expect(result).toEqual([
			"index.ts:7 runs at module evaluation: only declarations, literals and guard(...)",
			"index.ts:16 a method or accessor: no guard can wrap it",
			"index.ts:19 a method or accessor: no guard can wrap it",
		]);
	});
});

describe("the guard rule, past an untyped callee, a dropped promise and a life of 0", () => {
	it("a callback given to an any-typed callee, a platform promise dropped, a then whose handler returns a promise", () => {
		const result = findings({
			"index.ts": `${IMPORT}export const run = guard(0, (el: Element) => {
	(el as any).addEventListener("click", () => {});
	const RO = (window as any).ResizeObserver;
	if (RO) new RO(() => {}).observe(el);
	fetch("x");
	void fetch("y");
	fetch("z").then(guard(l, (r: Response) => r.text()), noop);
	(el as any).on("x", (() => {}) as any);
	fetch("w").then(guard(l, (r: Response) => r.status), noop);
	Promise.all([fetch("v")]).then(guard(l, () => {}), noop);
	fetch("u").then(guard(l, (r: Response) => r.text()), noop).then(guard(l, () => {}), noop);
	(el as any).addEventListener("click", guard(l, () => {}));
	(el as any).focus(1);
	const get = () => fetch("t");
	get();
});
`,
		});
		expect(result).toEqual([
			"index.ts:4 a function given to addEventListener is not guard(life, ...)",
			"index.ts:6 a function given to RO is not guard(life, ...)",
			"index.ts:7 a promise dropped: continue it with then(guard(...), noop)",
			"index.ts:8 a promise dropped: continue it with then(guard(...), noop)",
			"index.ts:9 then whose handler returns a promise: its rejection is not handled",
			"index.ts:10 a function given to on is not guard(life, ...)",
			"index.ts:17 a promise dropped: continue it with then(guard(...), noop)",
		]);
	});

	it("a guard whose life is 0 by another spelling (a const, a cast): its platform callback could never go inert", () => {
		const result = findings({
			"index.ts": `${IMPORT}const z = 0;
const kept = guard(z, () => {});
export const run = guard(0, (el: Element, life: Life | 0) => {
	el.addEventListener("click", guard(z, () => {}));
	el.addEventListener("click", guard(+0 as 0, () => {}));
	el.addEventListener("click", kept);
	el.addEventListener("click", guard(life, () => {}));
	el.addEventListener("click", guard(l, () => {}));
});
`,
		});
		expect(result).toEqual([
			"index.ts:6 a function given to addEventListener is not guard(life, ...)",
			"index.ts:7 a function given to addEventListener is not guard(life, ...)",
			"index.ts:8 a function given to addEventListener is not guard(life, ...)",
			"index.ts:9 a function given to addEventListener is not guard(life, ...)",
		]);
	});
});

describe("the guard rule, past a promise a callback returns, a Function and a constructor typed by hand", () => {
	it("a guarded callback that returns a promise to the platform, a Function-typed callee, a signature in a type alias", () => {
		const result = findings({
			"index.ts": `${IMPORT}type RO = new (cb: () => void) => { observe(e: Element): void };
interface Hand {
	(cb: () => void): void;
}
export const run = guard(0, (el: Element) => {
	el.addEventListener("click", guard(l, () => fetch("a")));
	setTimeout(guard(l, () => fetch("b")), 1);
	const f = guard(l, () => fetch("c"));
	el.addEventListener("click", f);
	const F: Function = (window as any).X;
	F(() => {});
	const R = (window as unknown as { ResizeObserver?: RO }).ResizeObserver;
	if (R) new R(() => {}).observe(el);
	const H = (window as unknown as { H: Hand }).H;
	H(() => {});
	const C = (window as unknown as { C: new (cb: () => void) => object }).C;
	new C(() => {});
	el.addEventListener("click", guard(l, () => 1));
	F(guard(l, () => {}));
	if (R) new R(guard(l, () => {})).observe(el);
	const own = (cb: () => void) => cb();
	own(() => {});
});
`,
		});
		expect(result).toEqual([
			"index.ts:8 a callback given to addEventListener returns a promise the platform drops",
			"index.ts:9 a callback given to setTimeout returns a promise the platform drops",
			"index.ts:11 a callback given to addEventListener returns a promise the platform drops",
			"index.ts:13 a function given to F is not guard(life, ...)",
			"index.ts:15 a function given to R is not guard(life, ...)",
			"index.ts:17 a function given to H is not guard(life, ...)",
			"index.ts:19 a function given to C is not guard(life, ...)",
		]);
	});
});

describe("the guard rule, for a custom element and a module's effect", () => {
	it("a custom element: only the platform's HTMLElement, each member one call of a guarded const", () => {
		const result = findings({
			"index.ts": `${IMPORT}const on = guard(0, (el: HTMLElement, a?: string | null) => void [el, a]);
const plain = (el: HTMLElement) => void el;
export const run = guard(0, () => {
	customElements.define("a-b", class extends HTMLElement {
		static observedAttributes = ["src"];
		connectedCallback() { on(this); }
		attributeChangedCallback(_: string, a: string | null) { on(this, a); }
		get player() { return on(this, "x"); }
	});
	customElements.define("a-c", class extends HTMLElement {
		static observedAttributes = [document.title];
		connectedCallback() { plain(this); }
		disconnectedCallback() { on(this); on(this); }
		adoptedCallback() { on(this, String(1)); }
		x = 1;
		constructor() { super(); }
		static get y() { return on(document.body); }
	});
	class Base {}
	customElements.define("a-d", class extends (Base as unknown as typeof HTMLElement) {});
});
`,
		});
		expect(result).toEqual([
			"index.ts:13 a custom element's member is not one call of a guarded const (this, names, literals)",
			"index.ts:14 a custom element's member is not one call of a guarded const (this, names, literals)",
			"index.ts:15 a custom element's member is not one call of a guarded const (this, names, literals)",
			"index.ts:16 a custom element's member is not one call of a guarded const (this, names, literals)",
			"index.ts:17 a custom element's member is not one call of a guarded const (this, names, literals)",
			"index.ts:18 a custom element's member is not one call of a guarded const (this, names, literals)",
			"index.ts:19 a custom element's member is not one call of a guarded const (this, names, literals)",
			"index.ts:21 a class: its methods cannot be wrapped in guard",
			"index.ts:22 a class: its methods cannot be wrapped in guard",
		]);
	});

	it("a module's effect: a call at the top level only of a const set to guard(...), with plain arguments", () => {
		const result = findings(
			{
				"index.ts": `${IMPORT}const plain = () => {};
const start = guard(0, (n?: number) => void n);
start();
start(1);
plain();
start(Number("1"));
(() => {})();
`,
			},
			["index.ts"],
			["index.ts"],
		);
		expect(result).toEqual([
			"index.ts:7 runs at module evaluation: only declarations, literals and guard(...)",
			"index.ts:8 runs at module evaluation: only declarations, literals and guard(...)",
			"index.ts:9 runs at module evaluation: only declarations, literals and guard(...)",
		]);
	});

	it("React's forwardRef at the top level only of a const set to guard(...): a component that takes a ref", () => {
		const result = findings(
			{
				"react.ts": `import { forwardRef } from "react";
${IMPORT}const view = guard(0, (props: { a: string }, ref: unknown) => null);
export const Good = forwardRef(view);
const plain = (props: { a: string }, ref: unknown) => null;
export const Bad = forwardRef(plain);
export const Inline = forwardRef((props: { a: string }, ref: unknown) => null);
`,
			},
			["react.ts"],
			[],
			true,
		);
		expect(result).toEqual([
			"react.ts:7 the public Bad is not a const set to guard(...)",
			"react.ts:7 runs at module evaluation: only declarations, literals and guard(...)",
			"react.ts:7 a function given to forwardRef is not guard(life, ...)",
			"react.ts:8 the public Inline is not a const set to guard(...)",
			"react.ts:8 runs at module evaluation: only declarations, literals and guard(...)",
			"react.ts:8 a function given to forwardRef is not guard(life, ...)",
		]);
	});

	it("React's useCallback gives back the guard it keeps; useImperativeHandle's ref is the developer's, its handle not", () => {
		const result = findings(
			{
				"react.ts": `import { useCallback, useImperativeHandle, useSyncExternalStore } from "react";
${IMPORT}export const useView = guard(0, (ref: ((value: number) => void) | null) => {
	useImperativeHandle(ref, guard(l, () => 1), []);
	useImperativeHandle(ref, () => 1, []);
	const kept = useCallback(guard(l, (change: () => void) => guard(l, () => void change)), []);
	const plain = useCallback((change: () => void) => void change, []);
	useSyncExternalStore(kept, guard(l, () => 1));
	useSyncExternalStore(useCallback(guard(l, (change: () => void) => guard(l, () => void change)), []), guard(l, () => 1));
	useSyncExternalStore(useCallback((change: () => void) => void change, []), guard(l, () => 1));
	useSyncExternalStore(plain, guard(l, () => 1));
	return null;
});
`,
			},
			["react.ts"],
			[],
			true,
		);
		expect(result).toEqual([
			"react.ts:6 a function given to useImperativeHandle is not guard(life, ...)",
			"react.ts:8 a function given to useCallback is not guard(life, ...)",
			"react.ts:11 a function given to useSyncExternalStore is not guard(life, ...)",
			"react.ts:11 a function given to useCallback is not guard(life, ...)",
			"react.ts:12 a function given to useSyncExternalStore is not guard(life, ...)",
		]);
	});
});

describe("the guard rule, past a custom element's parameters, its check, its names and its subtree", () => {
	it("a parameter that runs code, a guarded const with a check, a static that is not literals, a computed name", () => {
		const result = findings({
			"index.ts": `${IMPORT}const on = guard(0, (el: HTMLElement, a?: string | number | null) => void [el, a]);
const checked = guard(0, (el: HTMLElement) => void el, (el: HTMLElement) => { if (!el.id) throw TypeError(); });
export const run = guard(0, () => {
	customElements.define("a-b", class extends HTMLElement {
		static get observedAttributes() { return ["src", "markup", 1, null]; }
		attributeChangedCallback(name: string, was: string | null) { on(this, was); }
		connectedCallback(mode = document.querySelector("main")!.dataset.mode) { on(this, mode); }
		adoptedCallback(_: string, { length }: string) { on(this, length); }
		disconnectedCallback() { checked(this); }
		static get y() { return [() => 1]; }
		static z = [() => 1];
		[(addEventListener("resize", () => {}), "x")]() { on(this); }
		get player() { return on(this, setTimeout(() => {}, 1)); }
		static w = ["a", -1, true];
		get state() { return on(this, "s"); }
	});
});
`,
		});
		expect(result).toEqual([
			"index.ts:9 a custom element's member is not one call of a guarded const (this, names, literals)",
			"index.ts:10 a custom element's member is not one call of a guarded const (this, names, literals)",
			"index.ts:11 a custom element's member is not one call of a guarded const (this, names, literals)",
			"index.ts:12 a custom element's member is not one call of a guarded const (this, names, literals)",
			"index.ts:12 a function handed out (an array's item) is not guard(...)",
			"index.ts:13 a custom element's member is not one call of a guarded const (this, names, literals)",
			"index.ts:13 a function handed out (an array's item) is not guard(...)",
			"index.ts:14 a custom element's member is not one call of a guarded const (this, names, literals)",
			"index.ts:14 a function given to addEventListener is not guard(life, ...)",
			"index.ts:15 a custom element's member is not one call of a guarded const (this, names, literals)",
			"index.ts:15 a function given to setTimeout is not guard(life, ...)",
		]);
	});

	it("an object literal's setter whose parameter runs code", () => {
		const result = findings({
			"index.ts": `${IMPORT}const read = guard(0, (i: number) => i);
export const run = guard(0, () => ({
	set a(v: number) { read(v); },
	set b(v = Number(document.title)) { read(v); },
	set c({ length }: string) { read(length); },
}));
`,
		});
		expect(result).toEqual([
			"index.ts:6 a method or accessor: no guard can wrap it",
			"index.ts:7 a method or accessor: no guard can wrap it",
		]);
	});

	it("a module's effect only in a file package.json's sideEffects names, never through a guarded const with a check", () => {
		const result = findings(
			{
				"index.ts": `${IMPORT}const start = guard(0, () => {});
start();
`,
				"element.ts": `${IMPORT}const start = guard(0, () => {}, () => { throw TypeError(); });
start();
const ok = guard(0, () => {});
ok();
`,
			},
			["index.ts", "element.ts"],
			["element.ts"],
		);
		expect(result).toEqual([
			"element.ts:4 runs at module evaluation: only declarations, literals and guard(...)",
			"index.ts:4 runs at module evaluation: only declarations, literals and guard(...)",
		]);
	});
});

describe("the public entries", () => {
	it("come from package.json's exports, each dist file through its build entry, and the inline copy's entry", () => {
		// What package.json names (a mirror without the monorepo's internal entries names fewer), never a fixed list.
		const { exports } = JSON.parse(readFileSync(join(PLAYER_SOURCES, "../package.json"), "utf8")) as {
			exports: Record<string, string | Record<string, string>>;
		};
		const named = Object.values(exports)
			.flatMap((value) => (typeof value === "string" ? [value] : Object.values(value)))
			.map((target) =>
				target.startsWith("./dist/") ? ENTRIES.find(({ out }) => `./${out}` === target)!.entry : target.slice(2),
			);
		const expected = [...new Set([...named, INLINE_ENTRY])]
			.filter((path) => path.endsWith(".ts"))
			.map((path) => path.slice("src/".length));
		expect(playerEntries()).toEqual(expected);
		expect(playerEntries()).toEqual(
			expect.arrayContaining(["index.ts", "file.ts", "element.ts", "react.ts", "inline.ts"]),
		);
		const dir = mkdtempSync(join(tmpdir(), "rupa-entries-"));
		dirs.push(dir);
		const manifest = (exports: unknown) => {
			const path = join(dir, "package.json");
			writeFileSync(path, JSON.stringify({ exports }));
			return pathToFileURL(path);
		};
		expect(
			playerEntries(manifest({ ".": { types: "./src/index.ts" }, "./file": { default: "./dist/index.dev.js" } })),
		).toEqual(["index.ts", "inline.ts"]);
		expect(playerEntries(manifest({ "./element": "./src/element.ts" }))).toEqual(["element.ts", "inline.ts"]);
		expect(() => playerEntries(manifest({ "./vue": "./dist/vue.js" }))).toThrow(
			"package.json exports ./dist/vue.js, which no build entry makes",
		);
	});

	it("the files with an effect come from package.json's sideEffects, each dist file through its build entry", () => {
		expect(playerEffects()).toEqual(["element.ts"]);
		const dir = mkdtempSync(join(tmpdir(), "rupa-effects-"));
		dirs.push(dir);
		const manifest = (sideEffects: unknown) => {
			const path = join(dir, "package.json");
			writeFileSync(path, JSON.stringify({ sideEffects }));
			return pathToFileURL(path);
		};
		expect(playerEffects(manifest(false))).toEqual([]);
		expect(playerEffects(manifest(undefined))).toEqual([]);
		expect(playerEffects(manifest(["./src/a.ts", "./dist/element.dev.js", "*.css"]))).toEqual(["a.ts", "element.ts"]);
		expect(() => playerEffects(manifest(["./dist/vue.js"]))).toThrow(
			"package.json names ./dist/vue.js, which no build entry makes",
		);
	});
});

describe("the player's sources", () => {
	it("route every entry through guard", () => {
		expect(fenceFindings(PLAYER_SOURCES, playerEntries(), playerEffects())).toEqual([]);
	});
});
