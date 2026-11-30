// Proves what a consumer gets: packs this package (or takes the tarball in argv[2]), installs it into a scratch project
// and type-checks an import of every entry in `exports` with TypeScript's `bundler` and `node16` module resolutions,
// both with `skipLibCheck: false` (so an unresolvable import inside our own declarations fails instead of turning a type
// into `any`), and checks that no export is `any`. Every file `exports` names must exist in the tarball.
// `node scripts/check-consumer.mjs [package.tgz]`; with no tarball it runs `npm pack` itself, so run
// `node scripts/point-types.mjs` first in a scratch copy (the repository's `types` point at the sources).
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const own = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const windows = process.platform === "win32";
const quote = (arg) => (windows ? `"${arg}"` : arg);
const npm = (args, cwd) =>
	execFileSync(windows ? "npm.cmd" : "npm", windows ? args.map(quote) : args, {
		cwd,
		encoding: "utf8",
		shell: windows,
		stdio: ["ignore", "pipe", "inherit"],
	});

const work = mkdtempSync(join(tmpdir(), "rupa-consumer-"));
try {
	let tarball = process.argv[2] === undefined ? undefined : resolve(process.argv[2]);
	if (tarball === undefined) {
		const name = npm(["pack", "--silent", "--pack-destination", work], root).trim().split(/\r?\n/).pop();
		tarball = join(work, name);
	}
	const project = join(work, "project");
	mkdirSync(project);
	writeFileSync(join(project, "package.json"), JSON.stringify({ name: "consumer", private: true, type: "module" }));
	const wanted = ["typescript", "@types/react", "react"].map((name) => `${name}@${own.devDependencies[name]}`);
	npm(["install", "--no-audit", "--no-fund", "--ignore-scripts", tarball, ...wanted], project);

	const installed = join(project, "node_modules", own.name);
	const manifest = JSON.parse(readFileSync(join(installed, "package.json"), "utf8"));
	const targets = (value) => (typeof value === "string" ? [value] : Object.values(value).flatMap(targets));
	for (const target of targets(manifest.exports)) {
		if (!existsSync(join(installed, target))) throw new Error(`exports names ${target}, which is not in the tarball`);
	}
	const entries = Object.keys(manifest.exports).map((key) => (key === "." ? own.name : `${own.name}${key.slice(1)}`));

	const source = [
		"type AnyKeys<T> = { [K in keyof T]: 0 extends 1 & T[K] ? true : false }[keyof T];",
		"type NotAny<T> = true extends AnyKeys<T> ? never : true;",
		...entries.map(
			(entry, index) =>
				`import * as e${index} from "${entry}";\nexport const ok${index}: NotAny<typeof e${index}> = true;`,
		),
	].join("\n");
	writeFileSync(join(project, "index.ts"), `${source}\n`);

	const tsc = join(project, "node_modules/typescript/bin/tsc");
	let failed = false;
	for (const [name, module, moduleResolution] of [
		["bundler", "ESNext", "Bundler"],
		["node16", "Node16", "Node16"],
	]) {
		writeFileSync(
			join(project, `tsconfig.${name}.json`),
			JSON.stringify({
				compilerOptions: {
					target: "ES2023",
					lib: ["ES2023", "DOM", "DOM.Iterable"],
					module,
					moduleResolution,
					strict: true,
					skipLibCheck: false,
					noEmit: true,
					types: [],
				},
				files: ["index.ts"],
			}),
		);
		try {
			execFileSync(process.execPath, [tsc, "-p", `tsconfig.${name}.json`], {
				cwd: project,
				encoding: "utf8",
				stdio: "pipe",
			});
			console.log(`consumer check (${name}): ${entries.length} entries type-check`);
		} catch (error) {
			failed = true;
			console.error(`consumer check (${name}) failed:\n${error.stdout}${error.stderr}`);
		}
	}
	if (failed) process.exitCode = 1;
} finally {
	rmSync(work, { recursive: true, force: true });
}
