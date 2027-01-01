import { useEffect, useState } from 'react'
import { HashRouter } from 'react-router-dom'
import { Toaster } from '@solipaw/ui/components/toast'
import { TooltipProvider } from '@solipaw/ui/components/tooltip'
import type { ShellState } from '@solipaw/api/desktop/bridge'
import { AppearanceProvider } from './components/appearance-provider'
import { Startup } from './components/startup'
import { LocaleProvider } from './i18n/locale-provider'
import { useColorScheme } from './lib/appearance'
import { desktop } from './lib/desktop'
import { AccountProvider } from './providers/account-provider'
import { DesktopProvider } from './providers/desktop-provider'
import { DesktopUpdateProvider } from './providers/desktop-update'
import { AppRoutes } from './routes'

function Splash() {
  useColorScheme()
  const [state, setState] = useState<ShellState | null>(null)
  useEffect(() => {
    let active = true
    const stop = desktop().shell.onState(setState)
    void desktop().shell.getState().then(value => { if (active) setState(current => current ?? value) })
    return () => { active = false; stop() }
  }, [])
  return <Startup shell={state} />
}

export function App() {
  if (new URLSearchParams(window.location.search).get('startup') === '1') return <Splash />
  return (
    <HashRouter future={{ v7_relativeSplatPath: true, v7_startTransition: true }}>
      <LocaleProvider>
        <AppearanceProvider>
          <TooltipProvider>
            <DesktopProvider>
              <DesktopUpdateProvider>
                <AccountProvider>
                  <AppRoutes />
                </AccountProvider>
              </DesktopUpdateProvider>
            </DesktopProvider>
            <Toaster />
          </TooltipProvider>
        </AppearanceProvider>
      </LocaleProvider>
    </HashRouter>
  )
}
