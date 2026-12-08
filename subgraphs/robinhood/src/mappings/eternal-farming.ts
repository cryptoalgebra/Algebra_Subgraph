/* eslint-disable prefer-const */
import { ethereum, crypto, Address, BigInt, Bytes, store } from '@graphprotocol/graph-ts'
import {
  EternalFarmingCreated,
  FarmEntered,
  RewardAmountsDecreased,
  FarmEnded,
  RewardClaimed,
  IncentiveDeactivated,
  RewardsRatesChanged,
  RewardsAdded,
  RewardsCollected,
  PoolFarmingBuffer,
  RewardsForfeited,
  ForfeitedRewardsWithdrawn
} from '../types/EternalFarming/EternalFarming'
import { Deposit, Reward, EternalFarming, Position, FarmingBuffer, RewardsForfeitedEvent } from '../types/schema'
import { ZERO_BI } from '../utils/constants'

function forfeitedBucketOwner(): Address {
  return Address.zero()
}

function forfeitEventId(txHash: Bytes, tokenId: BigInt, incentiveId: Bytes): string {
  return txHash.toHexString() + '-' + tokenId.toString() + '-' + incentiveId.toHexString()
}

function addRewardAmount(rewardToken: Bytes, owner: Bytes, delta: BigInt): void {
  if (delta.le(ZERO_BI)) {
    return
  }
  let id = rewardToken.toHexString() + owner.toHexString()
  let rewardEntity = Reward.load(id)
  if (rewardEntity === null) {
    rewardEntity = new Reward(id)
    rewardEntity.amount = ZERO_BI
  }
  rewardEntity.owner = owner
  rewardEntity.rewardAddress = rewardToken
  rewardEntity.amount = rewardEntity.amount.plus(delta)
  rewardEntity.save()
}

export function handleIncentiveCreated(event: EternalFarmingCreated): void {
  let incentiveIdTuple: Array<ethereum.Value> = [
    ethereum.Value.fromAddress(event.params.rewardToken),
    ethereum.Value.fromAddress(event.params.bonusRewardToken),
    ethereum.Value.fromAddress(event.params.pool),
    ethereum.Value.fromUnsignedBigInt(event.params.nonce)
  ]

  let _incentiveTuple = changetype<ethereum.Tuple>(incentiveIdTuple)
  let incentiveIdEncoded = ethereum.encode(ethereum.Value.fromTuple(_incentiveTuple))!
  let incentiveId = crypto.keccak256(incentiveIdEncoded)

  let entity = EternalFarming.load(incentiveId.toHex())
  if (entity === null) {
    entity = new EternalFarming(incentiveId.toHex())
    entity.reward = ZERO_BI
    entity.bonusReward = ZERO_BI
    entity.rewardRate = ZERO_BI
    entity.bonusRewardRate = ZERO_BI
  }

  entity.rewardToken = event.params.rewardToken
  entity.bonusRewardToken = event.params.bonusRewardToken
  entity.pool = event.params.pool
  entity.nonce = event.params.nonce
  entity.virtualPool = event.params.virtualPool
  entity.isDeactivated = false
  entity.minRangeLength = BigInt.fromI32(event.params.minimalAllowedPositionWidth)
  entity.save()
}

export function handleTokenStaked(event: FarmEntered): void {
  let id = event.params.tokenId.toString()
  let entity = Deposit.load(id)
  if (entity === null) {
    let position = Position.load(id)
    if (position !== null) {
      entity = new Deposit(id)
      entity.owner = position.owner
      entity.pool = Bytes.fromHexString(position.pool)
      entity.liquidity = position.liquidity
    }
  }
  if (entity !== null) {
    entity.eternalFarming = event.params.incentiveId
    entity.save()
  }
}

export function handleRewardClaimed(event: RewardClaimed): void {
  let id = event.params.rewardAddress.toHexString() + event.params.owner.toHexString()
  let rewardEntity = Reward.load(id)
  if (rewardEntity !== null) {
    rewardEntity.owner = event.params.owner
    rewardEntity.rewardAddress = event.params.rewardAddress
    rewardEntity.amount = rewardEntity.amount.minus(event.params.reward)
    if (rewardEntity.amount.le(ZERO_BI)) {
      store.remove('Reward', id)
    } else {
      rewardEntity.save()
    }
  }
}

export function handleTokenUnstaked(event: FarmEnded): void {
  let id = event.params.tokenId.toString()
  let entity = Deposit.load(id)

  let forfeitCacheId = forfeitEventId(event.transaction.hash, event.params.tokenId, event.params.incentiveId)
  let wasForfeited = RewardsForfeitedEvent.load(forfeitCacheId) !== null

  if (entity !== null && entity.eternalFarming !== null) {
    let eternalFarming = EternalFarming.load(entity.eternalFarming!.toHexString())
    if (eternalFarming !== null && !wasForfeited) {
      eternalFarming.reward = eternalFarming.reward.minus(event.params.reward)
      eternalFarming.bonusReward = eternalFarming.bonusReward.minus(event.params.bonusReward)
      eternalFarming.save()
    }
  }

  if (entity !== null) {
    entity.eternalFarming = null
    if (entity.liquidity.le(ZERO_BI)) {
      store.remove('Deposit', id)
    } else {
      entity.save()
    }
  }

  if (wasForfeited) {
    return
  }

  addRewardAmount(event.params.rewardAddress, event.params.owner, event.params.reward)
  addRewardAmount(event.params.bonusRewardToken, event.params.owner, event.params.bonusReward)
}

export function handleDeactivate(event: IncentiveDeactivated): void {
  let entity = EternalFarming.load(event.params.incentiveId.toHex())
  if (entity !== null) {
    entity.isDeactivated = true
    entity.save()
  }
}

export function handleRewardsRatesChanged(event: RewardsRatesChanged): void {
  let eternalFarming = EternalFarming.load(event.params.incentiveId.toHexString())
  if (eternalFarming !== null) {
    eternalFarming.rewardRate = event.params.rewardRate
    eternalFarming.bonusRewardRate = event.params.bonusRewardRate
    eternalFarming.save()
  }
}

export function handleRewardsAdded(event: RewardsAdded): void {
  let eternalFarming = EternalFarming.load(event.params.incentiveId.toHexString())
  if (eternalFarming !== null) {
    eternalFarming.reward = eternalFarming.reward.plus(event.params.rewardAmount)
    eternalFarming.bonusReward = eternalFarming.bonusReward.plus(event.params.bonusRewardAmount)
    eternalFarming.save()
  }
}

export function handleRewardDecreased(event: RewardAmountsDecreased): void {
  let eternalFarming = EternalFarming.load(event.params.incentiveId.toHexString())
  if (eternalFarming !== null) {
    eternalFarming.reward = eternalFarming.reward.minus(event.params.rewardAmount)
    eternalFarming.bonusReward = eternalFarming.bonusReward.minus(event.params.bonusRewardAmount)
    eternalFarming.save()
  }
}

export function handleCollect(event: RewardsCollected): void {
  let entity = Deposit.load(event.params.tokenId.toString())
  if (entity !== null) {
    let eternalFarming = EternalFarming.load(event.params.incentiveId.toHexString())
    if (eternalFarming !== null) {
      eternalFarming.reward = eternalFarming.reward.minus(event.params.rewardAmount)
      eternalFarming.bonusReward = eternalFarming.bonusReward.minus(event.params.bonusRewardAmount)
      eternalFarming.save()

      addRewardAmount(eternalFarming.rewardToken, entity.owner, event.params.rewardAmount)
      addRewardAmount(eternalFarming.bonusRewardToken, entity.owner, event.params.bonusRewardAmount)
    }
  }
}

export function handleFarmingBuffer(event: PoolFarmingBuffer): void {
  let id = event.params.pool.toHexString()
  let entity = FarmingBuffer.load(id)
  if (entity === null) {
    entity = new FarmingBuffer(id)
    entity.pool = event.params.pool
  }
  entity.buffer = event.params.buffer
  entity.save()
}

export function handleForfeited(event: RewardsForfeited): void {
  let deposit = Deposit.load(event.params.tokenId.toString())
  if (deposit !== null) {
    let eternalFarming = EternalFarming.load(event.params.incentiveId.toHexString())
    if (eternalFarming !== null) {
      eternalFarming.reward = eternalFarming.reward.minus(event.params.reward)
      eternalFarming.bonusReward = eternalFarming.bonusReward.minus(event.params.bonusReward)
      eternalFarming.save()

      addRewardAmount(eternalFarming.rewardToken, forfeitedBucketOwner(), event.params.reward)
      addRewardAmount(eternalFarming.bonusRewardToken, forfeitedBucketOwner(), event.params.bonusReward)
    }
  }

  let cache = new RewardsForfeitedEvent(
    forfeitEventId(event.transaction.hash, event.params.tokenId, event.params.incentiveId)
  )
  cache.tokenId = event.params.tokenId
  cache.incentiveId = event.params.incentiveId
  cache.owner = event.params.owner
  cache.reward = event.params.reward
  cache.bonusReward = event.params.bonusReward
  cache.timestamp = event.block.timestamp
  cache.save()
}

export function handleForfeitedWithdrawn(event: ForfeitedRewardsWithdrawn): void {
  let id = event.params.token.toHexString() + forfeitedBucketOwner().toHexString()
  let rewardEntity = Reward.load(id)
  if (rewardEntity !== null) {
    rewardEntity.amount = rewardEntity.amount.minus(event.params.amount)
    if (rewardEntity.amount.le(ZERO_BI)) {
      store.remove('Reward', id)
    } else {
      rewardEntity.save()
    }
  }
}
