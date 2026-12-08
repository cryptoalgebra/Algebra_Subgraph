/* eslint-disable prefer-const */
import { ZERO_BD, ZERO_BI, ONE_BI } from './constants'
import {
  AlgebraHourData,
  Factory,
  Pool,
  Token,
  TokenHourData,
  Bundle,
  PoolHourData
} from '../types/schema'
import { FACTORY_ADDRESS } from './chain'
import { ethereum } from '@graphprotocol/graph-ts'

// Tip-focused: keep ≤35-day rolling hourly ring only (35 * 24 = 840).
// Unbounded day series (AlgebraDayData / PoolDayData / TokenDayData) are not written —
// Option B seeds those into Redis from legacy and forward-fills via API.
const HOUR_RING_SIZE: i32 = 840

/**
 * Tracks global aggregate data over hour windows (35-day ring buffer)
 * @param event
 */
export function updateAlgebraHourData(event: ethereum.Event): AlgebraHourData {
  let algebra = Factory.load(FACTORY_ADDRESS)!
  let timestamp = event.block.timestamp.toI32()
  let hourID = timestamp / 3600 // rounded
  let hourStartTimestamp = hourID * 3600
  let slot = hourID % HOUR_RING_SIZE
  let algebraHourData = AlgebraHourData.load(slot.toString())
  if (algebraHourData === null || algebraHourData.date != hourStartTimestamp) {
    if (algebraHourData === null) {
      algebraHourData = new AlgebraHourData(slot.toString())
    }
    algebraHourData.date = hourStartTimestamp
    algebraHourData.volumeMatic = ZERO_BD
    algebraHourData.volumeUSD = ZERO_BD
    algebraHourData.volumeUSDUntracked = ZERO_BD
    algebraHourData.feesUSD = ZERO_BD
  }
  algebraHourData.tvlUSD = algebra.totalValueLockedUSD
  algebraHourData.txCount = algebra.txCount
  algebraHourData.save()
  return algebraHourData as AlgebraHourData
}

export function updatePoolHourData(event: ethereum.Event): PoolHourData {
  let timestamp = event.block.timestamp.toI32()
  let hourIndex = timestamp / 3600
  let hourStartUnix = hourIndex * 3600
  let slot = hourIndex % HOUR_RING_SIZE
  let hourPoolID = event.address
    .toHexString()
    .concat('-')
    .concat(slot.toString())
  let pool = Pool.load(event.address.toHexString())!
  let poolHourData = PoolHourData.load(hourPoolID)
  if (poolHourData === null || poolHourData.periodStartUnix != hourStartUnix) {
    if (poolHourData === null) {
      poolHourData = new PoolHourData(hourPoolID)
      poolHourData.pool = pool.id
    }
    poolHourData.periodStartUnix = hourStartUnix
    poolHourData.volumeToken0 = ZERO_BD
    poolHourData.volumeToken1 = ZERO_BD
    poolHourData.volumeUSD = ZERO_BD
    poolHourData.untrackedVolumeUSD = ZERO_BD
    poolHourData.txCount = ZERO_BI
    poolHourData.feesUSD = ZERO_BD
    poolHourData.open = pool.token0Price
    poolHourData.high = pool.token0Price
    poolHourData.low = pool.token0Price
  }

  if (pool.token0Price.gt(poolHourData.high)) {
    poolHourData.high = pool.token0Price
  }
  if (pool.token0Price.lt(poolHourData.low)) {
    poolHourData.low = pool.token0Price
  }

  poolHourData.liquidity = pool.liquidity
  poolHourData.sqrtPrice = pool.sqrtPrice
  poolHourData.token0Price = pool.token0Price
  poolHourData.token1Price = pool.token1Price
  poolHourData.close = pool.token0Price
  poolHourData.tick = pool.tick
  poolHourData.tvlUSD = pool.totalValueLockedUSD
  poolHourData.txCount = poolHourData.txCount.plus(ONE_BI)
  poolHourData.save()

  return poolHourData as PoolHourData
}

export function updateTokenHourData(token: Token, event: ethereum.Event): TokenHourData {
  let bundle = Bundle.load('1')!
  let timestamp = event.block.timestamp.toI32()
  let hourIndex = timestamp / 3600
  let hourStartUnix = hourIndex * 3600
  let slot = hourIndex % HOUR_RING_SIZE
  let tokenHourID = token.id
    .toString()
    .concat('-')
    .concat(slot.toString())
  let tokenHourData = TokenHourData.load(tokenHourID)
  let tokenPrice = token.derivedMatic.times(bundle.maticPriceUSD)

  if (tokenHourData === null || tokenHourData.periodStartUnix != hourStartUnix) {
    if (tokenHourData === null) {
      tokenHourData = new TokenHourData(tokenHourID)
      tokenHourData.token = token.id
    }
    tokenHourData.periodStartUnix = hourStartUnix
    tokenHourData.volume = ZERO_BD
    tokenHourData.volumeUSD = ZERO_BD
    tokenHourData.untrackedVolumeUSD = ZERO_BD
    tokenHourData.feesUSD = ZERO_BD
    tokenHourData.open = tokenPrice
    tokenHourData.high = tokenPrice
    tokenHourData.low = tokenPrice
    tokenHourData.close = tokenPrice
  }

  if (tokenPrice.gt(tokenHourData.high)) {
    tokenHourData.high = tokenPrice
  }
  if (tokenPrice.lt(tokenHourData.low)) {
    tokenHourData.low = tokenPrice
  }

  tokenHourData.close = tokenPrice
  tokenHourData.priceUSD = tokenPrice
  tokenHourData.totalValueLocked = token.totalValueLocked
  tokenHourData.totalValueLockedUSD = token.totalValueLockedUSD
  tokenHourData.save()

  return tokenHourData as TokenHourData
}
