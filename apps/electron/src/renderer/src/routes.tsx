import { Component, lazy, Suspense, useCallback, useEffect, useState, type ReactNode } from 'react'
import { Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { Button } from '@solipaw/ui/components/button'
import { Spinner } from '@solipaw/ui/components/spinner'
import { WORKBENCH_HOME } from '@solipaw/api/desktop/bridge'
import { KernelDownloadToast } from './features/_components/kernel-download-toast'
import { ProxySetup } from './features/_components/proxy-setup'
import { ProxiesPage } from './features/proxies/page'
import { useAccount } from './providers/account-provider'
import { useLocale } from './i18n/locale-provider'
import { useFormErrorToast } from './hooks/use-error-toast'
import { createReport, reportClientError } from './lib/client-error'
import { WorkbenchShell } from './shell/workbench-shell'

const AuthPage = lazy(async () => ({ default: (await import('./auth/auth-page')).AuthPage }))
const ChatPage = lazy(async () => ({ default: (await import('./chat/page')).ChatPage }))
const AgentsPage = lazy(async () => ({ default: (await import('./agents/page')).AgentsPage }))
const WorkflowsPanel = lazy(async () => ({ default: (await import('./workflows')).WorkflowsPanel }))
const FingerprintsPage = lazy(async () => ({ default: (await import('./features/fingerprints/page')).FingerprintsPage }))
const ExtensionsPage = lazy(async () => ({ default: (await import('./features/extensions/page')).ExtensionsPage }))
const SettingsPage = lazy(async () => ({ default: (await import('./settings/page')).SettingsPage }))
const welcomeKey = 'solipaw.welcome.complete'

function Recovery() {
  const { t } = useLocale()
  return <div className="flex h-full items-center justify-center gap-4">
    <p role="alert">{t('这部分暂时无法显示')}</p>
    <Button variant="outline" onClick={() => window.location.reload()}>{t('重新加载')}</Button>
  </div>
}

class PageBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  componentDidCatch(error: Error) { reportClientError(createReport({ source: 'boundary', area: 'desktop', error })) }
  render() { return this.state.failed ? <Recovery /> : this.props.children }
}

function Loading() {
  return <div className="flex h-full items-center justify-center"><Spinner /></div>
}

function Workbench() {
  return <WorkbenchShell>
    <KernelDownloadToast />
    <ProxySetup>
      {location => <PageBoundary key={location.pathname.split('/')[1]}>
        <Suspense fallback={<Loading />}>
          <Routes location={location}>
            <Route path="/fingerprints" element={<FingerprintsPage />} />
            <Route path="/proxies" element={<ProxiesPage />} />
            <Route path="/extensions" element={<ExtensionsPage />} />
            <Route path="/chat/:id?" element={<ChatPage />} />
            <Route path="/plugins/*" element={<AgentsPage />} />
            <Route path="/workflows" element={<WorkflowsPanel />} />
            <Route path="*" element={<Navigate to={WORKBENCH_HOME} replace />} />
          </Routes>
        </Suspense>
      </PageBoundary>}
    </ProxySetup>
  </WorkbenchShell>
}

export function AppRoutes() {
  const { status, refresh, selectLocation } = useAccount()
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const report = useFormErrorToast()
  const [introduced, setIntroduced] = useState(() => localStorage.getItem(welcomeKey) === '1')
  const complete = useCallback(() => {
    localStorage.setItem(welcomeKey, '1')
    setIntroduced(true)
  }, [])
  useEffect(() => { if (status === 'signedIn') complete() }, [status, complete])
  const onSkip = useCallback(() => {
    void selectLocation('local').then(complete, (cause: unknown) => report(cause instanceof Error ? cause.message : '打开失败'))
  }, [selectLocation, complete, report])
  const onSignedIn = useCallback(() => {
    complete()
    void refresh().then(() => navigate(WORKBENCH_HOME, { replace: true }))
  }, [complete, navigate, refresh])

  const auth = pathname === '/login' || pathname === '/register'
  if (status === 'signedIn' && auth) return <Navigate replace to={WORKBENCH_HOME} />
  if (!auth && !introduced && status === 'signedOut') return <Navigate replace to="/login" />
  return <PageBoundary>
    <Suspense fallback={<Loading />}>
      {auth ? <AuthPage onSkip={onSkip} onSignedIn={onSignedIn} />
        : pathname === '/settings' || pathname.startsWith('/settings/') ? <SettingsPage /> : <Workbench />}
    </Suspense>
  </PageBoundary>
}
