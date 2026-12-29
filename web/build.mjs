// Build web/dist: compile each TypeScript file to a plain ES module (no bundling, readable output),
// copy the page and the sim. Usage: node web/build.mjs [path/to/openleague_sim.wasm]
import { transform } from 'esbuild';
import { readFile, writeFile, mkdir, readdir, copyFile, rm, cp } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const dist = join(here, 'dist');
// your own build of the sim if there is one, else the copy that comes with the repo (sim/build.sh makes it)
const built = join(here, '..', 'build', 'wasm', 'openleague_sim.wasm');
const wasm = process.argv[2] ?? (existsSync(built) ? built : join(here, 'prebuilt', 'openleague_sim.wasm'));

await rm(dist, { recursive: true, force: true });
const files = [
  ...(await readdir(join(here, 'src'))).filter((f) => f.endsWith('.ts')).map((f) => join(here, 'src', f)),
  join(here, 'sim', 'openleague-sim.ts'),
];
for (const f of files) {
  const src = await readFile(f, 'utf8');
  const { code } = await transform(src, { loader: 'ts', format: 'esm', target: 'es2022', sourcefile: relative(here, f) });
  // TS sources import './x.ts' (so Node can run them directly); browsers load the compiled .js
  const out = code.replace(/(from\s+["'][^"']+)\.ts(["'])/g, '$1.js$2');
  const dest = join(dist, relative(here, f)).replace(/\.ts$/, '.js');
  await mkdir(dirname(dest), { recursive: true });
  await writeFile(dest, `// Built from ${relative(here, f)} (GPL-3.0). Edit the .ts source, not this file.\n${out}`);
}
await copyFile(join(here, 'index.html'), join(dist, 'index.html'));
await copyFile(wasm, join(dist, 'openleague_sim.wasm'));
await cp(join(here, 'assets'), join(dist, 'assets'), { recursive: true });
console.log(`built ${files.length} modules + index.html + wasm -> ${relative(process.cwd(), dist)}`);
