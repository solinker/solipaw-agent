import { BRAND_NAME } from '@/lib/brand'

// Payload 管理页单独加载样式，不依赖工作台的 Tailwind。
export function AdminIcon() {
  return <img className="solipaw-brand" src="/brand/solipaw/mark-compact.svg" width={24} height={24} alt={BRAND_NAME} />
}

export function AdminLogo() {
  return (
    <span className="solipaw-brand" style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
      <img src="/brand/solipaw/mark.svg" width={48} height={48} alt="" />
      <img src="/brand/solipaw/wordmark.svg" width={141} height={30} alt={BRAND_NAME} />
    </span>
  )
}
