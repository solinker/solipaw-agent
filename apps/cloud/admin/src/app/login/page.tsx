import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@solipaw/ui/components/card'
import { SolipawLogo } from '@solipaw/ui/components/solipaw-logo'
import { LoginForm } from './login-form'

export default function LoginPage() {
  return <main className="mx-auto grid min-h-svh max-w-md content-center gap-6 p-5">
    <div className="flex items-center gap-3"><SolipawLogo className="size-11" />
      <div><p className="font-semibold">巧狸</p><p className="text-xs text-muted-foreground">运营后台</p></div></div>
    <Card>
      <CardHeader><CardTitle><h1>管理员登录</h1></CardTitle><CardDescription>使用你的管理员账号进入运营后台。</CardDescription></CardHeader>
      <CardContent><LoginForm /></CardContent>
    </Card>
  </main>
}
