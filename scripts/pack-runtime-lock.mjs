// npm 10 imports the entire published shrinkwrap into a consumer's lock.
// Ship a matching runtime manifest and lock so extracted signer installs
// can still use npm ci. Keep both development locks intact in the repo.
import { readFileSync, writeFileSync, renameSync, unlinkSync } from 'node:fs';

const read = file => readFileSync(file, 'utf8');
const format = value => JSON.stringify(value, null, 2) + '\n';
const backup = '.evalanche-pack-backup';
const prepare = process.argv[2] === 'prepare';
const full = read('package-lock.json');
const lock = JSON.parse(full);
for (const [key, entry] of Object.entries(lock.packages)) {
  if (entry.dev) delete lock.packages[key];
}
delete lock.packages[''].devDependencies;
const original = read(prepare ? 'package.json' : backup);
const manifest = JSON.parse(original);
delete manifest.devDependencies;
const files = [
  ['npm-shrinkwrap.json', full, format(lock)],
  ['package.json', original, format(manifest)],
];
for (const [file, source, packed] of files) {
  const current = read(file);
  if (current !== source && (prepare || current !== packed)) {
    throw new Error('Refusing to overwrite changed ' + file);
  }
}
if (prepare) writeFileSync(backup, original, { flag: 'wx' });
for (const [file, source, packed] of files) {
  const temp = file + '.pack-' + process.pid;
  writeFileSync(temp, prepare ? packed : source, { flag: 'wx' });
  renameSync(temp, file);
}
if (!prepare) unlinkSync(backup);
