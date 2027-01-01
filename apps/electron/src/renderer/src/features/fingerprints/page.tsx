import { useCoreQuery } from '@/providers/desktop-provider'
import { useBrowserSettings } from '../_hooks/use-browser-settings'
import { FingerprintManager } from './_components/fingerprint-manager'

export function FingerprintsPage() {
  const mirror = useCoreQuery(core => core.browsers.mirrorAvailable())
  const state = useBrowserSettings()
  return <FingerprintManager state={state} mirrorEnabled={mirror.data === true} />
}
