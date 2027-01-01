import type { Metadata } from 'next'
import { SystemTheme } from '@/components/system-theme'
import './globals.css'

export const metadata: Metadata = {
  title: { default: '巧狸 运营后台', template: '%s · SoliPaw' },
  icons: { icon: [
    { url: '/favicon.ico', sizes: '16x16 32x32 48x48', type: 'image/x-icon' },
    { url: '/solipaw.png', sizes: '128x128', type: 'image/png' },
  ] },
  robots: { index: false, follow: false },
}

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="zh-CN"><body className="min-h-svh bg-background text-foreground antialiased"><SystemTheme />{children}</body></html>
}
