import { cn } from '../lib/utils'

// 仅 Web 和运营后台提供这些地址，避免将 URL 编进桌面离线页共用的样式表。
const mark = "url('/brand/solipaw/mark.svg')"
const artwork = {
  mark: { backgroundImage: mark },
  compact: { backgroundImage: "url('/brand/solipaw/mark-compact.svg')" },
  tile: { backgroundImage: "url('/brand/solipaw/logo.png')" },
  mono: { maskImage: mark },
}

export function SolipawLogo({
  className,
  variant = 'mark',
}: {
  className?: string
  variant?: keyof typeof artwork
}) {
  return (
    <span
      aria-hidden="true"
      style={artwork[variant]}
      className={cn(
        'inline-block size-8 shrink-0 bg-contain bg-center bg-no-repeat',
        variant === 'mono' && 'bg-current mask-contain mask-center mask-no-repeat',
        className
      )}
    />
  )
}
