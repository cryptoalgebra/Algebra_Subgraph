/* eslint-disable prefer-const */
import { BigDecimal } from '@graphprotocol/graph-ts'

// Addresses for Robinhood Chain analytics + farming subgraph (all lowercase to match graph-ts toHexString())
export const FACTORY_ADDRESS = '0xf03875b5ec5eac83cab83a6c2ab17844304aa7a0'
export const NONFUNGIBLE_POSITION_MANAGER_ADDRESS = '0xf2c72d4ea4b3d54652df182eda49b082678d02e3'

export const REFERENCE_TOKEN = '0x0bd7d308f8e1639fab988df18a8011f41eacad73' // WETH
export const STABLE_TOKEN_POOL = '0x49ffa9b5cb6c94b2fc99e8649c3e4c18f619e149' // WETH/USDG pool

// Minimum reference token locked in pool for pricing calculations
export const MINIMUM_NATIVE_LOCKED = BigDecimal.fromString('0.01')

// Token lists for tracking volume and liquidity
export const WHITELIST_TOKENS: string[] = [
  '0x0bd7d308f8e1639fab988df18a8011f41eacad73', // WETH
  '0x5fc5360d0400a0fd4f2af552add042d716f1d168'  // USDG
]

// Stable coins for USD pricing (tokens with stable $1 value)
export const STABLE_COINS: string[] = [
  '0x5fc5360d0400a0fd4f2af552add042d716f1d168'  // USDG
]

// Farming contract
export const ETERNAL_FARMING_ADDRESS = '0xc8a85fd6511bf875646b3632aedd60d5752610bc'
export const LIMIT_ORDER_ADDRESS = '0x0000000000000000000000000000000000000000'
