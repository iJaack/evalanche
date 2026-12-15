# Evalanche Website

This directory contains the standalone static site deployed to [evalanche.xyz](https://evalanche.xyz).

It is intentionally separate from the npm package:

- the npm package only publishes `dist/` and `skill/`
- this website is deployed through Vercel from the repo, but only publishes the static assets from `website/`
- changes here do not affect the package entrypoints or release tarball

Git-based deploys are orchestrated from the repo root:

- [vercel.json](/Users/jaack/Desktop/Github/evalanche/vercel.json) points Vercel at a dedicated static output directory
- [build-website.mjs](/Users/jaack/Desktop/Github/evalanche/scripts/build-website.mjs) copies the website assets into that output directory
- the npm package still only publishes `dist/` and `skill/`

## Files

- `index.html` — landing page
- `releases.html` — published npm versions, newest first
- `evalanche.css` — site styles
- `favicon.svg` — browser icon
- `favicon-32.png` — 32×32 browser icon
- `apple-touch-icon.png` — 180×180 Apple touch icon
- `social-card.svg` — social preview image
- `vercel.json` — static-site deploy settings

## Updating the release log

When a stable npm version is published, prepend its row in `releases.html` using the UTC publish date and the release notes. Move the `is-current` class and label to the new row. Update the version/date expectations in `releases.test.mjs` and the literal shipping version in `index.html` so the source site works without a build.

The build stamps the marked home version from `package.json`. The ledger is published history and is copied unchanged. The website tests detect source drift without blocking the static build itself.

## Deploy

The `evalanche-xyz` Vercel project deploys from the repo root and uses `scripts/build-website.mjs` to emit `website-dist/` from the files in this directory.
