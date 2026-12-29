# Evalanche v1.19.0 — x402 V2 payments for buyers and sellers

## Highlights

- Pay an x402 V2 seller or accept a payment from an x402 V2 client with the EVM exact scheme and EIP-3009. Sellers can select `UltravioletaFacilitatorClient`.
- Reserve payment challenges before settlement and reject invalid amounts, chain IDs and resource URLs.
- Run authenticated agent tasks with the A2A 1.0 JSON-RPC server and client.
- Use optional eERC private payments on Avalanche and get corrected P-Chain and X-Chain balances and cross-chain transfers.

## Install

```sh
npm install evalanche@1.19.0
```

## Choosing a payment format

Set `x402V2` on each buyer request or seller endpoint. Buyers specify the token, domain, network, recipient and spending cap. Sellers verify and settle before delivering the response. The SDK keeps the existing Evalanche protocol as the default. The MCP payment tool still uses that format. There is no automatic fallback or x402 V1 support.

The [buyer and seller guide](https://github.com/iJaack/evalanche/blob/v1.19.0/docs/x402-v2.md) includes a Fuji example. On Fuji, the official x402 client paid an Evalanche seller [0.01 test USDC](https://testnet.avascan.info/tx/0xc016eb32db8db07c4c632ceaa318243c64d50176add68252fa67dae08739aad8) through Ultravioleta. The service delivered one response. If a settlement response is lost, check the transfer before authorizing another payment. Duplicate tracking is local to each host.

## Compatibility

No APIs were removed. The Node.js minimum remains 20. Invalid endpoint prices now fail at registration. Simulation uses the agent address as the sender. Fuji uses the Avalanche public RPC by default.

The [A2A guide](https://github.com/iJaack/evalanche/blob/v1.19.0/docs/a2a.md) covers task authorization and limits. [eERC](https://github.com/iJaack/evalanche/blob/v1.19.0/docs/eerc.md) requires the optional `@avalabs/eerc-sdk` peer and a local key. It supports Avalanche C-Chain and Fuji.

<details>
<summary>Changes since v1.18.1, including website and build updates</summary>

- `473856e` Add an opt-in Ultravioleta facilitator for x402 V2
- `a4861e9` Add opt-in x402 V2 exact EVM payments for buyers and sellers
- `ef5f38d` fix: read spaced var() and cover shipped design bundles
- `854108d` ci: check the design automatically
- `5d301d7` fix(website): wrap the social card slogan
- `a8a7dde` feat: Pattern 29 favicon family (Sedici per sedici) (#58)
- `ffe9865` fix(deps): restore ethers from npm (#59)
- `9a1848d` test(signer): make shutdown response assertion deterministic
- `3ca4efe` fix(deps): pin upstream ethers security patch
- `d8653e5` fix(x402): reject invalid prices at endpoint registration
- `e1f7057` fix(x402): reserve challenges and validate payment bindings
- `6d2340e` test: reproduce x402 validation and nonce regressions
- `d7b60a0` fix(deps): patch ws override for production audits
- `4f237f1` test(signer): make CLMM deadline boundaries deterministic
- `4bb8f6b` Use approved v1.18.0 home and social-card copy
- `279243d` Keep grouped release ranges intact across the ledger
- `5403bb4` Stamp homepage and social versions and explain v1.18.0
- `53d82df` Group unannotated releases and shorten ledger summaries
- `025f8f5` Stack the release ledger below 600px and align its current marker
- `1704dbc` Stack the release ledger at narrow widths without drawing the grid
- `3fa041e` Add the published release ledger and build route
- `fc7155e` Link the shipping version to releases and stamp it at build time
- `f1d371c` ci(flock): fetch the snapshot over HTTPS with a CA bundle from a throwaway stage
- `70ea439` ci(flock): build the helper from the 10 Nov 2026 Ubuntu snapshot
- `1efb675` fix(eerc): stop the shared prover only when the last client closes
- `e6f242b` fix(eerc): check the spending policy on signed eERC calldata
- `5ce10ec` fix(avalanche): Fuji RPC, P/X balances and cross-chain transfers
- `2f48cbd` feat(eerc): private payments with eERC on Avalanche
- `262b2b3` fix(interop): check result size while serializing skill output
- `a5f1c43` fix(interop): cap A2ASkillError messages at 500 characters
- `3afdb84` fix(interop): reject non-JSON skill data
- `521bc66` fix(interop): bound A2A task result size
- `5270794` fix(interop): cap A2A limits at the timer maximum and wrap client transport errors
- `c55937a` fix(interop): keep referenceTaskIds and extensions on A2A messages
- `7e0949f` fix(interop): A2A client waits past the server task deadline
- `25227ab` build: raise the npm tarball cap to 1,100,000 bytes
- `afca095` fix(interop): address A2A review findings
- `121f7b6` feat(interop): A2A 1.0 server and client with verified credentials
- `d3e1325` Remove the three window-control dots from the code preview
- `2785f35` Forma v2: evalanche website (warm dark, flat surfaces, no glow)

</details>
