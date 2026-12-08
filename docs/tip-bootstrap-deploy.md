# Tip-focused subgraph — bootstrap / deploy notes (Option B)

**Status:** prepared only — **do not Goldsky deploy or retag `prod`** until the coordinator explicitly starts `tip-bootstrap-deploy`.

Related handlers: tip-focused `subgraphs/analytics` (HyperEVM) + `subgraphs/robinhood` (RH). Day series live in Redis (seeded from legacy); this subgraph keeps tip state + ≤35d hour ring + tx rings + farming.

---

## What this version indexes

| Keep | Drop |
|------|------|
| Factory / Bundle / Token / Pool / Plugin / CommunityVault | Unbounded `AlgebraDayData` / `PoolDayData` / `TokenDayData` writes |
| Tick (pruned) / Position (liq > 0) | Forever hour IDs (already ringed) |
| EternalFarming / Deposit / Reward (+ RH buffer entities) | |
| PoolTxRing + recent Swap / Mint / Burn | |
| **35d hour ring** (`HOUR_RING_SIZE = 840`) | |

---

## Local prepare / build (before deploy)

```bash
# HyperEVM tip package lives under subgraphs/analytics
yarn prepare-network kitten-hyperevm
cd subgraphs/analytics && yarn codegen && yarn build

# Robinhood tip package lives under subgraphs/robinhood
# (config/kitten-robinhood/{chain.ts,config.json})
yarn prepare-network kitten-robinhood
cd subgraphs/robinhood && yarn codegen && yarn build
```

`subgraphs/*/src/utils/chain.ts` is gitignored — generated from `config/<network>/chain.ts`.

---

## Preferred deploy path (hours-scale, not week-scale)

### Option 1 — Near-tip `startBlock` + eth_call bootstrap (preferred for Option B)

1. Pick a recent HEVM / RH block near tip (or slightly behind tip for safety).
2. Raise Factory / NPM / EternalFarming `startBlock` in network config / rendered `subgraph.yaml` to that block (today HEVM is `11022142`, RH `54162498` — genesis-style; **do not keep those for tip-only**).
3. On `Pool` discovery (`handlePoolCreated` / `handleCustomPoolCreated`), **bootstrap tip fields via eth_call** before relying on event deltas:
   - `liquidity()` → `pool.liquidity`
   - `globalState()` → `sqrtPrice`, `tick`, fee-related fields as available
   - Token balances: prefer `balanceOf` on both tokens **or** a single `getReserves()` **only at discovery** (not per Swap) to seed `totalValueLockedToken0/1`
   - Then continue with existing event-delta TVL (`applyPoolTvlAmounts`) forward-only
4. Soft-compare factory / top-pool TVL vs live legacy after sync (see parity script). Hold cutover if outside tolerance.
5. Deploy a **new version tag** (e.g. `v4.0.0-tip`) under `kittenswap-hyperevm` / `kittenswap-robinhood`. **Do not move `prod` until parity passes.**

### Option 2 — Graft from a tip-synced snapshot

If a tip-synced lean snapshot exists later, graft tip entity state and forward-index. **Do not wait** on abandoned paused `v3.0.1` history (~11% HEVM / ~75% RH at pause).

---

## Suggested Goldsky version tags (when coordinator says deploy)

| Subgraph | New tag (example) | Retag `prod`? |
|----------|-------------------|---------------|
| `kittenswap-hyperevm` | `v4.0.0-tip` (or similar) | **No** until tip parity + Redis seed soak |
| `kittenswap-robinhood` | `v4.0.0-tip` | **No** until same |
| `vekitten-hyperevm` | unchanged | already tip |

Legacy stay live until cutover: HEVM `cl-analytics-prod/v1.0.2` + `farming-prod/v1.0.0`; RH `analytics/v1.0.0` (+ farming).

---

## Pre-cutover gate (required)

Before any consumer URL / `prod` retag:

1. Tip version **synced to tip** (lag within chain tolerance).
2. Run tip-vs-legacy parity (pools / TVL / farming / positions / ticks) — see `scripts/verify-tip-parity.mjs` + checklist below.
3. Redis day (+ ~35d hour) seed checksum complete (separate Option B todo).
4. Only then consider pointing api-v2 / UI at tip and retagging `prod`.

### Parity checklist (tip entities only)

- [ ] `_meta.block` lag OK vs legacy analytics on same chain
- [ ] `Factory.poolCount` equal
- [ ] `Bundle.maticPriceUSD` within ~0.5%
- [ ] Soft TVL: factory + sample top pools within agreed tolerance (bootstrap may differ slightly from event-history TVL)
- [ ] Active `positions` (liq > 0) count within small delta
- [ ] `eternalFarmings` / active `deposits` / positive `rewards` within small delta (vs `farming-prod` / RH farming)
- [ ] Sample pool `tick` / `liquidity` / `sqrtPrice` match legacy tip
- [ ] Recent `swaps` / `mints` / `burns` ring non-empty after tip activity
- [ ] **Do not** require day-series parity — days are Redis-owned under Option B

```bash
# After tip version is deployed (not prod):
TIP_HEVM_URL='https://api.goldsky.com/api/public/project_…/subgraphs/kittenswap-hyperevm/v4.0.0-tip/gn' \
TIP_RH_URL='https://api.goldsky.com/api/public/project_…/subgraphs/kittenswap-robinhood/v4.0.0-tip/gn' \
node scripts/verify-tip-parity.mjs
```
