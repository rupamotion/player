// The fence that keeps the player from ever crashing a page: every entry into the player's code (module evaluation, a
// public API call, a DOM event, an observer's callback, a timer, a promise continuation, a custom element or React
// lifecycle) is wrapped in `guard`,
// and `scripts/fence.ts` fails the tests for one that is not. An error caught there makes that player inert: what it
// holds (listeners, observers, timers) is released, the DOM and the CSS animations stay as they are (a snippet goes
// back to its CSS alone), and every guarded call of it is a no-op from then on. Nothing reaches the page.
//
// This module is the fence's kernel and the rules do not read it: besides `guard`, it is the one place that keeps and
// calls a developer's listeners (`listen`, `emit`) and hands a developer's error to the page (`raise`).

declare global {
	/**
	 * The build's dev flag: `true` in the `"development"` build and the tests, `false` in every other build
	 * and the inline copy, where esbuild drops each `if (RUPA_DEV)` with its message.
	 */
	const RUPA_DEV: boolean;
}

/**
 * What one player holds: `o`, the release of each listener, observer and timer (each is given `[error]` when an error
 * made the player inert, nothing on `destroy`); `x` once it is inert.
 */
export interface Life {
	x?: 1;
	readonly o: ((error?: [unknown]) => void)[];
}

/** A developer's listener, kept with its event type (`on()`). */
export type Listeners<E> = [type: string, listener: (event: E) => void][];

/** A rejection handler that does nothing: every promise the player continues gets one (`then(guard(...), noop)`). */
export const noop = (): void => {};

/** Makes `life` inert: runs each release once (one that throws does not stop the others). */
export const inert = (life: Life, error?: [unknown]): void => {
	life.x = 1;
	for (const release of life.o.splice(0)) {
		try {
			release(error);
		} catch {}
	}
};

/**
 * `call` as an entry of the player `life` (`0`: before a player exists, a public function): its result, or `undefined`
 * once the player is inert or when `call` throws, which makes the player inert. `check` runs first, outside the catch: the
 * one place a `RangeError` / `TypeError` of a wrong API call reaches its caller; never once the player is inert.
 */
export const guard =
	<A extends unknown[], R>(life: Life | 0, call: (...args: A) => R, check?: (...args: A) => void) =>
	(...args: A): R | undefined => {
		if (life && life.x) return;
		if (check) check(...args);
		try {
			return call(...args);
		} catch (error) {
			if (life) inert(life, [error]);
		}
	};

/**
 * Reports `error` (a developer's listener threw) as an `EventTarget` would: `reportError` (`window.onerror`, the page's
 * monitoring sees it; every browser the player supports has it). The player goes on.
 */
export const raise = (error: unknown): void => reportError(error);

/** Keeps `listener` for `type` in `list`; returns what takes it out again. */
export const listen = <E>(list: Listeners<E>, type: string, listener: (event: E) => void): (() => void) => {
	const item: Listeners<E>[number] = [type, listener];
	list.push(item);
	// `indexOf` is -1 once it is out: as an unsigned index, past the end, which `splice` leaves alone.
	return () => void list.splice(list.indexOf(item) >>> 0, 1);
};

/** Calls each listener of `type` in `list` with `event`, in order; one that throws is reported and the rest run. */
export const emit = <E>(list: Listeners<E>, type: string, event: E): void => {
	// A copy: one taken out while they are called does not move the others. None once the list was emptied (a `destroy`
	// from a listener).
	for (const [kind, listener] of list.slice()) {
		if (kind == type && list[0]) {
			try {
				listener(event);
			} catch (error) {
				raise(error);
			}
		}
	}
};
