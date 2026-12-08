import { cp, mkdir, readdir, rm } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join, relative } from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const src = join(root, 'src');
const dist = join(root, 'dist');

await rm(dist, { recursive: true, force: true });
const compiler = spawnSync(process.execPath, [join(root, 'node_modules/typescript/bin/tsc'), '--project', 'config/tsconfig.build.json'], {
  cwd: root, stdio: 'inherit',
});
if (compiler.error) throw compiler.error;
if (compiler.status !== 0) process.exit(compiler.status ?? 1);

// tsc emits only JavaScript; copy templates, stylesheets, fonts and artwork to the same relative paths.
for (const entry of await readdir(src, { recursive: true, withFileTypes: true })) {
  if (!entry.isFile() || entry.name.endsWith('.ts')) continue;
  const source = join(entry.parentPath, entry.name);
  const destination = join(dist, relative(src, source));
  await mkdir(dirname(destination), { recursive: true });
  await cp(source, destination);
}
