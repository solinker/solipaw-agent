import type { Metadata } from 'next'
import { getRequestLocale } from '@/i18n/request-locale'
import { StartPage } from './_components/start-page'
import { BRAND_NAME } from '@/lib/brand'

export async function generateMetadata(): Promise<Metadata> {
  return {
    title: (await getRequestLocale()) === 'en-US' ? `Browser start page · ${BRAND_NAME}` : '浏览器启动页 · 巧狸',
    referrer: 'no-referrer',
    robots: { index: false, follow: false },
  }
}

/**
 * 内置浏览器的启动页（参考 AdsPower 的启动页）：指纹管理里直接打开浏览器时，第一个标签页打开这里。
 * 配置信息在地址的 `#` 后面（`@solipaw/contracts` 的 `startPageUrl`），不发给服务器；出口和指纹在浏览器里检测。
 */
export default function StartRoute() {
  return <StartPage />
}
