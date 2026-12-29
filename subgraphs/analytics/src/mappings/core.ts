/* eslint-disable prefer-const */
import {
  Bundle, 
  Burn,
  Factory,
  Mint, 
  Pool,
  SwapFeeCache, 
  Swap, 
  Tick, 
  PoolPosition, 
  Plugin, 
  Token, 
  PoolFeeData,
  AlgebraCommunityVault 
} from '../types/schema'
import { PluginConfig} from '../types/Factory/Pool'
import { Plugin as PluginABI } from '../types/templates/Pool/Plugin'
import { BigDecimal, BigInt, Address} from '@graphprotocol/graph-ts'
import {
  Burn as BurnEvent,
  Collect,
  Initialize,
  Fee as ChangeFee,
  Mint as MintEvent,
  Swap as SwapEvent,
  CommunityFee,
  CommunityVault,
  TickFees,
  TickSpacing,
  Plugin as PluginEvent,
  SwapFee,
  FeeMode,
  CommunityFeeTransfer
} from '../types/templates/Pool/Pool'
import { convertTokenToDecimal, loadTransaction, safeDiv } from '../utils'
import { ONE_BI, ZERO_BD, ZERO_BI, ZERO_ADDRESS, DYNAMIC_FEE_FLAG} from '../utils/constants'
import { FACTORY_ADDRESS } from '../utils/chain'
import { findEthPerToken, getEthPriceInUSD, getTrackedAmountUSD, priceToTokenPrices } from '../utils/pricing'
import {
  updatePoolDayData,
  updatePoolHourData,
  updateTokenDayData,
  updateTokenHourData,
  updateAlgebraDayData,
  updateAlgebraHourData,
  updateFeeHourData
} from '../utils/intervalUpdates'
import { updateBoundary, swapFeeRaw } from '../utils/tickFees'
import { createTick } from '../utils/tick'
import { CommunityVault as CommunityVaultTemplate } from '../types/templates'
import { AlgebraCommunityVault as AlgebraCommunityVaultContract } from '../types/templates/CommunityVault/AlgebraCommunityVault'

const COMMUNITY_FEE_DENOMINATOR = BigDecimal.fromString('1000')

function loadPoolPlugin(pool: Pool): Plugin | null {
  let pluginId = pool.plugin
  return pluginId === null ? null : Plugin.load(pluginId)
}

export function handleInitialize(event: Initialize): void {
  let pool = Pool.load(event.address.toHexString())!

  pool.sqrtPrice = event.params.price
  pool.tick = BigInt.fromI32(event.params.tick)
  let token0 = Token.load(pool.token0)!
  let token1 = Token.load(pool.token1)!

  let initialPrices = priceToTokenPrices(pool.sqrtPrice, token0, token1)
  pool.token0Price = initialPrices[0]
  pool.token1Price = initialPrices[1]
  pool.save()

  // update Matic price now that prices could have changed
  let bundle = Bundle.load('1')!
  bundle.maticPriceUSD = getEthPriceInUSD()
  bundle.save()
  updatePoolDayData(event)
  updatePoolHourData(event)
  // update token prices
  token0.derivedMatic = findEthPerToken(token0 as Token)
  token1.derivedMatic = findEthPerToken(token1 as Token)
  token0.save()
  token1.save()

}

export function handleMint(event: MintEvent): void {
  let bundle = Bundle.load('1')!
  let poolAddress = event.address.toHexString()
  let pool = Pool.load(poolAddress)!
  let factory = Factory.load(FACTORY_ADDRESS)!


  let token0 = Token.load(pool.token0)!
  let token1 = Token.load(pool.token1)!

  let amount0 = convertTokenToDecimal(event.params.amount0, token0.decimals)
  let amount1 = convertTokenToDecimal(event.params.amount1, token1.decimals)

  let amountUSD = amount0
    .times(token0.derivedMatic.times(bundle.maticPriceUSD))
    .plus(amount1.times(token1.derivedMatic.times(bundle.maticPriceUSD)))

  // reset tvl aggregates until new amounts calculated
  factory.totalValueLockedMatic = factory.totalValueLockedMatic.minus(pool.totalValueLockedMatic)

  // update globals
  factory.txCount = factory.txCount.plus(ONE_BI)

  // update token0 data
  token0.txCount = token0.txCount.plus(ONE_BI)
  token0.totalValueLocked = token0.totalValueLocked.plus(amount0)
  token0.totalValueLockedUSD = token0.totalValueLocked.times(token0.derivedMatic.times(bundle.maticPriceUSD))

  // update token1 data
  token1.txCount = token1.txCount.plus(ONE_BI)
  token1.totalValueLocked = token1.totalValueLocked.plus(amount1)
  token1.totalValueLockedUSD = token1.totalValueLocked.times(token1.derivedMatic.times(bundle.maticPriceUSD))

  // pool data
  pool.txCount = pool.txCount.plus(ONE_BI)

  // Pools liquidity tracks the currently active liquidity given pools current tick.
  // We only want to update it on mint if the new position includes the current tick.
  if (
    pool.tick !== null &&
    BigInt.fromI32(event.params.bottomTick).le(pool.tick as BigInt) &&
    BigInt.fromI32(event.params.topTick).gt(pool.tick as BigInt)
  ) {
    pool.liquidity = pool.liquidity.plus(event.params.liquidityAmount)
  }
  pool.totalValueLockedToken0 = pool.totalValueLockedToken0.plus(amount0)
  pool.totalValueLockedToken1 = pool.totalValueLockedToken1.plus(amount1)
  pool.totalValueLockedMatic = pool.totalValueLockedToken0
    .times(token0.derivedMatic)
    .plus(pool.totalValueLockedToken1.times(token1.derivedMatic))
  pool.totalValueLockedUSD = pool.totalValueLockedMatic.times(bundle.maticPriceUSD)

  // reset aggregates with new amounts
  factory.totalValueLockedMatic = factory.totalValueLockedMatic.plus(pool.totalValueLockedMatic)
  factory.totalValueLockedUSD = factory.totalValueLockedMatic.times(bundle.maticPriceUSD)

  let transaction = loadTransaction(event)
  let mint = new Mint(transaction.id.toString() + '#' + event.logIndex.toString())
  mint.transaction = transaction.id
  mint.timestamp = transaction.timestamp
  mint.pool = pool.id
  mint.token0 = pool.token0
  mint.token1 = pool.token1
  mint.owner = event.params.owner
  mint.sender = event.params.sender
  mint.origin = event.transaction.from
  mint.amount = event.params.liquidityAmount
  mint.amount0 = amount0
  mint.amount1 = amount1
  mint.amountUSD = amountUSD
  mint.tickLower = BigInt.fromI32(event.params.bottomTick)
  mint.tickUpper = BigInt.fromI32(event.params.topTick)
  mint.reserves0 = pool.totalValueLockedToken0
  mint.reserves1 = pool.totalValueLockedToken1
  mint.logIndex = event.logIndex
  pool.lastMintIndex = event.logIndex
  
  // tick entities
  let lowerTickIdx = event.params.bottomTick
  let upperTickIdx = event.params.topTick

  let lowerTickId = poolAddress + '#' + BigInt.fromI32(event.params.bottomTick).toString()
  let upperTickId = poolAddress + '#' + BigInt.fromI32(event.params.topTick).toString()

  let lowerTick = Tick.load(lowerTickId)
  let upperTick = Tick.load(upperTickId)

  if (lowerTick === null) {
    lowerTick = createTick(lowerTickId, lowerTickIdx, pool.id, event)
  }

  if (upperTick === null) {
    upperTick = createTick(upperTickId, upperTickIdx, pool.id, event)
  }

  let amount = event.params.liquidityAmount
  lowerTick.liquidityGross = lowerTick.liquidityGross.plus(amount)
  lowerTick.liquidityNet = lowerTick.liquidityNet.plus(amount)
  upperTick.liquidityGross = upperTick.liquidityGross.plus(amount)
  upperTick.liquidityNet = upperTick.liquidityNet.minus(amount)

  let poolPositionid = pool.id + "#" + event.params.owner.toHexString() + '#' + BigInt.fromI32(event.params.bottomTick).toString() + "#" +  BigInt.fromI32(event.params.topTick).toString()
  let poolPosition = PoolPosition.load(poolPositionid)
  if (poolPosition){
    poolPosition.liquidity += event.params.liquidityAmount 
  }
  else{
    poolPosition = new PoolPosition(poolPositionid)
    poolPosition.pool = pool.id
    poolPosition.lowerTick = lowerTick.id
    poolPosition.upperTick = upperTick.id
    poolPosition.liquidity = event.params.liquidityAmount
    poolPosition.owner = event.params.owner
  }

  token0.save()
  token1.save()
  pool.save()
  poolPosition.save()
  factory.save()
  mint.save()
  updateBoundary(lowerTick)
  lowerTick.save()
  updateBoundary(upperTick)
  upperTick.save()

  updateAlgebraDayData(event)
  updatePoolDayData(event)
  updatePoolHourData(event)
  updateTokenDayData(token0 as Token, event)
  updateTokenDayData(token1 as Token, event)
  updateTokenHourData(token0 as Token, event)
  updateTokenHourData(token1 as Token, event)

}

export function handleBurn(event: BurnEvent): void {
  let bundle = Bundle.load('1')!
  let poolAddress = event.address.toHexString()
  let pool = Pool.load(poolAddress)!
  let factory = Factory.load(FACTORY_ADDRESS)!

  let token0 = Token.load(pool.token0)!
  let token1 = Token.load(pool.token1)!

  let amount0 = convertTokenToDecimal(event.params.amount0, token0.decimals)
  let amount1 = convertTokenToDecimal(event.params.amount1, token1.decimals)

  let amountUSD = amount0
    .times(token0.derivedMatic.times(bundle.maticPriceUSD))
    .plus(amount1.times(token1.derivedMatic.times(bundle.maticPriceUSD)))

  // reset tvl aggregates until new amounts calculated
  factory.totalValueLockedMatic = factory.totalValueLockedMatic.minus(pool.totalValueLockedMatic)

  // update globals
  factory.txCount = factory.txCount.plus(ONE_BI)

  // update token0 data
  token0.txCount = token0.txCount.plus(ONE_BI)
  token0.totalValueLocked = token0.totalValueLocked.minus(amount0)
  token0.totalValueLockedUSD = token0.totalValueLocked.times(token0.derivedMatic.times(bundle.maticPriceUSD))

  // update token1 data
  token1.txCount = token1.txCount.plus(ONE_BI)
  token1.totalValueLocked = token1.totalValueLocked.minus(amount1)
  token1.totalValueLockedUSD = token1.totalValueLocked.times(token1.derivedMatic.times(bundle.maticPriceUSD))

  // pool data
  pool.txCount = pool.txCount.plus(ONE_BI)
  // Pools liquidity tracks the currently active liquidity given pools current tick.
  // We only want to update it on burn if the position being burnt includes the current tick.
  if (
    pool.tick !== null &&
    BigInt.fromI32(event.params.bottomTick).le(pool.tick as BigInt) &&
    BigInt.fromI32(event.params.topTick).gt(pool.tick as BigInt)
  ) {
    pool.liquidity = pool.liquidity.minus(event.params.liquidityAmount)
  }

  pool.totalValueLockedToken0 = pool.totalValueLockedToken0.minus(amount0)
  pool.totalValueLockedToken1 = pool.totalValueLockedToken1.minus(amount1)
  pool.totalValueLockedMatic = pool.totalValueLockedToken0
    .times(token0.derivedMatic)
    .plus(pool.totalValueLockedToken1.times(token1.derivedMatic))
  pool.totalValueLockedUSD = pool.totalValueLockedMatic.times(bundle.maticPriceUSD)

  // reset aggregates with new amounts
  factory.totalValueLockedMatic = factory.totalValueLockedMatic.plus(pool.totalValueLockedMatic)
  factory.totalValueLockedUSD = factory.totalValueLockedMatic.times(bundle.maticPriceUSD)

  // burn entity
  let transaction = loadTransaction(event)
  let burn = new Burn(transaction.id + '#' + event.logIndex.toString())
  burn.transaction = transaction.id
  burn.timestamp = transaction.timestamp
  burn.pool = pool.id
  burn.token0 = pool.token0
  burn.token1 = pool.token1
  burn.owner = event.params.owner
  burn.origin = event.transaction.from
  burn.amount = event.params.liquidityAmount
  burn.amount0 = amount0
  burn.amount1 = amount1
  burn.amountUSD = amountUSD
  burn.tickLower = BigInt.fromI32(event.params.bottomTick)
  burn.tickUpper = BigInt.fromI32(event.params.topTick)
  burn.reserves0 = pool.totalValueLockedToken0
  burn.reserves1 = pool.totalValueLockedToken1
  burn.logIndex = event.logIndex

  // tick entities
  let lowerTickId = poolAddress + '#' + BigInt.fromI32(event.params.bottomTick).toString()
  let upperTickId = poolAddress + '#' + BigInt.fromI32(event.params.topTick).toString()
  let lowerTick = Tick.load(lowerTickId)
  let upperTick = Tick.load(upperTickId)
  let amount = event.params.liquidityAmount

  if (lowerTick != null) {
    lowerTick.liquidityGross = lowerTick.liquidityGross.minus(amount)
    lowerTick.liquidityNet = lowerTick.liquidityNet.minus(amount)
    updateBoundary(lowerTick)
    lowerTick.save()
  }

  if (upperTick != null) {
    upperTick.liquidityGross = upperTick.liquidityGross.minus(amount)
    upperTick.liquidityNet = upperTick.liquidityNet.plus(amount)
    updateBoundary(upperTick)
    upperTick.save()
  }

  let poolPositionid = pool.id + "#" + event.params.owner.toHexString() + '#' + BigInt.fromI32(event.params.bottomTick).toString() + "#" +  BigInt.fromI32(event.params.topTick).toString()
  let poolPosition = PoolPosition.load(poolPositionid)
  if (poolPosition){
    poolPosition.liquidity -= event.params.liquidityAmount 
    poolPosition.save()
  }

  token0.save()
  token1.save()
  pool.save()
  factory.save()
  burn.save()

  updateAlgebraDayData(event)
  updatePoolDayData(event)
  updatePoolHourData(event)
  updateTokenDayData(token0 as Token, event)
  updateTokenDayData(token1 as Token, event)
  updateTokenHourData(token0 as Token, event)
  updateTokenHourData(token1 as Token, event)

}

export function handleSwap(event: SwapEvent): void {
  let bundle = Bundle.load('1')!
  let factory = Factory.load(FACTORY_ADDRESS)!
  let swapFeeCache = SwapFeeCache.load('1')!
  let pool = Pool.load(event.address.toHexString())!

  let token0 = Token.load(pool.token0)!
  let token1 = Token.load(pool.token1)!

  let amount0 = convertTokenToDecimal(event.params.amount0, token0.decimals)
  let amount1 = convertTokenToDecimal(event.params.amount1, token1.decimals)

  // SwapFee is emitted right before Swap, its fee is the initial one (0 is a valid dynamic fee)
  let swapFee = swapFeeCache.fee
  pool.overrideFee = swapFee

  // the input token is the one with the positive amount
  let zeroToOne = amount0.gt(ZERO_BD) || amount1.lt(ZERO_BD)
  let tokenIn = zeroToOne ? token0 : token1
  let tokenOut = zeroToOne ? token1 : token0
  let pluginAmountIn = convertTokenToDecimal(swapFeeCache.pluginAmountIn, tokenIn.decimals)
  let pluginAmountOut = convertTokenToDecimal(swapFeeCache.pluginAmountOut, tokenOut.decimals)

  // Swap amounts are the user amounts: the input includes pluginAmountIn, the output excludes pluginAmountOut.
  // The plugin amounts are transferred to the plugin, only the curve amounts go through the pool liquidity
  let curveIn = (zeroToOne ? amount0 : amount1).minus(pluginAmountIn)
  let curveOut = (zeroToOne ? amount1 : amount0).neg().plus(pluginAmountOut)

  // need absolute amounts for volume
  let amount0Abs = zeroToOne ? curveIn : curveOut
  let amount1Abs = zeroToOne ? curveOut : curveIn

  // the fee token depends on the pool fee mode: 0 - input token, 1 - token0, 2 - token1
  let feeInToken0 = pool.feeMode == 0 ? zeroToOne : pool.feeMode == 1
  let feeOnInput = feeInToken0 == zeroToOne

  let rawIn = (zeroToOne ? event.params.amount0 : event.params.amount1).minus(swapFeeCache.pluginAmountIn)
  let rawOut = (zeroToOne ? event.params.amount1 : event.params.amount0).neg().plus(swapFeeCache.pluginAmountOut)
  let feeRaw = swapFeeRaw(pool, event.params.tick, event.params.price, feeOnInput ? rawIn : rawOut, feeInToken0, feeOnInput)
  let feeAmount = convertTokenToDecimal(feeRaw, feeInToken0 ? token0.decimals : token1.decimals)
  let feeRatio = safeDiv(feeAmount, feeOnInput ? curveIn : curveOut)
  let communityFeeAmount = feeAmount.times(pool.communityFee.toBigDecimal()).div(COMMUNITY_FEE_DENOMINATOR)

  let feeToken0 = feeInToken0 ? feeAmount : ZERO_BD
  let feeToken1 = feeInToken0 ? ZERO_BD : feeAmount
  let communityFeeToken0 = feeInToken0 ? communityFeeAmount : ZERO_BD
  let communityFeeToken1 = feeInToken0 ? ZERO_BD : communityFeeAmount

  // LP fees stay in the pool as part of TVL, the community fee is pending in the pool
  // until claimed but is not LP funds, so it is subtracted at swap time
  let amountInNet = curveIn.minus(feeOnInput ? communityFeeAmount : ZERO_BD)
  let amountOutNet = curveOut.plus(feeOnInput ? ZERO_BD : communityFeeAmount).neg()
  let amount0Net = zeroToOne ? amountInNet : amountOutNet
  let amount1Net = zeroToOne ? amountOutNet : amountInNet

  let amount0Matic = amount0Abs.times(token0.derivedMatic)
  let amount1Matic = amount1Abs.times(token1.derivedMatic)

  let amount0USD = amount0Matic.times(bundle.maticPriceUSD)
  let amount1USD = amount1Matic.times(bundle.maticPriceUSD)

  // get amount that should be tracked only - div 2 because cant count both input and output as volume
  let amountTotalUSDTracked = getTrackedAmountUSD(amount0Abs, token0 as Token, amount1Abs, token1 as Token).div(
    BigDecimal.fromString('2')
  )

  let amountTotalMaticTracked = safeDiv(amountTotalUSDTracked, bundle.maticPriceUSD)
  let amountTotalUSDUntracked = amount0USD.plus(amount1USD).div(BigDecimal.fromString('2'))

  // tracked fees keep the whitelist logic of the tracked volume, untracked fees use the fee token price
  let feesMatic = amountTotalMaticTracked.times(feeRatio)
  let feesUSD = amountTotalUSDTracked.times(feeRatio)
  let untrackedFees = feeToken0
    .times(token0.derivedMatic)
    .plus(feeToken1.times(token1.derivedMatic))
    .times(bundle.maticPriceUSD)

  // Community fee calculations
  let communityFeesUSD = feesUSD.times(pool.communityFee.toBigDecimal()).div(COMMUNITY_FEE_DENOMINATOR)
  let communityFeesMatic = feesMatic.times(pool.communityFee.toBigDecimal()).div(COMMUNITY_FEE_DENOMINATOR)

  // Algebra protocol fee = communityFee * algebraFee / 1000
  let algebraFeesUSD = ZERO_BD
  let vaultAddress = pool.communityVault.toHexString()
  if (vaultAddress != ZERO_ADDRESS) {
    let vault = AlgebraCommunityVault.load(vaultAddress)
    if (vault !== null && vault.algebraFee.gt(ZERO_BI)) {
      algebraFeesUSD = communityFeesUSD.times(vault.algebraFee.toBigDecimal()).div(COMMUNITY_FEE_DENOMINATOR)
    }
  }

  // global updates
  factory.txCount = factory.txCount.plus(ONE_BI)
  factory.totalVolumeMatic = factory.totalVolumeMatic.plus(amountTotalMaticTracked)
  factory.totalVolumeUSD = factory.totalVolumeUSD.plus(amountTotalUSDTracked)
  factory.untrackedVolumeUSD = factory.untrackedVolumeUSD.plus(amountTotalUSDUntracked)
  factory.totalFeesMatic = factory.totalFeesMatic.plus(feesMatic)
  factory.totalFeesUSD = factory.totalFeesUSD.plus(feesUSD)
  factory.totalCommunityFeesUSD = factory.totalCommunityFeesUSD.plus(communityFeesUSD)
  factory.totalCommunityFeesMatic = factory.totalCommunityFeesMatic.plus(communityFeesMatic)
  factory.totalAlgebraFeesUSD = factory.totalAlgebraFeesUSD.plus(algebraFeesUSD)

  // reset aggregate tvl before individual pool tvl updates
  let currentPoolTvlMatic = pool.totalValueLockedMatic
  factory.totalValueLockedMatic = factory.totalValueLockedMatic.minus(currentPoolTvlMatic)

  // pool volume
  pool.volumeToken0 = pool.volumeToken0.plus(amount0Abs)
  pool.volumeToken1 = pool.volumeToken1.plus(amount1Abs)
  pool.volumeUSD = pool.volumeUSD.plus(amountTotalUSDTracked)
  pool.untrackedVolumeUSD = pool.untrackedVolumeUSD.plus(amountTotalUSDUntracked)
  pool.feesUSD = pool.feesUSD.plus(feesUSD)
  pool.untrackedFeesUSD = pool.untrackedFeesUSD.plus(untrackedFees)
  pool.communityFeesToken0 = pool.communityFeesToken0.plus(communityFeeToken0)
  pool.communityFeesToken1 = pool.communityFeesToken1.plus(communityFeeToken1)
  pool.communityFeesUSD = pool.communityFeesUSD.plus(communityFeesUSD)
  pool.algebraFeesUSD = pool.algebraFeesUSD.plus(algebraFeesUSD)
  pool.txCount = pool.txCount.plus(ONE_BI)

  // Update the pool with the new active liquidity, price, and tick.
  pool.liquidity = event.params.liquidity
  pool.tick = BigInt.fromI32(event.params.tick as i32)
  pool.sqrtPrice = event.params.price
  pool.totalValueLockedToken0 = pool.totalValueLockedToken0.plus(amount0Net)
  pool.totalValueLockedToken1 = pool.totalValueLockedToken1.plus(amount1Net)

  // update token0 data
  token0.volume = token0.volume.plus(amount0Abs)
  token0.totalValueLocked = token0.totalValueLocked.plus(amount0Net)
  token0.volumeUSD = token0.volumeUSD.plus(amountTotalUSDTracked)
  token0.untrackedVolumeUSD = token0.untrackedVolumeUSD.plus(amountTotalUSDUntracked)
  token0.feesUSD = token0.feesUSD.plus(feesUSD)
  token0.txCount = token0.txCount.plus(ONE_BI)

  // update token1 data
  token1.volume = token1.volume.plus(amount1Abs)
  token1.totalValueLocked = token1.totalValueLocked.plus(amount1Net)
  token1.volumeUSD = token1.volumeUSD.plus(amountTotalUSDTracked)
  token1.untrackedVolumeUSD = token1.untrackedVolumeUSD.plus(amountTotalUSDUntracked)
  token1.feesUSD = token1.feesUSD.plus(feesUSD)
  token1.txCount = token1.txCount.plus(ONE_BI)

  // updated pool ratess
  let prices = priceToTokenPrices(pool.sqrtPrice, token0 as Token, token1 as Token)
  pool.token0Price = prices[0]
  pool.token1Price = prices[1]

  let plugin = loadPoolPlugin(pool)

  if (plugin != null) {
    if (zeroToOne) {
      plugin.collectedFeesToken0 += pluginAmountIn
      plugin.collectedFeesToken1 += pluginAmountOut
    } else {
      plugin.collectedFeesToken1 += pluginAmountIn
      plugin.collectedFeesToken0 += pluginAmountOut
    }

    plugin.collectedFeesUSD += pluginAmountIn
      .times(tokenIn.derivedMatic)
      .plus(pluginAmountOut.times(tokenOut.derivedMatic))
      .times(bundle.maticPriceUSD)
    plugin.save()
  }

  pool.save()

  // update USD pricing
  bundle.maticPriceUSD = getEthPriceInUSD()
  bundle.save()

  token0.derivedMatic = findEthPerToken(token0 as Token)
  token1.derivedMatic = findEthPerToken(token1 as Token)

  /**
   * Things afffected by new USD rates
   */
  pool.totalValueLockedMatic = pool.totalValueLockedToken0
    .times(token0.derivedMatic)
    .plus(pool.totalValueLockedToken1.times(token1.derivedMatic))
  pool.totalValueLockedUSD = pool.totalValueLockedMatic.times(bundle.maticPriceUSD)

  factory.totalValueLockedMatic = factory.totalValueLockedMatic.plus(pool.totalValueLockedMatic)
  factory.totalValueLockedUSD = factory.totalValueLockedMatic.times(bundle.maticPriceUSD)

  token0.totalValueLockedUSD = token0.totalValueLocked.times(token0.derivedMatic).times(bundle.maticPriceUSD)
  token1.totalValueLockedUSD = token1.totalValueLocked.times(token1.derivedMatic).times(bundle.maticPriceUSD)

  // create Swap event
  let transaction = loadTransaction(event)
  let swap = new Swap(transaction.id + '#' + event.logIndex.toString())
  swap.transaction = transaction.id
  swap.timestamp = transaction.timestamp
  swap.pool = pool.id
  swap.token0 = pool.token0
  swap.token1 = pool.token1
  swap.sender = event.params.sender
  swap.origin = event.transaction.from
  swap.liquidity = event.params.liquidity
  swap.recipient = event.params.recipient
  swap.amount0 = amount0
  swap.amount1 = amount1
  swap.amountUSD = amountTotalUSDTracked
  swap.tick = BigInt.fromI32(event.params.tick as i32)
  swap.price = event.params.price
  swap.reserves0 = pool.totalValueLockedToken0
  swap.reserves1 = pool.totalValueLockedToken1
  swap.pluginAmountIn = pluginAmountIn
  swap.pluginAmountOut = pluginAmountOut
  swap.fee = swapFee
  swap.feeAmountRaw = feeRaw
  swap.feeInToken0 = feeInToken0
  swap.logIndex = event.logIndex

  // interval data
  let algebraDayData = updateAlgebraDayData(event)
  let algebraHourData = updateAlgebraHourData(event)
  let poolDayData = updatePoolDayData(event)
  let poolHourData = updatePoolHourData(event)
  let token0DayData = updateTokenDayData(token0 as Token, event)
  let token1DayData = updateTokenDayData(token1 as Token, event)
  let token0HourData = updateTokenHourData(token0 as Token, event)
  let token1HourData = updateTokenHourData(token1 as Token, event)

  pool.feesToken0 = pool.feesToken0.plus(feeToken0)
  pool.feesToken1 = pool.feesToken1.plus(feeToken1)
  poolDayData.feesToken0 = poolDayData.feesToken0.plus(feeToken0)
  poolDayData.feesToken1 = poolDayData.feesToken1.plus(feeToken1)

  // update volume metrics
  algebraDayData.volumeMatic = algebraDayData.volumeMatic.plus(amountTotalMaticTracked)
  algebraDayData.volumeUSD = algebraDayData.volumeUSD.plus(amountTotalUSDTracked)
  algebraDayData.feesUSD = algebraDayData.feesUSD.plus(feesUSD)

  algebraHourData.volumeMatic = algebraHourData.volumeMatic.plus(amountTotalMaticTracked)
  algebraHourData.volumeUSD = algebraHourData.volumeUSD.plus(amountTotalUSDTracked)
  algebraHourData.feesUSD = algebraHourData.feesUSD.plus(feesUSD)

  poolDayData.volumeUSD = poolDayData.volumeUSD.plus(amountTotalUSDTracked)
  poolDayData.untrackedVolumeUSD = poolDayData.untrackedVolumeUSD.plus(amountTotalUSDUntracked)
  poolDayData.volumeToken0 = poolDayData.volumeToken0.plus(amount0Abs)
  poolDayData.volumeToken1 = poolDayData.volumeToken1.plus(amount1Abs)
  poolDayData.feesUSD = poolDayData.feesUSD.plus(feesUSD)
  
  poolHourData.untrackedVolumeUSD = poolHourData.untrackedVolumeUSD.plus(amountTotalUSDUntracked)
  poolHourData.volumeUSD = poolHourData.volumeUSD.plus(amountTotalUSDTracked)
  poolHourData.volumeToken0 = poolHourData.volumeToken0.plus(amount0Abs)
  poolHourData.volumeToken1 = poolHourData.volumeToken1.plus(amount1Abs)
  poolHourData.feesUSD = poolHourData.feesUSD.plus(feesUSD)

  token0DayData.volume = token0DayData.volume.plus(amount0Abs)
  token0DayData.volumeUSD = token0DayData.volumeUSD.plus(amountTotalUSDTracked)
  token0DayData.untrackedVolumeUSD = token0DayData.untrackedVolumeUSD.plus(amountTotalUSDTracked)
  token0DayData.feesUSD = token0DayData.feesUSD.plus(feesUSD)

  token0HourData.volume = token0HourData.volume.plus(amount0Abs)
  token0HourData.volumeUSD = token0HourData.volumeUSD.plus(amountTotalUSDTracked)
  token0HourData.untrackedVolumeUSD = token0HourData.untrackedVolumeUSD.plus(amountTotalUSDTracked)
  token0HourData.feesUSD = token0HourData.feesUSD.plus(feesUSD)

  token1DayData.volume = token1DayData.volume.plus(amount1Abs)
  token1DayData.volumeUSD = token1DayData.volumeUSD.plus(amountTotalUSDTracked)
  token1DayData.untrackedVolumeUSD = token1DayData.untrackedVolumeUSD.plus(amountTotalUSDTracked)
  token1DayData.feesUSD = token1DayData.feesUSD.plus(feesUSD)

  token1HourData.volume = token1HourData.volume.plus(amount1Abs)
  token1HourData.volumeUSD = token1HourData.volumeUSD.plus(amountTotalUSDTracked)
  token1HourData.untrackedVolumeUSD = token1HourData.untrackedVolumeUSD.plus(amountTotalUSDTracked)
  token1HourData.feesUSD = token1HourData.feesUSD.plus(feesUSD)

  swap.save()
  token0DayData.save()
  token1DayData.save()
  algebraDayData.save()
  algebraHourData.save()
  token0HourData.save()
  token1HourData.save()
  poolHourData.save()
  poolDayData.save()
  factory.save()
  pool.save()
  token0.save()
  token1.save()
}

export function handleSetCommunityFee(event: CommunityFee): void {
  let pool = Pool.load(event.address.toHexString())
  if (pool){
    pool.communityFee = BigInt.fromI32(event.params.communityFeeNew)
    pool.save() 
  }

}

export function handleSetCommunityVault(event: CommunityVault): void {
  let pool = Pool.load(event.address.toHexString())
  if (pool){
    pool.communityVault = event.params.newCommunityVault
    pool.save()

    let vaultAddress = event.params.newCommunityVault.toHexString()
    if (vaultAddress != ZERO_ADDRESS) {
      let vault = AlgebraCommunityVault.load(vaultAddress)
      if (vault === null) {
        vault = new AlgebraCommunityVault(vaultAddress)
        vault.communityFeeReceiver = Address.fromHexString(ZERO_ADDRESS)
        vault.algebraFeeReceiver = Address.fromHexString(ZERO_ADDRESS)
        vault.totalWithdrawnUSD = ZERO_BD
        vault.totalAlgebraWithdrawnUSD = ZERO_BD
        vault.totalClaimedUSD = ZERO_BD
        vault.pools = [pool.id]

        // Read algebraFee from the contract
        let vaultContract = AlgebraCommunityVaultContract.bind(event.params.newCommunityVault)
        let algebraFeeResult = vaultContract.try_algebraFee()
        if (!algebraFeeResult.reverted) {
          vault.algebraFee = BigInt.fromI32(algebraFeeResult.value)
        } else {
          vault.algebraFee = ZERO_BI
        }

        vault.save()

        // Start indexing vault events
        CommunityVaultTemplate.create(event.params.newCommunityVault)
      } else {
        // Add pool to existing vault's pools list
        let pools = vault.pools
        if (!pools.includes(pool.id)) {
          pools.push(pool.id)
          vault.pools = pools
          vault.save()
        }
      }
    }
  }
}

export function handleCollect(event: Collect): void {

  let poolAddress = event.address.toHexString()
  let pool = Pool.load(poolAddress)!
  let factory = Factory.load(FACTORY_ADDRESS)!
 
 
  let token0 = Token.load(pool.token0)!
  let token1 = Token.load(pool.token1)! 
 
  // update globals
  factory.txCount = factory.txCount.plus(ONE_BI)
 
  // update token0 data
  token0.txCount = token0.txCount.plus(ONE_BI)
 
  // update token1 data
  token1.txCount = token1.txCount.plus(ONE_BI)
 
  // pool data
  pool.txCount = pool.txCount.plus(ONE_BI)
 
  token0.save()
  token1.save()
  pool.save()
  factory.save()
 
}


export function handleSetTickSpacing(event: TickSpacing): void {
  let pool = Pool.load(event.address.toHexString())!
  pool.tickSpacing = BigInt.fromI32(event.params.newTickSpacing as i32)
  pool.save()
}

export function handleChangeFee(event: ChangeFee): void {

  let pool = Pool.load(event.address.toHexString())!
  pool.fee = BigInt.fromI32(event.params.fee as i32)
  pool.save()

  // Multiple swaps in one second can each change the current fee.
  let fee = new PoolFeeData(event.transaction.hash.toHexString() + '#' + event.logIndex.toString())
  fee.pool = pool.id
  fee.fee = pool.fee
  fee.timestamp = event.block.timestamp
  updateFeeHourData(event, BigInt.fromI32(event.params.fee), false)
  fee.save()
}

export function handleSwapFee(event: SwapFee): void {
  let swapFeeCache = SwapFeeCache.load('1')!
  swapFeeCache.fee = BigInt.fromI32(event.params.fee)
  swapFeeCache.pluginAmountIn = event.params.pluginAmountIn
  swapFeeCache.pluginAmountOut = event.params.pluginAmountOut
  swapFeeCache.save()

  // with the dynamic fee every swap fee is set by the plugin, including 0
  let pool = Pool.load(event.address.toHexString())!
  if ((pool.pluginConfig & DYNAMIC_FEE_FLAG) != 0) {
    updateFeeHourData(event, BigInt.fromI32(event.params.fee), true)
  }
}

export function handleFeeMode(event: FeeMode): void {
  let pool = Pool.load(event.address.toHexString())!
  pool.feeMode = event.params.feeModeNew
  pool.save()
}

// the community fee is accumulated in the pool and transferred to the vault on claim
export function handleCommunityFeeTransfer(event: CommunityFeeTransfer): void {
  let bundle = Bundle.load('1')!
  let pool = Pool.load(event.address.toHexString())!
  let token0 = Token.load(pool.token0)!
  let token1 = Token.load(pool.token1)!

  let amount0 = convertTokenToDecimal(event.params.communityFeeAmount0, token0.decimals)
  let amount1 = convertTokenToDecimal(event.params.communityFeeAmount1, token1.decimals)
  let amountUSD = amount0
    .times(token0.derivedMatic)
    .plus(amount1.times(token1.derivedMatic))
    .times(bundle.maticPriceUSD)

  pool.communityFeesClaimedToken0 = pool.communityFeesClaimedToken0.plus(amount0)
  pool.communityFeesClaimedToken1 = pool.communityFeesClaimedToken1.plus(amount1)
  pool.communityFeesClaimedUSD = pool.communityFeesClaimedUSD.plus(amountUSD)
  pool.save()

  let vault = AlgebraCommunityVault.load(event.params.communityVault.toHexString())
  if (vault !== null) {
    vault.totalClaimedUSD = vault.totalClaimedUSD.plus(amountUSD)
    vault.save()
  }
}

export function handlePlugin(event: PluginEvent): void {
  let pool = Pool.load(event.address.toHexString())!

  let pluginAddress = event.params.newPluginAddress.toHexString()
  if (pluginAddress == ZERO_ADDRESS) {
    pool.plugin = null
    pool.save()
    return
  }

  let plugin = Plugin.load(pluginAddress)
  if (plugin === null) {
    plugin = new Plugin(pluginAddress)
    plugin.pool = event.address.toHexString()
    plugin.collectedFeesToken0 = ZERO_BD
    plugin.collectedFeesToken1 = ZERO_BD
    plugin.collectedFeesUSD = ZERO_BD

    let contract = PluginABI.bind(event.params.newPluginAddress)
    let modulesCall = contract.try_getActiveModuleNames()
    if (!modulesCall.reverted) {
      let res = modulesCall.value
      plugin.activeModules = res
    }
    else {
      plugin.activeModules = ["None"]
    } 
  }

  plugin.save()
  pool.plugin = plugin.id
  pool.save()
}

export function handlePluginConfig(event: PluginConfig): void {
  let pool = Pool.load(event.address.toHexString())!
  pool.pluginConfig = event.params.newPluginConfig
  pool.save()
}

export function handleTickFees(event: TickFees): void {
  let id = event.address.toHexString() + '#' + event.params.tick.toString()
  let tick = Tick.load(id)
  if (tick == null) return
  tick.feeBelow = BigInt.fromI32(event.params.feeBelow)
  tick.feeAbove = BigInt.fromI32(event.params.feeAbove)
  tick.hasCustomFee = event.params.hasCustomFee
  tick.save()
}
