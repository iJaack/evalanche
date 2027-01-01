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
    check((file, encoding = 'utf8') => readFileSync(join(temporary, 'website-dist', file), encoding));
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
}

const icons = ['favicon.svg', 'favicon-32.png', 'apple-touch-icon.png'];
const homeAssets = ['index.html', 'evalanche.css', ...icons, 'social-card.svg'];

test('website build copies every favicon byte for byte', () => {
  withBuild(version, [...homeAssets, 'releases.html'], (output) => {
    for (const file of icons) {
      assert.deepEqual(output(file, null), readFileSync(new URL(file, website)), file);
    }
  });
});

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

test('US-2: every marked source version agrees with package.json', () => {
  const index = read('index.html');
  const social = read('social-card.svg');
  assert.equal(stamp(pill(index) ?? ''), `v${version}`);
  assert.equal(index.match(/<meta\s+data-ev-version\s+name="description"\s+content="Evalanche (\S+) is /)?.[1], `v${version}`);
  assert.equal(index.match(/<span data-ev-version class="ev-code-title">([^<]+)<\/span>/)?.[1], `evalanche-v${version}.ts`);
  assert.deepEqual(Array.from(social.matchAll(/<text data-ev-version=""[^>]*>([^<]+)<\/text>/g), (match) => match[1]),
    [`NOW SHIPPING v${version}`, `evalanche-v${version}.ts`]);
});

test('US-2: the build stamps the package version without changing unmarked content', () => {
  const index = (v) => [
    `<meta data-ev-version name="description" content="Evalanche v${v} is a wallet SDK." />`,
    `<span data-ev-version>v${v}</span>`,
    `<span data-ev-version class="ev-code-title">evalanche-v${v}.ts</span>`,
    '<meta property="og:description" content="Unmarked v0.0.1-rc.2" />',
    '<meta name="twitter:description" content="Unmarked v0.0.1-rc.2" />',
    '<span data-ev-version-note="unmarked">v0.0.1-rc.2</span>',
  ].join('\n');
  const social = (v) => `<svg><text data-ev-version="">NOW SHIPPING v${v}</text><text data-ev-version="">evalanche-v${v}.ts</text><text>v0.0.1-rc.2</text></svg>`;
  const synthetic = '99.8.7-rc.1+fixture';
  withBuild(synthetic, [...homeAssets, 'releases.html'], (output) => {
    assert.equal(output('index.html'), index(synthetic));
    assert.equal(output('social-card.svg'), social(synthetic));
  }, {
    'index.html': index('0.0.1-rc.2'),
    'social-card.svg': social('0.0.1-rc.2'),
    'releases.html': '<title>Releases</title>',
  });
});

test('home explains the three v1.18.0 highlights in the existing numbered layout', () => {
  const highlights = read('index.html').match(/<section class="ev-section" id="install">(.*?)<\/section>/s)?.[1];
  assert.ok(highlights);
  assert.match(highlights, /<h2 class="ev-section-title">Why v1\.18\.0 matters<\/h2>/);
  const steps = [...highlights.matchAll(/<div class="ev-step">\s*<div class="ev-step-meta">\s*<span class="ev-step-num">(\d+)<\/span>\s*<span class="ev-step-label">([^<]+)<\/span>\s*<\/div>\s*<pre class="ev-step-code"><code>([^<]+)<\/code><\/pre>/g)];
  assert.deepEqual(steps.map(([, number, label, body]) => [number, label, body]), [
    ['01', 'CCTP V2 between Avalanche and Base',
      'Adds CCTP V2 support for native USDC transfers between Avalanche and Base, treasury to treasury. Avalanche and Base can send, and Avalanche, Base and Polygon can receive. CCTP stays off until configured.'],
    ['02', 'Hyperliquid withdrawals only',
      'Adds support for Hyperliquid withdrawals (withdraw3) only. It is off by default and must be enabled separately. Withdrawals can go only to the lowercase treasury address, exactly, and every other Hyperliquid signature stays denied.'],
    ['03', 'Withdrawal limits and audit',
      'Limits each Hyperliquid withdrawal to 35 USDC, or less if configured. Hyperliquid timestamps are saved before signing, and withdrawal details go to the existing audit log.'],
  ]);
});

test('the social card shows the three approved release highlights without changing their style', () => {
  const points = read('social-card.svg').matchAll(/<text x="138" y="(470|504|538)" fill="#bdb5aa" font-family="Inter, Arial, sans-serif" font-size="26">([^<]+)<\/text>/g);
  assert.deepEqual(Array.from(points, ([, y, label]) => [y, label]), [
    ['470', 'CCTP V2 Avalanche ↔ Base'],
    ['504', 'Hyperliquid withdrawals only'],
    ['538', 'Withdrawal limits and audit'],
  ]);
});

// Snapshot of the version/date pairs in the supplied npm release data.
const published = `
v1.19.2 2027-01-01
v1.19.1 2027-01-01
v1.19.0 2026-12-29
v1.18.1 2026-12-24
v1.18.0 2026-11-09
v1.17.0 2026-10-27
v1.14.0 2026-10-05
v1.13.0 2026-09-07
v1.12.0 2026-07-10
v1.11.0 2026-06-14
v1.10.1 2026-06-09
v1.9.7 2026-05-08
v1.9.2 2026-04-22
v1.9.0 2026-04-08
v1.8.9 2026-04-01
v1.8.8 2026-03-30
v1.8.7 2026-03-30
v1.8.6 2026-03-28
v1.8.0 2026-03-28
v1.7.9 2026-03-27
v1.7.8 2026-03-26
v1.7.7 2026-03-26
v1.7.6 2026-03-25
v1.7.5 2026-03-25
v1.7.2 2026-03-24
v1.7.1 2026-03-24
v1.6.1 2026-03-21
v1.5.2 2026-03-20
v1.5.0 2026-03-19
v1.4.0 2026-03-19
v1.3.6 2026-03-19
v1.3.5 2026-03-19
v1.3.0 2026-03-17
v1.2.0 2026-03-16
v0.9.0 2026-03-10
v0.8.0 2026-03-09
v0.6.0 2026-03-06
v0.5.0 2026-03-05
v0.4.0 2026-03-01
v0.3.4 2026-02-27
v0.3.3 2026-02-27
`.trim().split('\n');

const grouped = published.slice(-12);
const individual = published.slice(0, -grouped.length);

const bodyRows = (html) => Array.from(
  (html.match(/<tbody\b[^>]*>(.*?)<\/tbody>/s)?.[1] ?? '').matchAll(/<tr\b([^>]*)>(.*?)<\/tr>/gs),
);
const versionLink = (row) => row.match(/<a href="([^"]+)">(v\d+\.\d+\.\d+)<span class="ev-vh">([^<]+)<\/span><\/a>/);
const semverDescending = (newer, older) => {
  const a = newer.slice(1).split('.').map(Number);
  const b = older.slice(1).split('.').map(Number);
  return a.map((part, i) => part - b[i]).find((difference) => difference !== 0) > 0;
};

test('US-2: the first release row in source agrees with package.json', () => {
  const first = bodyRows(read('releases.html'))[0]?.[2] ?? '';
  assert.equal(versionLink(first)?.[2], `v${version}`);
});

test('US-3: the ledger has an accessible caption, column headers, and a row header per individual release', () => {
  const html = read('releases.html');
  assert.match(html, /<table class="ev-ledger"[^>]*>\s*<caption class="ev-vh">Evalanche releases, newest first<\/caption>/);
  assert.deepEqual(Array.from(html.matchAll(/<th scope="col"[^>]*>([^<]+)<\/th>/g), (match) => match[1]),
    ['Version', 'Date', 'What changed']);
  const rows = bodyRows(html);
  assert.equal(rows.length, individual.length + 1);
  for (const [, , contents] of rows.slice(0, -1)) {
    assert.match(contents, /^\s*<th scope="row" class="ev-ledger-version"[^>]*>/);
    assert.equal((contents.match(/<td\b/g) ?? []).length, 2);
  }
  assert.match(rows[0][1], /\bis-current\b/);
  assert.match(rows[0][2], /<span class="ev-ledger-current">current<span class="ev-vh"> release<\/span><\/span>/);
  assert.equal((html.match(/\bis-current\b/g) ?? []).length, 1);
  assert.equal((html.match(/class="ev-ledger-current"/g) ?? []).length, 1);
});

test('US-3: released versions and ISO dates are complete and ordered, with accurate link labels', () => {
  const rows = bodyRows(read('releases.html'));
  const actual = rows.slice(0, -1).map(([, , row], i) => {
    const link = versionLink(row);
    assert.ok(link, `row ${i + 1} needs a stable version link, not an rc`);
    const [, href, rowVersion, suffix] = link;
    const date = row.match(/<time datetime="(\d{4}-\d{2}-\d{2})">\1<\/time>/)?.[1];
    assert.ok(date, `row ${i + 1} needs an ISO date`);
    assert.equal(new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10), date);
    assert.equal(href, `https://github.com/iJaack/evalanche/releases/tag/${rowVersion}`);
    assert.equal(suffix, ' release notes on GitHub');
    return `${rowVersion} ${date}`;
  });
  const [, attributes, range] = rows.at(-1);
  const [oldestVersion, oldestDate] = grouped.at(-1).split(' ');
  const [newestVersion, newestDate] = grouped[0].split(' ');
  assert.match(attributes, /class="ev-ledger-row ev-ledger-group"/);
  assert.doesNotMatch(range, /<(?:a|th)\b/);
  assert.equal((range.match(/<td\b/g) ?? []).length, 1);
  assert.match(range, /^\s*<td colspan="3" role="cell">/);
  const time = (date) => `<time datetime="${date}">${date}</time>`;
  const spans = [...range.matchAll(/<span class="([^"]+)">(.*?)<\/span>/gs)];
  assert.deepEqual(spans.map(([, cls, text]) => [cls, text]), [
    ['ev-ledger-version', `${oldestVersion} – ${newestVersion}`],
    ['ev-ledger-date', `${time(oldestDate)} – ${time(newestDate)}`],
    ['ev-ledger-note', `${grouped.length} versions, no release notes published.`],
  ]);
  assert.match(rule('.ev-ledger-group .ev-ledger-version'), /color:\s*var\(--jk-ink-2\)/);
  // The range covers the supplied npm snapshot, not every possible semver between its endpoints.
  actual.push(...grouped);
  for (let i = 1; i < actual.length; i++) {
    const [newer, later] = actual[i - 1].split(' ');
    const [older, earlier] = actual[i].split(' ');
    assert.ok(semverDescending(newer, older), `${newer} should precede ${older}`);
    assert.ok(later >= earlier, `${later} should precede ${earlier}`);
  }
  assert.deepEqual(actual, published);
});

test('US-3: the group row wraps between ranges, then stacks below 360px', () => {
  const summary = rule('.ev-ledger-group-summary');
  assert.match(summary, /display:\s*flex/);
  assert.match(summary, /flex-wrap:\s*wrap/);
  assert.match(summary, /align-items:\s*baseline/);
  assert.match(summary, /column-gap:\s*var\(--ev-ledger-gap\)/);
  assert.match(rule('.ev-ledger .ev-ledger-group > td'), /grid-column:\s*1 \/ -1/);
  for (const range of ['.ev-ledger-version', '.ev-ledger-date']) {
    assert.match(rule(`.ev-ledger-group ${range}`), /white-space:\s*nowrap/);
  }
  assert.doesNotMatch(`${summary}${rule('.ev-ledger-group .ev-ledger-note')}${rule('.ev-ledger-note')}`, /white-space:\s*nowrap/);
  const narrow = css.split('@media (width < 360px) {')[1] ?? '';
  assert.match(rule('.ev-ledger-group-summary', narrow), /flex-direction:\s*column/);
});

test('US-3: each ledger note is concise without ellipsis or CSS clamping', () => {
  for (const [i, [, , row]] of bodyRows(read('releases.html')).slice(0, -1).entries()) {
    const note = row.match(/<td class="ev-ledger-note"[^>]*>\s*<div>([^<]+)<\/div>\s*<\/td>/)?.[1];
    assert.ok(note?.trim(), `row ${i + 1} needs a note`);
    assert.ok([...note.trim()].length <= 90, `row ${i + 1} is over 90 characters: ${note}`);
    assert.doesNotMatch(note, /…|\.\.\.|&hellip;|&#(?:8230|x2026);/i);
    assert.doesNotMatch(note, /^(?:This (?:patch )?release\b|v\d+\.\d+\.\d+\s)/i);
  }
  assert.doesNotMatch(css, /(?:-webkit-)?line-clamp\s*:/i);
});

test('US-3: the v1.9.0 note explains what pm_withdraw does', () => {
  const row = bodyRows(read('releases.html')).find(([, , contents]) => versionLink(contents)?.[2] === 'v1.9.0');
  assert.ok(row);
  assert.match(row[2], /<div>Implemented pm_withdraw, so Evalanche can now withdraw Polygon USDC\.e<\/div>/);
});

test('US-3: the ledger has 12-cell columns, two-cell gaps and a distinct current marker', () => {
  assert.match(rule('.ev-ledger'), /--ev-cell-x:\s*0\.6rem/);
  assert.match(rule('.ev-ledger'), /calc\(12 \* var\(--ev-cell-x\)\)/);
  assert.match(rule('.ev-ledger'), /calc\(2 \* var\(--ev-cell-x\)\)/);
  assert.match(rule('.ev-ledger-row'), /height:\s*48px/);
  assert.match(rule('.ev-ledger-note > div'), /max-width:\s*68ch/);
  const current = rule('.ev-ledger-row.is-current .ev-ledger-version::before');
  assert.match(current, /width:\s*2px/);
  assert.match(current, /inset:\s*8px auto 8px -8px/);
  assert.doesNotMatch(rule('.ev-ledger-row.is-current .ev-ledger-version'), /padding-inline-start:/);
  assert.match(current, /background:\s*#9ecca3/);
  assert.match(rule('.ev-ledger-version a:hover'), /text-decoration-thickness:\s*2px/);
  assert.match(rule('.ev-ledger-version a:focus-visible'), /outline:\s*2px solid var\(--jk-accent-text\)/);
});

test('US-4: releases identifies its route, links home and reuses the shared shell', () => {
  const html = read('releases.html');
  const home = read('index.html');
  assert.match(html, /<title>Releases \u2014 Evalanche<\/title>/u);
  assert.match(html, /<h1 class="ev-section-title">Releases<\/h1>/);
  assert.match(html, /<a href="\/" class="ev-nav-home">← Evalanche<\/a>/);
  assert.match(html, /<a href="\/releases" class="ev-nav-link" aria-current="page">Releases<\/a>/);
  assert.doesNotMatch(home, /aria-current="page"/);
  assert.equal(html.match(/<link rel="stylesheet"[^>]*>/)?.[0], home.match(/<link rel="stylesheet"[^>]*>/)?.[0]);
  assert.equal(html.match(/<footer\b.*?<\/footer>/s)?.[0], home.match(/<footer\b.*?<\/footer>/s)?.[0]);
});

test('US-7: the website build emits the historical ledger and stamps the home pill', () => {
  const releaseFixture = '<title>Releases</title><p>Historic version v1.0.0</p>';
  withBuild(version, [...homeAssets, 'releases.html'], (output) => {
    assert.equal(stamp(pill(output('index.html')) ?? ''), `v${version}`);
    assert.equal(output('releases.html'), releaseFixture);
  }, { 'releases.html': releaseFixture });
});

test('US-5: the ledger stacks below 600px and keeps its table semantics', () => {
  const narrow = css.split('@media (width < 600px) {')[1] ?? '';
  assert.match(rule('.ev-ledger tr', narrow), /display:\s*grid/);
  assert.match(rule('.ev-ledger tr', narrow), /grid-template-columns:\s*minmax\(0, 1fr\) auto/);
  assert.match(rule('.ev-ledger-note', narrow), /grid-column:\s*1 \/ -1/);
  assert.match(rule('.ev-ledger-row.is-current .ev-ledger-version::before', narrow), /content:\s*none/);
  const current = rule('.ev-ledger-row.is-current::before', narrow);
  assert.match(current, /inset:\s*8px auto 8px -8px/);
  assert.match(current, /width:\s*2px/);
  assert.match(current, /background:\s*#9ecca3/);
  assert.doesNotMatch(rule('.ev-ledger-row.is-current .ev-ledger-note', narrow), /padding-inline-start:/);
  assert.match(rule(".ev-ledger th[scope='col']:last-child", narrow), /clip:\s*rect\(0, 0, 0, 0\)/);
  const html = read('releases.html');
  for (const [tag, role] of [
    ['table', 'table'], ['thead', 'rowgroup'], ['tbody', 'rowgroup'],
    ['tr', 'row'], ['th scope="col"', 'columnheader'], ['th scope="row"', 'rowheader'], ['td', 'cell'],
  ]) {
    const elements = html.match(new RegExp(`<${tag}(?=[\\s>])[^>]*>`, 'g')) ?? [];
    assert.ok(elements.length, `missing ${tag} tags`);
    for (const element of elements) assert.ok(element.includes(` role="${role}"`), element);
  }
});

test('US-6: the alignment grid has no decorative background or DOM layer', () => {
  assert.doesNotMatch(css, /gradient\(|repeating-|background-size\s*:/i);
  for (const name of ['index.html', 'releases.html']) {
    assert.doesNotMatch(read(name), /(?:class|id)="[^"]*\bev-(?:grid-overlay|grid-probe|grid-debug)\b/i);
  }
});
