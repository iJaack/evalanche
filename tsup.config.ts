import { defineConfig, type Options } from 'tsup';

const common: Options = {
  target: 'node20',
  shims: true,
  // Only bundle Ethers itself. Its dependencies, including patched ws, stay external.
  noExternal: ['ethers'],
  external: ['@avalanche-sdk/client', '@avalanche-sdk/client/accounts', '@avalabs/avalanchejs'],
  esbuildOptions(options) {
    options.sourcesContent = false;
    options.minifyWhitespace = true;
    options.minifySyntax = true;
  },
};

export default defineConfig([
  {
    ...common,
    entry: ['src/index.ts'],
    format: ['cjs'],
    dts: true,
    sourcemap: true,
    splitting: false,
  },
  {
    ...common,
    entry: { index: 'scripts/sdk-entry.mjs' },
    format: ['esm'],
    external: ['./index.js'],
    sourcemap: true,
  },
  {
    ...common,
    entry: { 'mcp/cli': 'src/mcp/cli.ts', 'signer/cli': 'src/signer/cli.ts' },
    // Share Ethers and SDK modules across the CLIs to stay under the tarball cap.
    format: ['esm'],
    external: [
      '@avalanche-sdk/client',
      '@avalanche-sdk/client/accounts',
      '@avalabs/avalanchejs',
      '@avalabs/core-chains-sdk',
      '@avalabs/glacier-sdk',
      '@avalabs/hw-app-avalanche',
      '@ledgerhq/hw-transport',
      '@ledgerhq/hw-app-eth',
      '@ledgerhq/errors',
      '@metamask/eth-sig-util',
      'ledger-bitcoin',
    ],
    splitting: true,
  },
]);
