# Evalanche v1.18.1 — security fix for spending limits on `send()`

This patch contains one fix and two dependency security updates on top of 1.18.0. Upgrade if you call `agent.send()` with a spending policy.

## Highlights

- Fix `send()` so that it checks the spending policy in wei. Whole AVAX amounts could pass any limit, and decimal amounts always failed.
- Update `ws` to 8.23.1, which fixes a memory-exhaustion denial of service, and require `ethers` 6.18.0 or newer.

## Install

```sh
npm install evalanche@1.18.1
```

## What was wrong

`send()` takes its `value` in AVAX, but passed that number to the policy engine, which works in wei. With `maxPerTransaction` set to 0.1 AVAX, a `value` of `"5"` was checked as 5 wei and sent 5 AVAX. The amount being sent was also miscounted against `maxPerHour` and `maxPerDay`. A decimal `value` such as `"0.1"` threw an error before anything was signed.

`send()` now converts the amount to wei before the policy check and the optional simulation. `call()`, `authorizeTransaction()` and the external signer were not affected.

## Compatibility changes

There are no API changes. A whole-AVAX transfer above a configured limit, which 1.18.0 sent, is now refused. If you use the shipped `security-overrides.json`, copy the new version into your application.
