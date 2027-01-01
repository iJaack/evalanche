# Evalanche v1.19.1 — Patched WebSocket dependency and Node 20 installs

## Highlights

- Install Evalanche with ws 8.23.4 without adding npm overrides.
- Use strict engine checks on Node 20.19.2 and Node 22.
- Update esbuild to 0.28.2 and Vitest to 4.1.12.

## Install

```sh
npm install evalanche@1.19.1
```

## Compatibility

Evalanche now bundles Ethers 6.18.0 and resolves ws directly. Wallet and signing APIs are unchanged. Applications importing Ethers separately should declare it as a dependency and avoid relying on class identity across the two copies.

<details>
<summary>Included commits</summary>

- `2ff22cb` Bundle Ethers with external patched ws for ordinary npm installs
- `ae560e8` Support strict Node 20 consumer installs without relying on root overrides
- `fd88fc2` Patch ws and restore strict Node 20.19 installs for the SDK
- `3e0232b` Keep the packaged override recipe in sync
- `eb210d4` Update esbuild to 0.28.2 under tsup 8 for Node 20 builds
- `0706182` chore(deps): bump @vitest/mocker and vitest

</details>
