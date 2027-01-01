import { SolipawLogo } from './solipaw-logo'

/** The campaign editor and the workbench use the same layout, including one-sided rewards. */
export function RewardTickets({ rewards, unit }: {
  rewards: readonly { label: string; value: number; mine: boolean }[]
  unit: string
}) {
  if (!rewards.length) return null
  return (
    <div className="@container flex justify-center gap-1 px-1 py-3 text-center">
      {rewards.map(({ label, value, mine }) =>
        <div key={label} className={`relative min-w-0 max-w-48 flex-1 overflow-hidden rounded-2xl px-2 py-3 shadow-sm @sm:mx-1 @sm:px-5 @sm:py-4 ${mine
          ? 'bg-primary text-primary-foreground -rotate-3'
          : 'bg-card text-card-foreground ring-brand/30 rotate-3 ring-1'}`}>
          <SolipawLogo variant="mono" className="absolute -top-1 -right-1 size-12 rotate-12 opacity-10" />
          <p className="text-sm font-medium">{label}</p>
          <strong className={`font-display block py-1 leading-tight font-bold tabular-nums wrap-anywhere ${value > 9999 ? 'text-xl @sm:text-3xl' : 'text-4xl @sm:text-5xl'}`}>{value}</strong>
          <p className="mt-1 border-t border-dashed border-current/25 pt-2 text-xs">{unit}</p>
        </div>)}
    </div>
  )
}
