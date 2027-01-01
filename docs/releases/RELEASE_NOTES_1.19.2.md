# Evalanche v1.19.2 — Reliable npm 10 clean installs

## Highlights

- Run npm ci on npm 10 after installing Evalanche from the registry.
- Keep development tools and platform-specific build binaries out of the published shrinkwrap.
- Align viem with ws 8.23.4 and test clean installs through a local registry fixture.

## Install

```sh
npm install evalanche@1.19.2
```

## Compatibility

Update the dependency with npm install before running npm ci on an existing lockfile. Wallet and signer APIs are unchanged.
