// Run by `pnpm build` after `tsc -p tsconfig.build.json`: the sources import without file extensions
// (`from "./core/mount"`), and `tsc` writes those specifiers into the declarations as they are. The package is ESM, and
// under `moduleResolution: node16` / `nodenext` a relative import in an ESM declaration file needs its extension, or the
// types of the entry silently become `any` for a consumer that skips the check of libraries. This rewrites every
// relative specifier in `dist/types` to the file `tsc` wrote (`./x` -> `./x.js`, `./dir` -> `./dir/index.js`).
// `scripts/check-consumer.mjs` proves the result with TypeScript's `bundler` and `node16` resolutions.
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(process.argv[2] ?? fileURLToPath(new URL("../dist/types", import.meta.url)));
const SPECIFIER = /(\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(["'])(\.\.?(?:\/[^"']*)?)\2/g;

const declarations = (dir) =>
	readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
		entry.isDirectory()
			? declarations(join(dir, entry.name))
			: entry.name.endsWith(".d.ts")
				? [join(dir, entry.name)]
				: [],
	);

let rewritten = 0;
for (const file of declarations(root)) {
	const text = readFileSync(file, "utf8");
	const out = text.replace(SPECIFIER, (match, lead, quote, specifier) => {
		if (/\.(?:js|json)$/.test(specifier)) return match;
		const target = resolve(dirname(file), specifier);
		let fixed;
		if (existsSync(`${target}.d.ts`)) fixed = `${specifier}.js`;
		else if (existsSync(join(target, "index.d.ts"))) fixed = `${specifier.replace(/\/$/, "")}/index.js`;
		else throw new Error(`${file}: "${specifier}" is not a declaration file of dist/types`);
		rewritten += 1;
		return `${lead}${quote}${fixed}${quote}`;
	});
	if (out !== text) writeFileSync(file, out);
}
console.log(`dist/types: ${rewritten} relative specifiers carry their extension`);
