import { BigInt } from '@graphprotocol/graph-ts'
import { Pool, Tick, TickBucket } from '../types/schema'
import { ZERO_BI, ONE_BI } from './constants'

// TickMath.getSqrtRatioAtTick, Q128.128 multipliers from Algebra edge 79e4d414.
const factors = [
  '340265354078544963557816517032075149313',
  '340248342086729790484326174814286782778',
  '340214320654664324051920982716015181260',
  '340146287995602323631171512101879684304',
  '340010263488231146823593991679159461444',
  '339738377640345403697157401104375502016',
  '339195258003219555707034227454543997025',
  '338111622100601834656805679988414885971',
  '335954724994790223023589805789778977700',
  '331682121138379247127172139078559817300',
  '323299236684853023288211250268160618739',
  '307163716377032989948697243942600083929',
  '277268403626896220162999269216087595045',
  '225923453940442621947126027127485391333',
  '149997214084966997727330242082538205943',
  '66119101136024775622716233608466517926',
  '12847376061809297530290974190478138313',
  '485053260817066172746253684029974020',
  '691415978906521570653435304214168',
  '1404880482679654955896180642',
]
const Q96 = BigInt.fromString('79228162514264337593543950336')
const Q128 = BigInt.fromString('340282366920938463463374607431768211456')
const Q32 = BigInt.fromString('4294967296')

function ceilDiv(n: BigInt, d: BigInt): BigInt {
  return n.plus(d).minus(ONE_BI).div(d)
}

export function tickPrice(index: i32): BigInt {
  let bits = index < 0 ? -index : index
  let ratio = Q128
  for (let i = 0; bits > 0; i++) {
    if ((bits & 1) != 0) ratio = ratio.times(BigInt.fromString(factors[i])).div(Q128)
    bits >>= 1
  }
  if (index > 0) ratio = Q128.times(Q128).minus(ONE_BI).div(ratio)
  return ceilDiv(ratio, Q32)
}

function bucketKey(pool: string, word: i32): string {
  return pool + '#' + word.toString()
}

export function updateBoundary(tick: Tick): void {
  let index = tick.tickIdx.toI32()
  let key = bucketKey(tick.pool, index >> 10)
  let bucket = TickBucket.load(key)
  if (bucket == null) {
    bucket = new TickBucket(key)
    bucket.indices = []
  }
  let indices = bucket.indices
  let at = indices.indexOf(index)
  if (tick.liquidityGross.equals(ZERO_BI)) {
    // TickManagement.removeTick deletes the custom rates without emitting TickFees.
    tick.feeBelow = ZERO_BI
    tick.feeAbove = ZERO_BI
    tick.hasCustomFee = false
    if (at < 0) return
    indices.splice(at, 1)
  } else {
    if (at >= 0) return
    indices.push(index)
    indices.sort((a: i32, b: i32): i32 => a - b)
  }
  bucket.indices = indices
  bucket.save()
}

// Absolute fee-free token delta, rounded up for input and down for output.
function delta(a: BigInt, b: BigInt, liquidity: BigInt, token0: boolean, input: boolean): BigInt {
  let distance = a.gt(b) ? a.minus(b) : b.minus(a)
  let n = liquidity.times(distance)
  if (token0) n = n.times(Q96)
  let d = token0 ? a.times(b) : Q96
  return input ? ceilDiv(n, d) : n.div(d)
}

// SwapFee carries only the initial rate. Recover the aggregate from the observed
// transfer and CL curve across (minTick, maxTick], including zero-liquidity gaps.
export function swapFeeRaw(
  pool: Pool,
  endTick: i32,
  endPrice: BigInt,
  amount: BigInt,
  token0: boolean,
  input: boolean,
): BigInt {
  let start = pool.tick.toI32()
  let down = endTick < start
  let low = down ? endTick : start
  let high = down ? start : endTick
  let price = pool.sqrtPrice
  let liquidity = pool.liquidity
  let total = ZERO_BI
  let first = (low + 1) >> 10
  let last = high >> 10
  for (let k = first; low < high && k <= last; k++) {
    let bucket = TickBucket.load(bucketKey(pool.id, down ? last - (k - first) : k))
    if (bucket == null) continue
    let indices = bucket.indices
    for (let j = 0; j < indices.length; j++) {
      let i = indices[down ? indices.length - 1 - j : j]
      if (i <= low || i > high) continue
      let tick = Tick.load(pool.id + '#' + i.toString())!
      let next = tickPrice(i)
      total = total.plus(delta(price, next, liquidity, token0, input))
      liquidity = down ? liquidity.minus(tick.liquidityNet) : liquidity.plus(tick.liquidityNet)
      price = next
    }
  }
  total = total.plus(delta(price, endPrice, liquidity, token0, input))
  let fee = input ? amount.minus(total) : total.minus(amount)
  return fee.lt(ZERO_BI) ? ZERO_BI : fee
}
