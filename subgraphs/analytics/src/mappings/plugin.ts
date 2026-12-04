import { Plugin } from '../types/schema'
import { AllowlistCheckerRegistryUpdated } from '../types/templates/AlgebraPlugin/Plugin'
import { readActiveModules } from '../utils/plugin'

// Turning KYC on or off changes the module list without a new Plugin event
export function handleAllowlistCheckerRegistryUpdated(event: AllowlistCheckerRegistryUpdated): void {
  let plugin = Plugin.load(event.address.toHexString())
  if (plugin === null) return
  plugin.activeModules = readActiveModules(event.address)
  plugin.save()
}
