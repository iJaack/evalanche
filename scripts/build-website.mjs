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
  'social-card.svg',
];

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
  if (file.endsWith('.html')) {
    const html = readFileSync(from, 'utf8').replace(
      /(<span data-ev-version>)[^<]*(<\/span>)/g,
      (_match, open, close) => `${open}v${version}${close}`,
    );
    writeFileSync(to, html);
  } else {
    cpSync(from, to);
  }
}

console.log(JSON.stringify({
  sourceDir,
  outputDir,
  files,
}, null, 2));
