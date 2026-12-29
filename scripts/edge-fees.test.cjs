// Run with node --test scripts/edge-fees.test.cjs. Use native bigint as the Graph host.
const test = require('node:test')
const assert = require('node:assert/strict')
const ts = require('typescript')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const root = path.join(__dirname, '../subgraphs/analytics')
const bi = (n) => new Integer(BigInt(n))
class Integer {
  constructor(n) {
    this.n = n
  }
  static fromString(s) {
    return bi(s)
  }
  toI32() {
    return Number(this.n)
  }
  plus(b) {
    return bi(this.n + b.n)
  }
  minus(b) {
    return bi(this.n - b.n)
  }
  times(b) {
    return bi(this.n * b.n)
  }
  div(b) {
    return bi(this.n / b.n)
  }
  gt(b) {
    return this.n > b.n
  }
  lt(b) {
    return this.n < b.n
  }
  equals(b) {
    return this.n === b.n
  }
}
const buckets = new Map(),
  ticks = new Map()
class TickBucket {
  constructor(id) {
    this.id = id
  }
  static load(id) {
    return buckets.get(id) ?? null
  }
  save() {
    buckets.set(this.id, this)
  }
}
const modules = {
  '@graphprotocol/graph-ts': { BigInt: Integer },
  '../types/schema': { TickBucket, Tick: { load: (id) => ticks.get(id) } },
  './constants': { ONE_BI: bi(1), ZERO_BI: bi(0) },
}
const source = fs.readFileSync(path.join(root, 'src/utils/tickFees.ts'), 'utf8')
const api = {}
vm.runInNewContext(ts.transpile(source, { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS }), {
  exports: api,
  require: (id) => modules[id],
})
const Q = 1n << 96n
test('Q64.96 price vectors', () => {
  for (const [t, p] of [
    [-887272, 4295128739n],
    [-1, 79224201403219477170569942574n],
    [0, Q],
    [1, 79232123823359799118286999568n],
    [887272, 1461446703485210103287273052203988822378723970342n],
  ]) {
    assert.equal(api.tickPrice(t).n, p)
  }
})
test('multiple rates including zero, both directions, both fee tokens and removal', () => {
  const L = 1000000000000000000n
  for (const t of [60, -60]) {
    const tick = {
      pool: 'a',
      tickIdx: bi(t),
      liquidityNet: bi(L),
      liquidityGross: bi(L),
      hasCustomFee: true,
      feeBelow: bi(0),
      feeAbove: bi(500),
    }
    ticks.set('a#' + t, tick)
    api.updateBoundary(tick)
    api.updateBoundary(tick)
  }
  for (const down of [true, false])
    for (const input of [true, false]) {
      const token0 = input === down
      const points = [-120, -60, 60, 120]
      if (down) points.reverse()
      const pool = {
        id: 'a',
        tick: bi(points[0]),
        sqrtPrice: api.tickPrice(points[0]),
        liquidity: bi(down ? 3n * L : L),
      }
      let expected = 0n,
        observed = 0n
      for (let i = 0; i < 3; i++) {
        const a = api.tickPrice(points[i]).n,
          b = api.tickPrice(points[i + 1]).n
        const liquidity = L * BigInt(down ? 3 - i : i + 1)
        const n = (down ? a - b : b - a) * liquidity * (token0 ? Q : 1n),
          d = token0 ? a * b : Q
        const amount = input ? (n + d - 1n) / d : n / d
        const rate = [500n, 0n, 3000n][i],
          den = input ? 1000000n - rate : 1000000n
        const fee = (amount * rate + den - 1n) / den
        expected += fee
        observed += input ? amount + fee : amount - fee
      }
      assert.equal(api.swapFeeRaw(pool, points[3], api.tickPrice(points[3]), bi(observed), token0, input).n, expected)
    }
  const boundary = ticks.get('a#-60')
  boundary.liquidityGross = bi(0)
  api.updateBoundary(boundary)
  assert.equal(boundary.hasCustomFee, false)
  assert.equal(boundary.feeAbove.n, 0n)
  assert.equal(buckets.get('a#-1').indices.length, 0)
})
test('edge only indexes the nonce-bearing creation event', () => {
  const yaml = fs.readFileSync(path.join(root, 'subgraph.template.yaml'), 'utf8')
  assert.match(yaml, /event: PoolWithNonce\(indexed address,indexed address,indexed uint160,address\)/)
  assert.doesNotMatch(yaml, /event: (Custom)?Pool\(/)
  assert.match(yaml, /event: TickFees\(indexed int24,uint16,uint16,bool\)/)
})
