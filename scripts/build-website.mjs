import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..');
const sourceDir = path.join(repoRoot, 'website');
const outputDir = path.join(repoRoot, 'website-dist');
const { version } = JSON.parse(readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));

const files = [
  'index.html',
  'releases.html',
  'evalanche.css',
  'favicon.svg',
  'favicon-32.png',
  'apple-touch-icon.png',
  'social-card.svg',
];

function stampVersion(text) {
  // Match a semver token without consuming the code-title filename extension.
  return text.replace(/\bv\d+\.\d+\.\d+(?:-[\w-]+(?:\.[\w-]+)*?)?(?:\+[\w-]+(?:\.[\w-]+)*?)?(?=\.ts$|\s|$)/,
    () => `v${version}`);
}

if (!existsSync(sourceDir)) {
  console.error(`Missing website source directory: ${sourceDir}`);
  process.exit(1);
}

rmSync(outputDir, { recursive: true, force: true });
mkdirSync(outputDir, { recursive: true });

for (const file of files) {
  const from = path.join(sourceDir, file);
  if (!existsSync(from)) {
    console.error(`Missing website asset: ${from}`);
    process.exit(1);
  }
  const to = path.join(outputDir, file);
  if (file === 'index.html' || file === 'social-card.svg') {
    const markup = readFileSync(from, 'utf8')
      .replace(/(<(span|text)\s+data-ev-version(?:="")?(?=[\s>])[^>]*>)([^<]*)(<\/\2>)/g,
        (_match, open, _tag, text, close) => `${open}${stampVersion(text)}${close}`)
      .replace(/(<meta\s+data-ev-version\s+name="description"\s+content=")([^"]*)(")/g,
        (_match, open, text, close) => `${open}${stampVersion(text)}${close}`);
    writeFileSync(to, markup);
  } else {
    cpSync(from, to);
  }
}

console.log(JSON.stringify({
  sourceDir,
  outputDir,
  files,
}, null, 2));
