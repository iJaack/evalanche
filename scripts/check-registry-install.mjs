import { createServer } from 'node:http';
import { once } from 'node:events';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import assert from 'node:assert/strict';

const run = promisify(execFile);

// A file: install skips the published shrinkwrap path in npm 10.
export async function checkRegistryInstall(archive, integrity, cwd, npm) {
  await mkdir(cwd);
  await writeFile(cwd + '/package.json', '{"name":"registry-consumer","private":true}');
  const { stdout } = await run('tar', ['-xOf', archive, 'package/package.json']);
  const pkg = JSON.parse(stdout);
  const { name, version } = pkg;
  const server = createServer((req, res) => {
    if (req.url === '/' + name) {
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ name, 'dist-tags': { latest: version },
        versions: { [version]: { ...pkg, _hasShrinkwrap: true,
          dist: { integrity, tarball: registry + '/candidate.tgz' } } } }));
    } else if (req.url === '/candidate.tgz') {
      createReadStream(archive).pipe(res);
    } else {
      res.writeHead(302, { location: 'https://registry.npmjs.org' + req.url });
      res.end();
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const registry = 'http://127.0.0.1:' + server.address().port;
  try {
    const flags = ['--registry=' + registry, '--replace-registry-host=never',
      '--ignore-scripts', '--no-audit', '--no-fund'];
    await run(npm, ['install', name + '@' + version, ...flags], { cwd });
    await run(npm, ['ci', ...flags], { cwd });
    const { packages } = JSON.parse(await readFile(cwd + '/package-lock.json', 'utf8'));
    assert.equal(packages['node_modules/evalanche'].resolved, registry + '/candidate.tgz');
    assert.ok(!Object.keys(packages).some(key => key.includes('node_modules/@esbuild/')));
    await run(npm, ['ls', 'ws'], { cwd });
  } finally {
    server.close();
  }
}
