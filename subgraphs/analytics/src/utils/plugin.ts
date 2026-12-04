import { Address } from '@graphprotocol/graph-ts'
import { Plugin as PluginABI } from '../types/templates/Pool/Plugin'

// Beacon plugins always list this module, it only gates trades once a registry is set
const PERMISSIONED_POOL_MODULE = 'Permissioned Pool Plugin'

export function readActiveModules(pluginAddress: Address): string[] {
  let contract = PluginABI.bind(pluginAddress)
  let modulesCall = contract.try_getActiveModuleNames()
  if (modulesCall.reverted) return ['None']

  // Reverts on plugins without the permissioned pool module
  let registryCall = contract.try_getAllowlistCheckerRegistry()
  let kycOn = !registryCall.reverted && !registryCall.value.equals(Address.zero())

  let modules = modulesCall.value
  let result: string[] = []
  for (let i = 0; i < modules.length; i++) {
    if (modules[i] == PERMISSIONED_POOL_MODULE && !kycOn) continue
    result.push(modules[i])
  }
  return result
}
