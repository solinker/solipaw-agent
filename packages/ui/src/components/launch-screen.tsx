'use client'

import type { ReactNode, Ref } from 'react'
import { useUiText } from '../ui-text'
import { LaunchIndicator } from './launch-mark'

/** 网页首屏的加载层，保留桌面窗口顶部的拖拽区域。 */
export function LaunchScreen({ children, ref }: { children: ReactNode; ref?: Ref<HTMLDivElement> }) {
  const t = useUiText()
  return (
    <div
      ref={ref}
      data-slot="launch-screen"
      role="status"
      aria-label={t('正在加载…')}
      className="bg-background fixed inset-0 z-[100] flex flex-col items-center justify-center transition-opacity duration-200 ease-out select-none"
    >
      <div className="desktop-drag-region absolute inset-x-0 top-0 h-13" />
      <LaunchIndicator />
      {children}
    </div>
  )
}
