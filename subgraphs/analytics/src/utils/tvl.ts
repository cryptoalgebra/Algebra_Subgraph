import { BigDecimal } from '@graphprotocol/graph-ts'
import { Bundle, Factory, Pool, Token } from '../types/schema'
import { ZERO_BI } from './constants'

/**
 * Apply a signed pool-balance delta to pool/factory/token TVL without eth_call.
 * amount0/amount1 are changes to the pool's token balances (Swap amounts are already
 * signed; Mint positive; Burn/Collect negative). Community-fee portions that leave
 * the pool on swaps should be subtracted by the caller.
 */
export function applyPoolTvlAmounts(
  pool: Pool,
  factory: Factory,
  token0: Token,
  token1: Token,
  bundle: Bundle,
  amount0: BigDecimal,
  amount1: BigDecimal
): void {
  let oldPoolTvlMatic = pool.totalValueLockedMatic
  let oldPoolT0 = pool.totalValueLockedToken0
  let oldPoolT1 = pool.totalValueLockedToken1

  pool.totalValueLockedToken0 = pool.totalValueLockedToken0.plus(amount0)
  pool.totalValueLockedToken1 = pool.totalValueLockedToken1.plus(amount1)
  pool.totalValueLockedMatic = pool.totalValueLockedToken0
    .times(token0.derivedMatic)
    .plus(pool.totalValueLockedToken1.times(token1.derivedMatic))
  pool.totalValueLockedUSD = pool.totalValueLockedMatic.times(bundle.maticPriceUSD)

  factory.totalValueLockedMatic = factory.totalValueLockedMatic.minus(oldPoolTvlMatic).plus(pool.totalValueLockedMatic)
  factory.totalValueLockedUSD = factory.totalValueLockedMatic.times(bundle.maticPriceUSD)

  token0.totalValueLocked = token0.totalValueLocked.minus(oldPoolT0).plus(pool.totalValueLockedToken0)
  token1.totalValueLocked = token1.totalValueLocked.minus(oldPoolT1).plus(pool.totalValueLockedToken1)
  token0.totalValueLockedUSD = token0.totalValueLocked.times(token0.derivedMatic).times(bundle.maticPriceUSD)
  token1.totalValueLockedUSD = token1.totalValueLocked.times(token1.derivedMatic).times(bundle.maticPriceUSD)
}

export function effectiveSwapFee(pool: Pool): BigDecimal {
  if (pool.overrideFee.gt(ZERO_BI)) {
    return pool.overrideFee.plus(pool.swapPluginFee).toBigDecimal()
  }
  return pool.fee.plus(pool.swapPluginFee).toBigDecimal()
}
