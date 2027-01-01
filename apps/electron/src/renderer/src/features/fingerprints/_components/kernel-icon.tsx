import { cn } from '@solipaw/ui/lib/utils'

/** 旁边始终带内核名称，图标只作快速辨认。 */
export function KernelIcon({ firefox, className }: { firefox: boolean; className?: string }) {
  return (
    <svg data-kernel={firefox ? 'firefox' : 'chromium'} aria-hidden="true" viewBox="0 0 24 24" className={cn('size-4 shrink-0', className)}>
      {firefox ? (
        <>
          <circle cx="12" cy="13" r="8" fill="#8254db" />
          <path fill="#ff7828" d="M13 1c7 3 10 7 10 12a11 11 0 1 1-21-5L2 4l4 2 4-2-1 4 4 2-2 2-3 .5A5 5 0 1 0 17 9c0 2-1 3-2 3 1-4-4-6-2-11Z" />
          <path fill="#ffbb30" d="M2 8c-1 8 9 14 16 9-4 7-17 5-16-9Z" />
        </>
      ) : (
        <>
          <path fill="#478bea" d="M2.5 6.5A11 11 0 0 1 21.5 6.5H12a5.5 5.5 0 0 0-5 3.2Z" />
          <path fill="#235cb4" d="M2 7.5A11 11 0 0 0 11.5 23l4.6-8a5.5 5.5 0 0 1-8.9-.3Z" />
          <path fill="#79b6ff" d="M22 7.5A11 11 0 0 1 13 23l3.8-8.3a5.5 5.5 0 0 0-1.6-7.2Z" />
          <circle cx="12" cy="12" r="4.2" fill="#3278da" />
        </>
      )}
    </svg>
  )
}
