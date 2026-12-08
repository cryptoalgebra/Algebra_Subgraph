#!/usr/bin/env node
/**
 * Option B tip-focused parity: compare a deployed tip subgraph version against
 * live legacy analytics + farming. Tip entities only (pools/TVL/farming/positions).
 * Does NOT require day-series parity (Redis-owned under Option B).
 *
 * Usage:
 *   TIP_HEVM_URL=…/kittenswap-hyperevm/<tag>/gn \
 *   TIP_RH_URL=…/kittenswap-robinhood/<tag>/gn \
 *   node scripts/verify-tip-parity.mjs
 *
 * Optional:
 *   TVL_TOLERANCE_PCT=5   (default 5) soft-compare factory TVL
 *   SKIP_RH=1             skip Robinhood checks
 *
 * Gate: do NOT retag prod / cut over consumers until this exits 0.
 */

const KITTEN_BASE =
  "https://api.goldsky.com/api/public/project_cmcxkn8h7pwwc01x30a5e6t39/subgraphs";
const RH_OLD_BASE =
  "https://api.goldsky.com/api/public/project_cmtligog3luwl01y36sh55iex/subgraphs";

const LEGACY = {
  hevmAnalytics: `${KITTEN_BASE}/cl-analytics-prod/v1.0.2/gn`,
  hevmFarming: `${KITTEN_BASE}/farming-prod/v1.0.0/gn`,
  rhAnalytics: `${RH_OLD_BASE}/analytics/v1.0.0/gn`,
  rhFarming: `${RH_OLD_BASE}/farming/v1.0.0/gn`,
};

const TIP_HEVM_URL = process.env.TIP_HEVM_URL || "";
const TIP_RH_URL = process.env.TIP_RH_URL || "";
const SKIP_RH = process.env.SKIP_RH === "1";
const TVL_TOLERANCE_PCT = Number(process.env.TVL_TOLERANCE_PCT || "5");

async function gql(url, query, variables = {}) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ query, variables }),
  });
  const json = await res.json();
  if (json.errors) {
    throw new Error(`GraphQL error from ${url}: ${JSON.stringify(json.errors)}`);
  }
  return json.data;
}

async function countAll(url, entity, where = "") {
  let lastId = "";
  let total = 0;
  const wherePrefix = where ? `${where}, ` : "";
  while (true) {
    const q = `{ ${entity}(first: 1000, orderBy: id, orderDirection: asc, where: { ${wherePrefix}id_gt: "${lastId}" }) { id } }`;
    const data = await gql(url, q);
    const rows = data[entity];
    total += rows.length;
    if (rows.length < 1000) break;
    lastId = rows[rows.length - 1].id;
  }
  return total;
}

function pctDiff(a, b) {
  const na = Number(a);
  const nb = Number(b);
  if (na === 0 && nb === 0) return 0;
  return (Math.abs(na - nb) / Math.max(Math.abs(na), Math.abs(nb), 1e-18)) * 100;
}

async function meta(url) {
  const { _meta } = await gql(url, `{ _meta { block { number } hasIndexingErrors } }`);
  return _meta;
}

async function compareChain({
  label,
  legacyAnalytics,
  legacyFarming,
  tipUrl,
  lagTol,
}) {
  console.log(`\n=== ${label} tip vs legacy ===`);
  console.log(`  tip:     ${tipUrl}`);
  console.log(`  legacy:  ${legacyAnalytics}`);
  console.log(`  farming: ${legacyFarming}`);

  let failures = 0;
  const check = (name, ok, detail) => {
    console.log(`  [${ok ? "PASS" : "FAIL"}] ${name}: ${detail}`);
    if (!ok) failures++;
  };

  const [legacyMeta, tipMeta] = await Promise.all([meta(legacyAnalytics), meta(tipUrl)]);
  const lag = legacyMeta.block.number - tipMeta.block.number;
  check(
    "Tip synced near legacy tip",
    !tipMeta.hasIndexingErrors && lag <= lagTol && lag >= -lagTol,
    `legacy=${legacyMeta.block.number} tip=${tipMeta.block.number} lag=${lag} tol=${lagTol} errors=${tipMeta.hasIndexingErrors}`
  );

  const factoryQ = `{
    factories { poolCount txCount totalVolumeUSD totalFeesUSD totalValueLockedUSD }
    bundles { maticPriceUSD }
  }`;
  const [oldCore, tipCore] = await Promise.all([
    gql(legacyAnalytics, factoryQ),
    gql(tipUrl, factoryQ),
  ]);
  const of = oldCore.factories[0];
  const tf = tipCore.factories[0];

  check("Factory.poolCount", of.poolCount === tf.poolCount, `legacy=${of.poolCount} tip=${tf.poolCount}`);
  check(
    "Bundle.maticPriceUSD",
    pctDiff(oldCore.bundles[0].maticPriceUSD, tipCore.bundles[0].maticPriceUSD) < 0.5,
    `legacy=$${Number(oldCore.bundles[0].maticPriceUSD).toFixed(4)} tip=$${Number(tipCore.bundles[0].maticPriceUSD).toFixed(4)}`
  );
  // Soft TVL — eth_call bootstrap / event-delta may diverge slightly from full-history legacy
  check(
    `Factory.totalValueLockedUSD (≤${TVL_TOLERANCE_PCT}%)`,
    pctDiff(of.totalValueLockedUSD, tf.totalValueLockedUSD) <= TVL_TOLERANCE_PCT,
    `legacy=$${Number(of.totalValueLockedUSD).toFixed(0)} tip=$${Number(tf.totalValueLockedUSD).toFixed(0)} diff=${pctDiff(of.totalValueLockedUSD, tf.totalValueLockedUSD).toFixed(3)}%`
  );
  console.log(
    `  [INFO] cumulative volume/fees are not hard gates for tip bootstrap (legacy has full history): volume legacy=$${Number(of.totalVolumeUSD).toFixed(0)} tip=$${Number(tf.totalVolumeUSD).toFixed(0)}`
  );

  const topPoolsQ = `{
    pools(first: 10, orderBy: totalValueLockedUSD, orderDirection: desc) {
      id tick liquidity sqrtPrice totalValueLockedUSD token0Price token1Price
    }
  }`;
  const [oldPools, tipPools] = await Promise.all([
    gql(legacyAnalytics, topPoolsQ),
    gql(tipUrl, topPoolsQ),
  ]);
  const tipById = new Map(tipPools.pools.map((p) => [p.id, p]));
  let poolMismatches = 0;
  for (const p of oldPools.pools) {
    const t = tipById.get(p.id);
    if (!t) {
      poolMismatches++;
      console.log(`  [FAIL] missing tip pool ${p.id}`);
      continue;
    }
    const tickOk = String(p.tick) === String(t.tick);
    const liqOk = String(p.liquidity) === String(t.liquidity);
    const tvlOk = pctDiff(p.totalValueLockedUSD, t.totalValueLockedUSD) <= TVL_TOLERANCE_PCT;
    if (!tickOk || !liqOk || !tvlOk) {
      poolMismatches++;
      console.log(
        `  [FAIL] pool ${p.id}: tick ${p.tick}/${t.tick} liq ${p.liquidity}/${t.liquidity} tvlDiff=${pctDiff(p.totalValueLockedUSD, t.totalValueLockedUSD).toFixed(3)}%`
      );
    }
  }
  check(
    `Top-10 pools tip/liquidity/TVL`,
    poolMismatches === 0,
    `mismatches=${poolMismatches}`
  );

  const [oldPos, tipPos] = await Promise.all([
    countAll(legacyAnalytics, "positions", 'liquidity_gt: "0"'),
    countAll(tipUrl, "positions", 'liquidity_gt: "0"'),
  ]);
  check("Active positions (liq > 0)", Math.abs(oldPos - tipPos) <= 5, `legacy=${oldPos} tip=${tipPos}`);

  const [oldFarm, tipFarm, oldDeps, tipDeps, oldRewards, tipRewards] = await Promise.all([
    countAll(legacyFarming, "eternalFarmings"),
    countAll(tipUrl, "eternalFarmings"),
    countAll(legacyFarming, "deposits", 'liquidity_gt: "0"'),
    countAll(tipUrl, "deposits", 'liquidity_gt: "0"'),
    countAll(legacyFarming, "rewards", 'amount_gt: "0"'),
    countAll(tipUrl, "rewards", 'amount_gt: "0"'),
  ]);
  check("EternalFarmings", oldFarm === tipFarm, `legacy=${oldFarm} tip=${tipFarm}`);
  check("Active deposits (liq > 0)", Math.abs(oldDeps - tipDeps) <= 5, `legacy=${oldDeps} tip=${tipDeps}`);
  check("Active rewards (amt > 0)", Math.abs(oldRewards - tipRewards) <= 5, `legacy=${oldRewards} tip=${tipRewards}`);

  const recent = await gql(
    tipUrl,
    `{
      swaps(first: 3, orderBy: timestamp, orderDirection: desc) { id }
      mints(first: 3, orderBy: timestamp, orderDirection: desc) { id }
      burns(first: 3, orderBy: timestamp, orderDirection: desc) { id }
      poolHourDatas(first: 1, orderBy: periodStartUnix, orderDirection: desc) { id periodStartUnix }
    }`
  );
  check(
    "Recent tx rings + hour ring readable",
    recent.swaps.length + recent.mints.length + recent.burns.length > 0,
    `swaps=${recent.swaps.length} mints=${recent.mints.length} burns=${recent.burns.length} hourSample=${recent.poolHourDatas[0]?.id || "none"}`
  );

  // Explicit non-gate: day entities must not be required
  console.log("  [INFO] Skipping day-series parity (AlgebraDay/PoolDay/TokenDay → Redis under Option B)");

  return failures;
}

async function main() {
  if (!TIP_HEVM_URL) {
    console.error("TIP_HEVM_URL is required (deployed tip version URL, not prod until gated).");
    console.error("Example: TIP_HEVM_URL=https://…/kittenswap-hyperevm/v4.0.0-tip/gn node scripts/verify-tip-parity.mjs");
    process.exit(2);
  }

  console.log("Option B tip ↔ legacy parity (do not retag prod on failure)");
  console.log(`TVL soft tolerance: ${TVL_TOLERANCE_PCT}%`);

  let failures = 0;
  failures += await compareChain({
    label: "HyperEVM",
    legacyAnalytics: LEGACY.hevmAnalytics,
    legacyFarming: LEGACY.hevmFarming,
    tipUrl: TIP_HEVM_URL,
    lagTol: 25,
  });

  if (!SKIP_RH) {
    if (!TIP_RH_URL) {
      console.error("TIP_RH_URL required unless SKIP_RH=1");
      process.exit(2);
    }
    failures += await compareChain({
      label: "Robinhood",
      legacyAnalytics: LEGACY.rhAnalytics,
      legacyFarming: LEGACY.rhFarming,
      tipUrl: TIP_RH_URL,
      lagTol: 80,
    });
  }

  if (failures > 0) {
    console.error(`\n❌ ${failures} tip parity check(s) FAILED. Do NOT retag prod or cut over.`);
    process.exit(1);
  }
  console.log("\n✅ Tip tip-entity parity passed vs live legacy. Safe to consider cutover after Redis seed gate.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
