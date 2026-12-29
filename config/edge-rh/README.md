# Algebra edge on Robinhood

This branch targets the Analytics subgraph for Algebra revision `79e4d414` on Robinhood mainnet. Use the integral-v1.3 branch for older factories. Start a fresh index at Factory deployment block 149108426.

From the repository root with dependencies installed, run

```sh
yarn prepare-network edge-rh
node --test scripts/edge-fees.test.cjs
cd subgraphs/analytics
yarn codegen
yarn build
```

- Query by pool address or by sorted token addresses and `Pool.poolNonce` (BigInt). Replace queries for `Pool.deployer`. Only `PoolWithNonce` creates a pool entity. The NFPM event carries the pool address directly.
- `Tick.hasCustomFee` distinguishes a disabled override from a rate of zero. Crossing down applies `feeBelow` to subsequent steps, crossing up applies `feeAbove`. Removing a tick clears both rates.
- `Pool.fee` is the current rate. `Swap.fee` and `Pool.overrideFee` are initial rates in millionths. `Swap.feeAmountRaw` is reconstructed in base units of the token selected by `feeInToken0`. It uses the difference between observed amounts excluding plugin transfers and rounded liquidity deltas across active boundaries. Exact-output caps with output-side fees can introduce rounding differences. The community share is estimated on the aggregate if enabled. This deployment starts at zero.
- USD pricing assumes a WETH/USDG pool at pair nonce 0. Its CREATE2 address in chain.ts is a prediction. Check that the pool has a reliable price and liquidity before using USD metrics. Changing the reference requires reindexing.
- The Node tests exercise the mapping math with a simulated entity store. They do not run Graph Node.
