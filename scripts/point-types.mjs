// Run by the release workflow just before `npm publish`: the repository's package.json points each entry's `types` at
// its source (`./src/<entry>.ts`, as the tests read it); the published package ships no source, so they point at the
// declarations `pnpm build` writes to `dist/types/`.
import { readFileSync, writeFileSync } from "node:fs";

const file = new URL("../package.json", import.meta.url);
const manifest = JSON.parse(readFileSync(file, "utf8"));
const text = JSON.stringify(manifest, null, "\t").replace(/"\.\/src\/([^"]+)\.ts"/g, '"./dist/types/$1.d.ts"');
writeFileSync(file, `${text}\n`);
console.log("package.json: types point at dist/types");
