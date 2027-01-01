'use client'
import { Button } from '@solipaw/ui/components/button'
import { Notice } from '@/components/ops-ui'
export default function ConsoleError({ reset }: { reset: () => void }) {
  return <div className="space-y-4" role="region" aria-label="页面加载失败"><Notice error>暂时无法加载这个页面。</Notice><Button onClick={reset}>重试</Button></div>
}
