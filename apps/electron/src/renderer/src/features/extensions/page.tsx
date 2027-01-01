import { useBrowserSettings } from '../_hooks/use-browser-settings'
import { ExtensionsManager } from './_components/extensions-manager'

export function ExtensionsPage() {
  return <ExtensionsManager state={useBrowserSettings()} />
}
