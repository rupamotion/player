// The static rule that keeps the player from ever crashing a page: JavaScript runs the player's code only through
// seven kinds of entry (module evaluation, a public API call, a DOM event, an observer's callback, a timer, a promise
// continuation, a custom element or React lifecycle), and each goes through `guard` (`src/core/guard.ts`). The sources are read with the TypeScript
// checker, so a rule names what a call resolves to, not what its text looks like:
//
// - a function given to the platform (any call or `new` whose signature is declared outside the player's sources, the
//   collections' own methods aside: they call back at once, inside the caller's guard) is `guard(life, ...)` with a
//   player's `life` (not `0`, by its type: a platform callback must be able to make its player inert), a const set to
//   one, or `noop`. What counts is the parameter's declared type (a function, `Function`, `TimerHandler`, a listener)
//   as well as the argument's own type, so a cast (`as any`) or a wider type does not hide one. A call on an `any` or a
//   `Function` (a feature detected through a cast), or on a signature the sources only describe (a type alias, an
//   interface or a cast: a platform constructor typed by hand), is the platform's, any opaque argument of it a function.
//   A callback given to the platform does not return a promise (the platform drops it);
// - a collection's mutator (`push`, `unshift`, `splice`, `fill`, `add`, `set`) keeps what it is given: a function is
//   `guard(...)`, unless the list is a `Life`'s releases (`life.o`, run by `inert` itself);
// - a promise's `then` has its rejection handler; `catch`, `finally`, `async` and `await` are not used; a platform
//   promise is never dropped (it is continued by such a `then`, maybe through `Promise.all`), and a `then` whose
//   handler may give a promise is continued itself;
// - every public function (a value export of an entry: `package.json` `exports`, the inline copy's entry) is a const set
//   to `guard(...)`;
// - a function handed out (to a property, an object, an array, or returned) is `guard(...)` or a const set to one (or to
//   the result of the player's own function, whose returns are checked where they are); a value of type `any`,
//   `unknown` or a type parameter counts as a function there (a generic pass-through would launder one), and a
//   property read does not pass;
// - a module's top level only declares: literals, functions, `const enum`s, and `guard(...)` of those (no DOM at module
//   evaluation, no computed key), or React's `forwardRef` of a const set to `guard(...)` (a component that takes a ref: that const is
//   the component, as public as a const set to `guard(...)`; `useCallback` of a `guard(...)` gives that one back too;
//   `useImperativeHandle`'s ref is the developer's, its handle a function given to the platform); a file `package.json` `sideEffects` names (through its build entry) may have one effect: a call of a
//   const set to `guard(...)` without a check (its two arguments), with such arguments (`/element`'s `start()`);
// - no class or method; an accessor only as the `Player`'s getters and setter use one: in an object literal, each
//   parameter a bare name, its body one call of a guarded const with plain arguments: names, literals, `const enum`
//   members (`get time() { return read(Field.Time) }`).
//   A custom element (a class that extends the platform's `HTMLElement`, `/element`) is the one class: each member
//   named plainly (no computed name), a static field or getter of literals (`observedAttributes`), or a method or
//   getter whose parameters are bare names and whose body is one call of a guarded const without a check, with
//   `this`, names or literals (`connectedCallback() { connect(this); }`): nothing runs before the guard. Its members'
//   code is checked by the other rules too.
//
// `src/core/guard.ts` itself is the fence and is not read by the rules (it alone keeps and calls a developer's
// listeners, `listen` / `emit`, and reports their errors, `raise`). `src/fence.test.ts` shows each rule catching a bad
// source, then runs them on the real sources.

import { readdirSync, readFileSync } from "node:fs";
import { isAbsolute, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

import ts from "typescript";

import { ENTRIES, INLINE_ENTRY } from "./build";

/** The player's sources. */
export const PLAYER_SOURCES = fileURLToPath(new URL("../src", import.meta.url));

/** The fence's own module, under the sources. */
const GUARD_MODULE = "core/guard.ts";

/** The platform types whose methods call a given function back at once (or only keep it): not an entry. */
const COLLECTIONS = new Set([
	"Array",
	"ReadonlyArray",
	"ArrayConstructor",
	"Set",
	"ReadonlySet",
	"Map",
	"ReadonlyMap",
	"NodeList",
	"NodeListOf",
	"String",
]);

/** The collections' methods that keep what they are given. */
const MUTATORS = new Set(["push", "unshift", "splice", "fill", "add", "set"]);

/** The manifest's field `key`, as JSON text. */
const manifestField = (manifest: URL, key: string): string =>
	JSON.stringify((JSON.parse(readFileSync(manifest, "utf8")) as Record<string, unknown>)[key] ?? null);

/**
 * The sources under `src/` (paths relative to it) of the `./` paths in `field` (JSON text), plus `extra`: a `./src/*.ts`
 * as it is, a `dist/` file through the build entry it is built from (`scripts/build.ts`; one no build entry makes is an
 * error, `what` says where it was named), anything else left out.
 */
function sourcesOf(field: string, what: string, extra: readonly string[] = []): string[] {
	const targets = field.match(/\.\/[^"]+/g) ?? [];
	const sources = targets.map((target) => {
		if (!target.startsWith("./dist/")) return target.slice(2);
		const built = ENTRIES.find(({ out }) => `./${out}` === target);
		if (built === undefined) throw new Error(`package.json ${what} ${target}, which no build entry makes`);
		return built.entry;
	});
	return [...new Set([...sources, ...extra])]
		.filter((path) => path.startsWith("src/") && path.endsWith(".ts"))
		.map((path) => path.slice("src/".length));
}

/**
 * The public entries under `src/` (paths relative to it): every `./src/*.ts` that `package.json`'s `exports` names, each
 * `dist/` file through the build entry it is built from (`scripts/build.ts`), and the inline copy's entry. A `dist/`
 * file no build entry makes is an error, not a file left out.
 */
export function playerEntries(manifest = new URL("../package.json", import.meta.url)): string[] {
	return sourcesOf(manifestField(manifest, "exports"), "exports", [INLINE_ENTRY]);
}

/**
 * The files under `src/` that may have an effect at module evaluation: what `package.json`'s `sideEffects` names (a
 * `dist/` file through its build entry). A bundler drops another module's effect: there it is a finding.
 */
export function playerEffects(manifest = new URL("../package.json", import.meta.url)): string[] {
	return sourcesOf(manifestField(manifest, "sideEffects"), "names");
}

function sourceFiles(dir: string): string[] {
	return readdirSync(dir, { withFileTypes: true, recursive: true })
		.filter((entry) => entry.isFile() && /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name))
		.map((entry) => join(entry.parentPath, entry.name));
}

/** `node` without the parentheses, type assertions and non-null assertions around it. */
function bare(node: ts.Expression): ts.Expression {
	let current = node;
	while (
		ts.isParenthesizedExpression(current) ||
		ts.isAsExpression(current) ||
		ts.isSatisfiesExpression(current) ||
		ts.isNonNullExpression(current) ||
		ts.isTypeAssertionExpression(current)
	) {
		current = current.expression;
	}
	return current;
}

/** Whether `type` (or a member of its union) can be called: call signatures, or `Function` itself. */
function isFunctionType(type: ts.Type): boolean {
	if (type.isUnion()) return type.types.some(isFunctionType);
	return type.getCallSignatures().length > 0 || /^(Callable|Newable)?Function$/.test(type.getSymbol()?.name ?? "");
}

/** `any`, `unknown` or a type parameter: a type that may hold a function. */
const isOpaque = (type: ts.Type): boolean =>
	(type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.TypeParameter)) !== 0;

/**
 * The findings of the rules for the sources under `dir` (`entries`: the public entry files, `effects`: the files that
 * may have an effect, both relative to `dir`), as `path:line message`, in the order of the files and their text.
 */
export function fenceFindings(dir: string, entries: readonly string[], effects: readonly string[] = []): string[] {
	const files = sourceFiles(dir);
	const program = ts.createProgram(files, {
		strict: true,
		noEmit: true,
		target: ts.ScriptTarget.ES2022,
		module: ts.ModuleKind.ESNext,
		moduleResolution: ts.ModuleResolutionKind.Bundler,
		jsx: ts.JsxEmit.ReactJSX,
		lib: ["lib.es2023.d.ts", "lib.dom.d.ts", "lib.dom.iterable.d.ts"],
		types: [],
	});
	const checker = program.getTypeChecker();
	const inside = (file: ts.SourceFile): boolean => {
		const path = relative(dir, file.fileName);
		return !path.startsWith("..") && !isAbsolute(path);
	};
	const isGuardFile = (file: ts.SourceFile): boolean =>
		relative(dir, file.fileName).replaceAll("\\", "/") === GUARD_MODULE;
	const findings: string[] = [];
	const report = (node: ts.Node, message: string): void => {
		const file = node.getSourceFile();
		const line = file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1;
		findings.push(`${relative(dir, file.fileName).replaceAll("\\", "/")}:${line} ${message}`);
	};

	/** The declaration `identifier` names, through imports and re-exports. */
	const declarationOf = (identifier: ts.Node, shorthand = false): ts.Declaration | undefined => {
		let symbol =
			shorthand && ts.isShorthandPropertyAssignment(identifier.parent)
				? checker.getShorthandAssignmentValueSymbol(identifier.parent)
				: checker.getSymbolAtLocation(identifier);
		if (symbol && symbol.flags & ts.SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol);
		return symbol?.valueDeclaration ?? symbol?.declarations?.[0];
	};
	/** Whether `identifier` names the export `name` of the guard module. */
	const isFence = (identifier: ts.Node, name: string, shorthand = false): boolean => {
		const declaration = declarationOf(identifier, shorthand);
		return (
			declaration !== undefined &&
			isGuardFile(declaration.getSourceFile()) &&
			ts.isVariableDeclaration(declaration) &&
			ts.isIdentifier(declaration.name) &&
			declaration.name.text === name
		);
	};
	const guardCall = (node: ts.Expression): ts.CallExpression | undefined => {
		const call = bare(node);
		return ts.isCallExpression(call) && ts.isIdentifier(call.expression) && isFence(call.expression, "guard")
			? call
			: undefined;
	};
	/**
	 * A guard of a player (its `life`), not of `0`: a platform callback must be able to make its player inert. Decided by
	 * the argument's type, so `0` under another spelling (a const, a cast, a `Life | 0`) does not pass.
	 */
	const ofLife = (call: ts.CallExpression): boolean => {
		const life = call.arguments[0];
		if (life === undefined) return false;
		const type = checker.getTypeAtLocation(life);
		return !(type.isUnion() ? type.types : [type]).some((member) => (member.flags & ts.TypeFlags.NumberLike) !== 0);
	};
	/** A call of the player's own function (not the fence's other helpers): what it returns was checked there. */
	const isOwnCall = (node: ts.Expression): boolean => {
		if (!ts.isCallExpression(node)) return false;
		const declaration = checker.getResolvedSignature(node)?.getDeclaration();
		return (
			declaration !== undefined && inside(declaration.getSourceFile()) && !isGuardFile(declaration.getSourceFile())
		);
	};
	/** The `guard(...)` a const is set to (`loose`: or the result of the player's own function). */
	const guardedBinding = (
		declaration: ts.Declaration | undefined,
		loose: boolean,
	): ts.CallExpression | true | undefined => {
		if (
			declaration === undefined ||
			!ts.isVariableDeclaration(declaration) ||
			!ts.isVariableDeclarationList(declaration.parent) ||
			(declaration.parent.flags & ts.NodeFlags.Const) === 0 ||
			declaration.initializer === undefined
		) {
			return undefined;
		}
		const call = guardCall(declaration.initializer) ?? keptBy(declaration.initializer);
		if (call) return call;
		return loose && isOwnCall(bare(declaration.initializer)) ? true : undefined;
	};
	/** A call of React's own function `name` (declared in React's types, outside the sources). */
	const reactCall = (node: ts.Node, name: string): node is ts.CallExpression => {
		if (!ts.isCallExpression(node) || !ts.isIdentifier(node.expression)) return false;
		const callee = declarationOf(node.expression);
		return (
			callee !== undefined &&
			ts.isFunctionDeclaration(callee) &&
			callee.name?.text === name &&
			!inside(callee.getSourceFile()) &&
			/[\\/]react[\\/][^\\/]+$/.test(callee.getSourceFile().fileName)
		);
	};
	/**
	 * The `guard(...)` React keeps and gives back: `forwardRef` of a const set to one (`/react`'s `RupaPlayer`, a
	 * component that takes a ref: React calls that function as it calls a component), or `useCallback` of one (it returns
	 * the function it was given at that render or an earlier one, of the same component's `life`).
	 */
	const keptBy = (node: ts.Expression): ts.CallExpression | undefined => {
		const call = bare(node);
		if (!reactCall(call, "forwardRef") && !reactCall(call, "useCallback")) return undefined;
		const kept = bare(call.arguments[0]!);
		const bound = guardCall(kept) ?? (ts.isIdentifier(kept) ? guardedBinding(declarationOf(kept), false) : undefined);
		return bound === true ? undefined : bound;
	};
	/** React's `forwardRef` of a const set to `guard(...)`: runs nothing of the player's (it wraps the function). */
	const forwardOf = (node: ts.Expression): boolean => reactCall(bare(node), "forwardRef") && keptBy(node) !== undefined;
	/**
	 * `guard(...)`, a const set to one (or to the player's own function's result), the result of the player's own function,
	 * or `noop` (`allowNoop`); an assignment or choice of such. `platform`: a guard of a player's `life` only.
	 */
	const isGuarded = (node: ts.Expression, allowNoop: boolean, platform: boolean, shorthand = false): boolean => {
		const expression = bare(node);
		const call = guardCall(expression) ?? keptBy(expression);
		if (call) return !platform || ofLife(call);
		if (isOwnCall(expression)) return !platform;
		if (ts.isBinaryExpression(expression) && expression.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
			return isGuarded(expression.right, allowNoop, platform);
		}
		if (ts.isConditionalExpression(expression)) {
			return (
				isGuarded(expression.whenTrue, allowNoop, platform) && isGuarded(expression.whenFalse, allowNoop, platform)
			);
		}
		if (!ts.isIdentifier(expression)) return false;
		if (allowNoop && isFence(expression, "noop", shorthand)) return true;
		const bound = guardedBinding(declarationOf(expression, shorthand), !platform);
		return bound === true || (bound !== undefined && (!platform || ofLife(bound)));
	};
	/** Whether the value of `node` may be a function (`opaque`: `any`, `unknown` and type parameters count). */
	const callable = (node: ts.Node, opaque: boolean): boolean => {
		const type = checker.getTypeAtLocation(node);
		return isFunctionType(type) || (opaque && isOpaque(type));
	};
	/**
	 * Whether `declaration` is a signature the player's sources only describe: a call, construct or method signature, or a
	 * function or constructor type, in a type alias, an interface or a cast (`type RO = new (cb: () => void) => …`, the
	 * feature detection of an API not every browser has, typed by hand: the platform's). A function type that annotates
	 * the player's own parameter or const is its own.
	 */
	const described = (declaration: ts.Declaration): boolean => {
		if (
			!ts.isCallSignatureDeclaration(declaration) &&
			!ts.isConstructSignatureDeclaration(declaration) &&
			!ts.isMethodSignature(declaration) &&
			!ts.isFunctionTypeNode(declaration) &&
			!ts.isConstructorTypeNode(declaration)
		) {
			return false;
		}
		let at: ts.Node = declaration.parent;
		while (ts.isTypeNode(at) || ts.isPropertySignature(at) || ts.isTypeParameterDeclaration(at)) at = at.parent;
		return (
			ts.isTypeAliasDeclaration(at) ||
			ts.isInterfaceDeclaration(at) ||
			ts.isAsExpression(at) ||
			ts.isSatisfiesExpression(at) ||
			ts.isTypeAssertionExpression(at)
		);
	};
	/** The platform declaration a call or `new` resolves to (`undefined`: the player's own code or no signature). */
	const platformCallee = (node: ts.CallExpression | ts.NewExpression): ts.Declaration | undefined => {
		const declaration = checker.getResolvedSignature(node)?.getDeclaration();
		return declaration && (!inside(declaration.getSourceFile()) || described(declaration)) ? declaration : undefined;
	};
	/**
	 * A call or `new` whose signature has no declaration: on an `any` (a feature detected through a cast, as
	 * `(window as any).X`) or a `Function`. Its arguments are checked as the platform's, an
	 * opaque one counting as a function.
	 */
	const untyped = (node: ts.CallExpression | ts.NewExpression): boolean =>
		checker.getResolvedSignature(node)?.getDeclaration() === undefined;
	/** Whether `type` (or a member of its union) is a promise or another thenable: it has a `then` to call. */
	const thenable = (type: ts.Type, at: ts.Node): boolean => {
		if (type.isUnion()) return type.types.some((member) => thenable(member, at));
		const then = type.getProperty("then");
		return then !== undefined && checker.getTypeOfSymbolAtLocation(then, at).getCallSignatures().length > 0;
	};
	/**
	 * Whether the promise `node` gives is continued: the receiver of a `then(..., ...)` with its rejection handler, or an
	 * argument (or an item of an array argument) of `Promise.all` / `race` / `any` / `allSettled` that is.
	 */
	const continued = (node: ts.Expression): boolean => {
		let at: ts.Node = node;
		while (
			ts.isParenthesizedExpression(at.parent) ||
			ts.isAsExpression(at.parent) ||
			ts.isSatisfiesExpression(at.parent) ||
			ts.isNonNullExpression(at.parent)
		) {
			at = at.parent;
		}
		const parent = at.parent;
		if (ts.isPropertyAccessExpression(parent)) {
			const call = parent.parent;
			return (
				parent.name.text === "then" &&
				ts.isCallExpression(call) &&
				call.expression === parent &&
				call.arguments.length > 1
			);
		}
		const item = ts.isArrayLiteralExpression(parent) ? parent : at;
		const call = item.parent;
		return (
			ts.isCallExpression(call) &&
			call.arguments.some((argument) => argument === item) &&
			/^Promise\.(all|race|any|allSettled)$/.test(call.expression.getText()) &&
			continued(call)
		);
	};
	/** Whether the value of `node` is returned: its function's caller has it (and that call is checked in turn). */
	const returned = (node: ts.Expression): boolean => {
		let at: ts.Node = node;
		while (ts.isParenthesizedExpression(at.parent) || ts.isAsExpression(at.parent)) at = at.parent;
		return ts.isReturnStatement(at.parent) || (ts.isArrowFunction(at.parent) && at.parent.body === at);
	};
	/** Whether the function `node` may give a promise (a continuation whose own rejection nothing would handle). */
	const givesPromise = (node: ts.Expression): boolean =>
		checker
			.getTypeAtLocation(node)
			.getCallSignatures()
			.some((signature) => thenable(signature.getReturnType(), node));
	const calleeName = (node: ts.CallExpression | ts.NewExpression): string => {
		const callee = bare(node.expression);
		if (ts.isPropertyAccessExpression(callee)) return callee.name.text;
		return callee.getText();
	};
	const ofCollection = (declaration: ts.Declaration): boolean => {
		const owner = declaration.parent;
		return (ts.isInterfaceDeclaration(owner) || ts.isClassDeclaration(owner)) && COLLECTIONS.has(owner.name!.text);
	};
	/** `receiver` is a `Life`'s releases (`life.o`). */
	const isReleases = (receiver: ts.Expression): boolean => {
		const list = bare(receiver);
		if (!ts.isPropertyAccessExpression(list)) return false;
		const declaration = declarationOf(list.name);
		return (
			declaration !== undefined &&
			isGuardFile(declaration.getSourceFile()) &&
			ts.isPropertySignature(declaration) &&
			ts.isInterfaceDeclaration(declaration.parent) &&
			declaration.parent.name.text === "Life"
		);
	};
	const handedOut = (node: ts.Expression, where: string, shorthand = false): void => {
		if (callable(node, true) && !isGuarded(node, false, false, shorthand)) {
			report(node, `a function handed out (${where}) is not guard(...)`);
		}
	};
	/** An argument of a module-level `guard(...)`: `0`, a name, or a function. */
	const isStaticArgument = (node: ts.Expression): boolean => {
		const expression = bare(node);
		return (
			(ts.isNumericLiteral(expression) && expression.text === "0") ||
			ts.isIdentifier(expression) ||
			ts.isArrowFunction(expression) ||
			ts.isFunctionExpression(expression)
		);
	};
	/** Top-level initializers that run nothing: literals, functions, `guard(...)` of those, objects / arrays of those. */
	const isStatic = (node: ts.Expression): boolean => {
		const expression = bare(node);
		const call = guardCall(expression);
		if (call) return call.arguments.every(isStaticArgument);
		// React's `forwardRef` of a guarded const runs nothing of the player's: it wraps the function in an object.
		if (forwardOf(expression)) return true;
		if (
			ts.isLiteralExpression(expression) ||
			ts.isNoSubstitutionTemplateLiteral(expression) ||
			ts.isArrowFunction(expression) ||
			ts.isFunctionExpression(expression)
		) {
			return true;
		}
		switch (expression.kind) {
			case ts.SyntaxKind.TrueKeyword:
			case ts.SyntaxKind.FalseKeyword:
			case ts.SyntaxKind.NullKeyword:
				return true;
		}
		if (ts.isPrefixUnaryExpression(expression)) return ts.isNumericLiteral(expression.operand);
		if (ts.isArrayLiteralExpression(expression)) return expression.elements.every(isStatic);
		if (ts.isObjectLiteralExpression(expression)) {
			return expression.properties.every(
				(property) =>
					ts.isPropertyAssignment(property) &&
					!ts.isComputedPropertyName(property.name) &&
					isStatic(property.initializer),
			);
		}
		return false;
	};
	/** Literals only, or an array of them: what a custom element's static member gives (no function, no call). */
	const isLiteral = (node: ts.Expression): boolean => {
		const expression = bare(node);
		if (ts.isArrayLiteralExpression(expression)) return expression.elements.every(isLiteral);
		if (ts.isPrefixUnaryExpression(expression)) return ts.isNumericLiteral(expression.operand);
		return (
			ts.isLiteralExpression(expression) ||
			expression.kind === ts.SyntaxKind.TrueKeyword ||
			expression.kind === ts.SyntaxKind.FalseKeyword ||
			expression.kind === ts.SyntaxKind.NullKeyword
		);
	};
	/**
	 * A call of a const set to `guard(...)` (any life) without a check (its `TypeError` / `RangeError` is thrown outside
	 * the catch: here, to the platform), whose arguments are names, literals or `this`.
	 */
	const isGuardedCall = (node: ts.Expression, plain: (argument: ts.Expression) => boolean): boolean => {
		const call = bare(node);
		if (!ts.isCallExpression(call) || !ts.isIdentifier(call.expression)) return false;
		const bound = guardedBinding(declarationOf(call.expression), false);
		return bound !== undefined && bound !== true && bound.arguments.length <= 2 && call.arguments.every(plain);
	};
	/** Each parameter a bare name without a default: nothing runs before the body (no default, no destructuring). */
	const bareParameters = (node: ts.SignatureDeclarationBase): boolean =>
		node.parameters.every((parameter) => ts.isIdentifier(parameter.name) && parameter.initializer === undefined);
	const isPlain = (node: ts.Expression): boolean =>
		ts.isIdentifier(node) || ts.isLiteralExpression(node) || node.kind === ts.SyntaxKind.ThisKeyword;
	/** Whether `node` extends the platform's `HTMLElement` (a custom element: its lifecycle is an entry). */
	const isCustomElement = (node: ts.ClassLikeDeclaration): boolean => {
		const base = node.heritageClauses?.[0]?.types[0]?.expression;
		const declaration = base && ts.isIdentifier(base) ? declarationOf(base) : undefined;
		return base?.getText() === "HTMLElement" && declaration !== undefined && !inside(declaration.getSourceFile());
	};
	/**
	 * A custom element's member, named plainly (no computed name): a static field or getter of literals
	 * (`observedAttributes`), or a method or getter whose parameters are bare names and whose body is one call of a
	 * guarded const without a check, with `this`, names or literals (`connectedCallback() { connect(this); }`): the
	 * platform calls it, and nothing runs before the guard.
	 */
	const isElementMember = (member: ts.ClassElement): boolean => {
		if (member.name === undefined || ts.isComputedPropertyName(member.name)) return false;
		const static_ = ts.getModifiers(member as ts.HasModifiers)?.some((m) => m.kind === ts.SyntaxKind.StaticKeyword);
		if (ts.isPropertyDeclaration(member)) {
			return static_ === true && member.initializer !== undefined && isLiteral(member.initializer);
		}
		if (!(ts.isMethodDeclaration(member) || ts.isGetAccessorDeclaration(member)) || !bareParameters(member)) {
			return false;
		}
		const statements = member.body?.statements;
		if (statements?.length !== 1) return false;
		const [statement] = statements;
		if (static_) {
			return (
				ts.isGetAccessorDeclaration(member) &&
				ts.isReturnStatement(statement!) &&
				statement.expression !== undefined &&
				isLiteral(statement.expression)
			);
		}
		const expression =
			(ts.isExpressionStatement(statement!) || ts.isReturnStatement(statement!)) && statement.expression;
		return !!expression && isGuardedCall(expression, isPlain);
	};
	const topLevel = (statement: ts.Statement, effect: boolean): void => {
		// The module's effect (`/element`'s), in a file `sideEffects` names: a call of a guarded const, so the
		// evaluation goes through `guard`.
		const plain = (node: ts.Expression): boolean => isStaticArgument(node) || ts.isLiteralExpression(bare(node));
		if (effect && ts.isExpressionStatement(statement) && isGuardedCall(statement.expression, plain)) return;
		if (
			ts.isImportDeclaration(statement) ||
			ts.isExportDeclaration(statement) ||
			ts.isInterfaceDeclaration(statement) ||
			ts.isTypeAliasDeclaration(statement) ||
			ts.isFunctionDeclaration(statement) ||
			ts.isClassDeclaration(statement) ||
			ts.isModuleDeclaration(statement) ||
			// A `const enum`: the build writes its numbers where it is read, nothing of it runs.
			(ts.isEnumDeclaration(statement) && (ts.getCombinedModifierFlags(statement) & ts.ModifierFlags.Const) !== 0)
		) {
			return;
		}
		if (
			ts.isVariableStatement(statement) &&
			statement.declarationList.declarations.every(
				(declaration) => declaration.initializer !== undefined && isStatic(declaration.initializer),
			)
		) {
			return;
		}
		report(statement, "runs at module evaluation: only declarations, literals and guard(...)");
	};
	/** A member of a `const enum` (`Field.Time`): a number the build writes in its place. */
	const isEnumMember = (node: ts.Expression): boolean => {
		if (!ts.isPropertyAccessExpression(node)) return false;
		const declaration = declarationOf(node.name);
		return (
			declaration !== undefined &&
			ts.isEnumMember(declaration) &&
			(ts.getCombinedModifierFlags(declaration.parent) & ts.ModifierFlags.Const) !== 0
		);
	};
	/**
	 * A `Player`'s getter or setter: in an object literal, its parameter a bare name, one call of a guarded const with
	 * names, literals or `const enum` members.
	 */
	const isGuardedAccessor = (node: ts.GetAccessorDeclaration | ts.SetAccessorDeclaration): boolean => {
		const statements = node.body?.statements;
		if (!ts.isObjectLiteralExpression(node.parent) || !bareParameters(node) || statements?.length !== 1) return false;
		const [statement] = statements;
		const expression = ts.isGetAccessorDeclaration(node)
			? ts.isReturnStatement(statement!) && statement.expression
			: ts.isExpressionStatement(statement!) && statement.expression;
		if (!expression) return false;
		const call = bare(expression);
		return (
			ts.isCallExpression(call) &&
			ts.isIdentifier(call.expression) &&
			guardedBinding(declarationOf(call.expression), true) !== undefined &&
			call.arguments.every(
				(argument) => ts.isIdentifier(argument) || ts.isLiteralExpression(argument) || isEnumMember(argument),
			)
		);
	};
	const visit = (node: ts.Node): void => {
		if (ts.isClassDeclaration(node) || ts.isClassExpression(node)) {
			if (!isCustomElement(node)) report(node, "a class: its methods cannot be wrapped in guard");
			else {
				for (const member of node.members) {
					if (!isElementMember(member)) {
						report(member, "a custom element's member is not one call of a guarded const (this, names, literals)");
					}
					// Its code, under the other rules.
					ts.forEachChild(member, visit);
				}
			}
			return;
		}
		if (ts.isMethodDeclaration(node)) report(node, "a method or accessor: no guard can wrap it");
		if ((ts.isGetAccessorDeclaration(node) || ts.isSetAccessorDeclaration(node)) && !isGuardedAccessor(node)) {
			report(node, "a method or accessor: no guard can wrap it");
		}
		if (
			(ts.isArrowFunction(node) || ts.isFunctionExpression(node) || ts.isFunctionDeclaration(node)) &&
			ts.getModifiers(node)?.some((modifier) => modifier.kind === ts.SyntaxKind.AsyncKeyword)
		) {
			report(node, "an async function: its continuations are not guarded");
		}
		if (ts.isAwaitExpression(node)) report(node, "await: its continuation is not guarded");
		if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
			const platform = platformCallee(node);
			const any = platform === undefined && untyped(node);
			const name = calleeName(node);
			const args = node.arguments ?? [];
			if (platform && ofCollection(platform)) {
				const receiver = bare(node.expression);
				if (MUTATORS.has(name) && !(ts.isPropertyAccessExpression(receiver) && isReleases(receiver.expression))) {
					for (const arg of args) handedOut(arg, `kept by ${name}`);
				}
			} else if ((platform || any) && !(ts.isCallExpression(node) && forwardOf(node))) {
				if (name === "catch" || name === "finally") report(node, `${name} on a promise: use then(guard(...), noop)`);
				// `useImperativeHandle`'s ref is the developer's (a callback ref is theirs to call, React calls it): only its
				// handle is the player's.
				const checked = reactCall(node, "useImperativeHandle") ? args.slice(1) : args;
				for (const arg of checked) {
					// A function, or a value that may be one (`any`, `unknown`, a type parameter) where a function is taken (any
					// argument of an untyped callee).
					const parameter = checker.getContextualType(arg);
					const given =
						callable(arg, any) ||
						(isOpaque(checker.getTypeAtLocation(arg)) && parameter !== undefined && isFunctionType(parameter));
					if (given && !isGuarded(arg, true, true)) {
						report(arg, `a function given to ${name} is not guard(life, ...)`);
					} else if (given && name !== "then" && givesPromise(arg)) {
						// The platform drops what a callback returns: a promise there is rejected unhandled.
						report(arg, `a callback given to ${name} returns a promise the platform drops`);
					}
				}
				if (name === "then") {
					if (args.length < 2) report(node, "then without its rejection handler (noop or guard(...))");
					else if (!continued(node) && args.some(givesPromise)) {
						report(node, "then whose handler returns a promise: its rejection is not handled");
					}
				}
			}
			// A promise made and dropped (`fetch`, a stream's `pipeTo`, the player's own function that returns one): its
			// rejection would reach the page. Returned, it is its caller's (whose call is checked here in turn); a `then`'s
			// own promise is the rule above's.
			const settled = (platform !== undefined || any) && /^(then|catch|finally)$/.test(name);
			if (!settled && thenable(checker.getTypeAtLocation(node), node) && !continued(node) && !returned(node)) {
				report(node, "a promise dropped: continue it with then(guard(...), noop)");
			}
		}
		if (
			ts.isBinaryExpression(node) &&
			node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
			node.operatorToken.kind <= ts.SyntaxKind.LastAssignment &&
			(ts.isPropertyAccessExpression(node.left) || ts.isElementAccessExpression(node.left))
		) {
			handedOut(node.right, "assigned to a property");
		}
		if (ts.isPropertyAssignment(node) && ts.isObjectLiteralExpression(node.parent)) {
			handedOut(node.initializer, "an object's property");
		}
		if (ts.isShorthandPropertyAssignment(node)) handedOut(node.name, "an object's property", true);
		if (ts.isArrayLiteralExpression(node)) {
			for (const element of node.elements) handedOut(element, "an array's item");
		}
		if (ts.isReturnStatement(node) && node.expression) handedOut(node.expression, "returned");
		if (ts.isArrowFunction(node) && !ts.isBlock(node.body)) handedOut(node.body as ts.Expression, "returned");
		ts.forEachChild(node, visit);
	};
	const publicApi = (file: ts.SourceFile): void => {
		const module = checker.getSymbolAtLocation(file);
		if (!module) return;
		for (const symbol of checker.getExportsOfModule(module)) {
			const target = symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
			if (!(target.flags & ts.SymbolFlags.Value)) continue;
			const declaration = target.valueDeclaration!;
			const type = checker.getTypeOfSymbolAtLocation(target, declaration);
			if (!ts.isFunctionDeclaration(declaration) && type.getCallSignatures().length === 0) continue;
			if (guardedBinding(declaration, false)) continue;
			// Reported where the entry exports it: its own declaration, or the specifier that re-exports it.
			const site = symbol.declarations!.find((node) => node.getSourceFile() === file) ?? declaration;
			report(site, `the public ${symbol.name} is not a const set to guard(...)`);
		}
	};
	for (const file of program.getSourceFiles()) {
		if (!inside(file) || isGuardFile(file)) continue;
		const path = relative(dir, file.fileName).replaceAll("\\", "/");
		if (entries.includes(path)) publicApi(file);
		for (const statement of file.statements) topLevel(statement, effects.includes(path));
		ts.forEachChild(file, visit);
	}
	return findings.sort((a, b) => {
		const [fileA, lineA] = a.split(/:| /);
		const [fileB, lineB] = b.split(/:| /);
		return fileA === fileB ? Number(lineA) - Number(lineB) : fileA!.localeCompare(fileB!);
	});
}
