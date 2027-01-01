// npm ignores dependency overrides when installing a tarball. The build bundles
// Ethers' Node code, so ship its license and types without its pinned ws install.
import { copyFile, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

const root = 'node_modules/ethers';
await copyFile(join(root, 'LICENSE.md'), 'dist/ethers-LICENSE.md');
const source = join(root, 'lib.esm');
for (const path of await readdir(source, { recursive: true })) {
  if (!path.endsWith('.d.ts')) continue;
  const target = join('dist/ethers', path);
  await mkdir(dirname(target), { recursive: true });
  const types = await readFile(join(source, path), 'utf8');
  await writeFile(target, types.replace(/^\/\/# sourceMappingURL=.*$/m, ''));
}

const file = 'dist/index.d.ts';
const types = await readFile(file, 'utf8');
const local = types.replace(/from (['"])ethers\1/g, "from './ethers/index.js'");
if (local === types) throw new Error('Expected Ethers imports in SDK declarations');
await writeFile(file, local);
await writeFile('dist/index.d.mts', "export * from './index.js';\n");
