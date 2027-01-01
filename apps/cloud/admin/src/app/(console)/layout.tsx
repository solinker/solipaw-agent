import { requireAdmin } from '@/server/session'
import { ConsoleShell } from '@/components/console-shell'

export default async function ConsoleLayout({ children }: { children: React.ReactNode }) {
  const admin = await requireAdmin()
  return <ConsoleShell name={admin.name}>{children}</ConsoleShell>
}
