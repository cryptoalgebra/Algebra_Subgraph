/* eslint-disable prefer-const */
import { BigInt, Address } from '@graphprotocol/graph-ts'
import { AlgebraCommunityVault } from '../types/schema'
import {
  AlgebraFee,
  CommunityFeeReceiver,
  AlgebraFeeReceiver
} from '../types/templates/CommunityVault/AlgebraCommunityVault'
import { ZERO_BI, ZERO_ADDRESS } from '../utils/constants'

function getOrCreateVault(vaultAddress: string): AlgebraCommunityVault {
  let vault = AlgebraCommunityVault.load(vaultAddress)
  if (vault === null) {
    vault = new AlgebraCommunityVault(vaultAddress)
    vault.algebraFee = ZERO_BI
    vault.communityFeeReceiver = Address.fromHexString(ZERO_ADDRESS)
    vault.algebraFeeReceiver = Address.fromHexString(ZERO_ADDRESS)
    vault.pools = []
  }
  return vault
}

export function handleAlgebraFee(event: AlgebraFee): void {
  let vault = getOrCreateVault(event.address.toHexString())
  vault.algebraFee = BigInt.fromI32(event.params.newAlgebraFee)
  vault.save()
}

export function handleCommunityFeeReceiver(event: CommunityFeeReceiver): void {
  let vault = getOrCreateVault(event.address.toHexString())
  vault.communityFeeReceiver = event.params.newCommunityFeeReceiver
  vault.save()
}

export function handleAlgebraFeeReceiver(event: AlgebraFeeReceiver): void {
  let vault = getOrCreateVault(event.address.toHexString())
  vault.algebraFeeReceiver = event.params.newAlgebraFeeReceiver
  vault.save()
}
