import { AuthShell } from './_components/auth-shell'

export default async function AuthLayout({ children }: { children: React.ReactNode }) {
  return <AuthShell>{children}</AuthShell>
}
