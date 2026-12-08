import { store } from '@graphprotocol/graph-ts'
import { PoolTxRing } from '../types/schema'

export const SWAP_RING_SIZE: i32 = 50
export const MINT_RING_SIZE: i32 = 25
export const BURN_RING_SIZE: i32 = 25

export function pushPoolTx(
  entityName: string,
  poolId: string,
  suffix: string,
  txId: string,
  maxLen: i32
): void {
  let ringId = poolId + '#' + suffix
  let ring = PoolTxRing.load(ringId)
  if (ring === null) {
    ring = new PoolTxRing(ringId)
    ring.ids = [txId]
    ring.cursor = 0
    ring.save()
    return
  }

  let ids = ring.ids
  if (ids.length < maxLen) {
    ids.push(txId)
    ring.ids = ids
    ring.save()
    return
  }

  let cursor = ring.cursor
  if (cursor >= ids.length) {
    cursor = 0
  }
  let evictedId = ids[cursor]
  store.remove(entityName, evictedId)
  ids[cursor] = txId
  ring.ids = ids
  ring.cursor = (cursor + 1) % maxLen
  ring.save()
}
