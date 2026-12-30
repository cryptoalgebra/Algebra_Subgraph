/* eslint-disable prefer-const */
import { BigDecimal} from '@graphprotocol/graph-ts'

// Addresses for analytics subgraph 
export const FACTORY_ADDRESS = '0x4faa52749ed85FF69d73ddfBDf5Fd623aa3356Bc'
export const NONFUNGIBLE_POSITION_MANAGER_ADDRESS = '0x076C2027A6534F00b4EB94E475E2A24e37B9D2E1'

export const REFERENCE_TOKEN = '0x39dBED3a2bd333467115dE45665cC57F813C4571' // Wrapped Native Token
export const STABLE_TOKEN_POOL = '0x13df6824FAA3E2a153122cD1f2B1aF85C5c038fc' // WETH/USDG pool, pair nonce 0 (CREATE2)

// Minimum reference token locked in pool for pricing calculations
export const MINIMUM_NATIVE_LOCKED = BigDecimal.fromString('100')

// Token lists for tracking volume and liquidity
export const WHITELIST_TOKENS: string[] = [
  '0x13df6824FAA3E2a153122cD1f2B1aF85C5c038fc', // WETH
  '0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168'  // USDG
]

// Stable coins for USD pricing (tokens with stable $1 value)
export const STABLE_COINS: string[] = [
  '0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168'  // USDG
]
