import { AuthWindowBar } from '../../_components/auth-window-bar'
import { AuthBrandShowcase } from './auth-brand-showcase'

export function AuthShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="bg-background relative isolate flex min-h-dvh flex-col overflow-x-clip">
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10">
        <div className="absolute inset-x-0 top-0 h-[520px] bg-[radial-gradient(ellipse_60%_55%_at_50%_0%,color-mix(in_srgb,var(--primary)_12%,transparent),transparent)]" />
        <div className="absolute inset-0 bg-[radial-gradient(var(--border)_1px,transparent_1px)] [mask-image:radial-gradient(ellipse_75%_65%_at_50%_30%,black,transparent)] bg-size-[22px_22px] opacity-65" />
      </div>
      <AuthWindowBar className="bg-transparent" />
      <main className="flex flex-1 items-start justify-center px-4 pt-4 pb-8 sm:px-8 sm:pt-6 sm:pb-10 lg:items-center lg:py-10">
        <div className="mx-auto grid w-full max-w-5xl items-center gap-10 lg:grid-cols-[minmax(0,448px)_minmax(0,1fr)] lg:justify-between xl:gap-14">
          <div className="w-full min-w-0">{children}</div>
          <AuthBrandShowcase />
        </div>
      </main>
    </div>
  )
}
