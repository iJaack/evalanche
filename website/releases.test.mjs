import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

// Also discovered by the repository's Vitest run.
const { test } = await import(process.env.VITEST ? 'vitest' : 'node:test');
const website = new URL('./', import.meta.url);
const read = (file) => readFileSync(new URL(file, website), 'utf8');
const version = JSON.parse(read('../package.json')).version;
const css = read('evalanche.css');
const pill = (html) => html.match(/<a class="ev-release-pill" href="\/releases">(.*?)<\/a>/s)?.[1];
const stamp = (html) => html.match(/<span data-ev-version>([^<]+)<\/span>/)?.[1];

function rule(selector, source = css) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return source.match(new RegExp(`${escaped}\\s*(?:,[^{}]+)?\\{([^}]*)\\}`))?.[1] ?? '';
}

function withBuild(packageVersion, files, check, sourceOverrides = {}) {
  const temporary = mkdtempSync(fileURLToPath(new URL('../.evalanche-website-', website)));
  try {
    mkdirSync(join(temporary, 'scripts'));
    mkdirSync(join(temporary, 'website'));
    copyFileSync(new URL('../scripts/build-website.mjs', website), join(temporary, 'scripts/build-website.mjs'));
    writeFileSync(join(temporary, 'package.json'), JSON.stringify({ version: packageVersion }));
    for (const file of files) {
      const to = join(temporary, 'website', file);
      if (Object.hasOwn(sourceOverrides, file)) writeFileSync(to, sourceOverrides[file]);
      else copyFileSync(new URL(file, website), to);
    }
    execFileSync(process.execPath, [join(temporary, 'scripts/build-website.mjs')], { cwd: temporary });
    check((file) => readFileSync(join(temporary, 'website-dist', file), 'utf8'));
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
}

const homeAssets = ['index.html', 'evalanche.css', 'favicon.svg', 'social-card.svg'];

test('US-1: the shipping pill links to releases and exposes a name without the arrow', () => {
  const content = pill(read('index.html'));
  assert.ok(content, 'the shipping pill must be an anchor to /releases');
  assert.match(content, /^<span class="ev-vh">Releases, <\/span>Now shipping <span data-ev-version>v[^<]+<\/span><span class="ev-release-arrow" aria-hidden="true"> →<\/span>$/);
  assert.match(rule('.ev-vh'), /(?:clip|clip-path):/);
});

test('US-1: the shipping pill preserves its visible box with a 44px hit area and interaction states', () => {
  const hit = rule('.ev-release-pill::after');
  assert.ok(Number(hit.match(/min-height:\s*(\d+)px/)?.[1]) >= 44);
  assert.match(hit, /position:\s*absolute/);
  assert.match(rule('.ev-release-pill'), /position:\s*relative/);
  assert.match(rule('.ev-release-pill:hover'), /text-decoration:\s*underline/);
  assert.match(rule('.ev-release-pill:hover'), /text-underline-offset:\s*3px/);
  assert.match(rule('.ev-release-pill:focus-visible'), /outline:\s*2px solid var\(--jk-accent-text\)/);
  assert.match(rule('.ev-release-pill:focus-visible'), /outline-offset:\s*3px/);
});

test('US-2: the source pill agrees with package.json', () => {
  assert.equal(stamp(pill(read('index.html')) ?? ''), `v${version}`);
});

test('US-2: the build stamps the package version without changing unmarked content', () => {
  const index = '<span data-ev-version>v0.0.1</span><span>v0.0.1</span>';
  withBuild('99.8.7', [...homeAssets, 'releases.html'], (output) => {
    assert.equal(output('index.html'), index.replace('v0.0.1', 'v99.8.7'));
  }, { 'index.html': index, 'releases.html': '<title>Releases</title>' });
});
