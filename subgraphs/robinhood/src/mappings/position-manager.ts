/* eslint-disable prefer-const */
import {
  Collect,
  IncreaseLiquidity,
  DecreaseLiquidity,
  Transfer,
  NonfungiblePositionManager
} from '../types/NonfungiblePositionManager/NonfungiblePositionManager'
import { Deposit, Pool, Position, PositionTransferCache, Token } from '../types/schema'
import { ZERO_ADDRESS, ZERO_BD, ZERO_BI } from '../utils/constants'
import { Address, BigInt, Bytes, ethereum, store } from '@graphprotocol/graph-ts'
import { convertTokenToDecimal } from '../utils'

function resolveOwner(contract: NonfungiblePositionManager, tokenId: BigInt): Bytes {
  let ownerCall = contract.try_ownerOf(tokenId)
  if (!ownerCall.reverted) {
    return ownerCall.value
  }
  let transferCache = PositionTransferCache.load('1')
  if (transferCache !== null) {
    return transferCache.owner
  }
  return Address.fromHexString(ZERO_ADDRESS)
}

function getOrCreatePosition(event: ethereum.Event, tokenId: BigInt, poolAddress: string): Position | null {
  let id = tokenId.toString()
  let position = Position.load(id)
  if (position === null) {
    let pool = Pool.load(poolAddress)
    if (pool === null) {
      return null
    }

    let contract = NonfungiblePositionManager.bind(event.address)
    position = new Position(id)
    position.owner = resolveOwner(contract, tokenId)
    position.pool = poolAddress
    position.token0 = pool.token0
    position.token1 = pool.token1

    let positionCall = contract.try_positions(tokenId)
    if (!positionCall.reverted) {
      let positionResult = positionCall.value
      position.tickLower = position.pool.concat('#').concat(positionResult.value5.toString())
      position.tickUpper = position.pool.concat('#').concat(positionResult.value6.toString())
    } else {
      position.tickLower = position.pool.concat('#0')
      position.tickUpper = position.pool.concat('#0')
    }

    position.liquidity = ZERO_BI
    position.depositedToken0 = ZERO_BD
    position.depositedToken1 = ZERO_BD
    position.withdrawnToken0 = ZERO_BD
    position.withdrawnToken1 = ZERO_BD
    position.collectedToken0 = ZERO_BD
    position.collectedToken1 = ZERO_BD
    position.collectedFeesToken0 = ZERO_BD
    position.collectedFeesToken1 = ZERO_BD
    position.transaction = event.transaction.hash
  }
  return position
}

export function handleIncreaseLiquidity(event: IncreaseLiquidity): void {
  let id = event.params.tokenId.toString()
  let poolAddress = event.params.pool.toHexString()

  let position = getOrCreatePosition(event, event.params.tokenId, poolAddress)
  let owner: Bytes = Address.fromHexString(ZERO_ADDRESS)

  if (position !== null) {
    owner = position.owner
    let token0 = Token.load(position.token0)
    let token1 = Token.load(position.token1)

    let amount0 = convertTokenToDecimal(event.params.amount0, token0!.decimals)
    let amount1 = convertTokenToDecimal(event.params.amount1, token1!.decimals)

    position.liquidity = position.liquidity.plus(event.params.actualLiquidity)
    position.depositedToken0 = position.depositedToken0.plus(amount0)
    position.depositedToken1 = position.depositedToken1.plus(amount1)
    position.save()
  } else {
    let contract = NonfungiblePositionManager.bind(event.address)
    owner = resolveOwner(contract, event.params.tokenId)
  }

  // Keep merged farming Deposit in sync
  let deposit = Deposit.load(id)
  if (deposit === null) {
    deposit = new Deposit(id)
    deposit.owner = owner
    deposit.pool = event.params.pool
    deposit.liquidity = ZERO_BI
  }
  deposit.liquidity = deposit.liquidity.plus(event.params.actualLiquidity)
  deposit.save()
}

export function handleDecreaseLiquidity(event: DecreaseLiquidity): void {
  let id = event.params.tokenId.toString()
  let position = Position.load(id)

  if (position !== null) {
    position.liquidity = position.liquidity.minus(event.params.liquidity)
    if (position.liquidity.le(ZERO_BI)) {
      store.remove('Position', id)
    } else {
      let token0 = Token.load(position.token0)
      let token1 = Token.load(position.token1)
      let amount0 = convertTokenToDecimal(event.params.amount0, token0!.decimals)
      let amount1 = convertTokenToDecimal(event.params.amount1, token1!.decimals)
      position.withdrawnToken0 = position.withdrawnToken0.plus(amount0)
      position.withdrawnToken1 = position.withdrawnToken1.plus(amount1)
      position.save()
    }
  }

  let deposit = Deposit.load(id)
  if (deposit !== null) {
    deposit.liquidity = deposit.liquidity.minus(event.params.liquidity)
    if (deposit.liquidity.le(ZERO_BI) && deposit.eternalFarming === null) {
      store.remove('Deposit', id)
    } else {
      deposit.save()
    }
  }
}

export function handleCollect(event: Collect): void {
  let position = Position.load(event.params.tokenId.toString())
  if (position === null) {
    return
  }

  let token0 = Token.load(position.token0)
  let token1 = Token.load(position.token1)

  let amount0 = convertTokenToDecimal(event.params.amount0, token0!.decimals)
  let amount1 = convertTokenToDecimal(event.params.amount1, token1!.decimals)

  position.collectedToken0 = position.collectedToken0.plus(amount0)
  position.collectedToken1 = position.collectedToken1.plus(amount1)
  position.collectedFeesToken0 = position.collectedToken0.minus(position.withdrawnToken0)
  position.collectedFeesToken1 = position.collectedToken1.minus(position.withdrawnToken1)
  position.save()
}

export function handleTransfer(event: Transfer): void {
  let transferCache = PositionTransferCache.load('1')
  if (transferCache === null) {
    transferCache = new PositionTransferCache('1')
  }
  transferCache.owner = event.params.to
  transferCache.save()

  let id = event.params.tokenId.toString()

  let position = Position.load(id)
  if (position !== null) {
    position.owner = event.params.to
    position.save()
  }

  let deposit = Deposit.load(id)
  if (deposit !== null) {
    deposit.owner = event.params.to
    deposit.save()
  }
}
