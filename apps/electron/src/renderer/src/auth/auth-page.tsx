import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { ArrowRightIcon, MailIcon } from 'lucide-react'
import { Button } from '@solipaw/ui/components/button'
import { Checkbox } from '@solipaw/ui/components/checkbox'
import { Field, FieldGroup, FieldLabel } from '@solipaw/ui/components/field'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@solipaw/ui/components/input-group'
import { ScrollArea } from '@solipaw/ui/components/scroll-area'
import { Separator } from '@solipaw/ui/components/separator'
import { Spinner } from '@solipaw/ui/components/spinner'
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@solipaw/ui/components/alert-dialog'
import { useLocale } from '@/i18n/locale-provider'
import { officialUrl } from '@/lib/official-url'
import { useCore } from '@/providers/desktop-provider'
import { AuthHeader } from './auth-header'

function Agreements() {
  const { t } = useLocale()
  return <>
    <a target="_blank" rel="noreferrer" href={officialUrl('/terms')} className="underline decoration-dashed underline-offset-4">{t('用户服务协议')}</a>
    {' '}{t('和')}{' '}
    <a target="_blank" rel="noreferrer" href={officialUrl('/privacy')} className="underline decoration-dashed underline-offset-4">{t('隐私政策')}</a>
  </>
}

type Method = 'email' | 'google' | 'github'
type Props = { onSkip(): void; onSignedIn(): void }

export function AuthPage(props: Props) {
  const { pathname } = useLocation()
  return (
    <div className="bg-background relative isolate flex h-full flex-col overflow-hidden">
      <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-[520px] bg-[radial-gradient(ellipse_60%_55%_at_50%_0%,color-mix(in_srgb,var(--primary)_12%,transparent),transparent)]" />
      <div aria-hidden className="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(var(--border)_1px,transparent_1px)] [mask-image:radial-gradient(ellipse_75%_65%_at_50%_30%,black,transparent)] bg-size-[22px_22px] opacity-65" />
      <AuthHeader />
      <ScrollArea className="min-h-0 flex-1" contentClassName="flex min-h-full flex-col">
        <main className="flex flex-1 items-center justify-center px-4 pt-4 pb-8 sm:px-8 sm:py-10">
          <AuthForm key={pathname} registering={pathname === '/register'} {...props} />
        </main>
      </ScrollArea>
    </div>
  )
}

function AuthForm({ registering, onSkip, onSignedIn }: Props & { registering: boolean }) {
  const { client } = useCore()
  const { t } = useLocale()
  const { state } = useLocation()
  const [email, setEmail] = useState(typeof state?.email === 'string' ? state.email as string : '')
  const [code, setCode] = useState('')
  const [stage, setStage] = useState<'email' | 'code' | 'waiting'>('email')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [agreed, setAgreed] = useState(false)
  const [consent, setConsent] = useState<Method>()
  const [retryAt, setRetryAt] = useState(0)
  const [now, setNow] = useState(Date.now)
  const attempt = useRef(0)
  const complete = useRef(onSignedIn)
  complete.current = onSignedIn
  const remaining = Math.max(0, Math.ceil((retryAt - now) / 1000))
  useEffect(() => {
    if (!remaining) return
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [remaining])
  useEffect(() => () => { attempt.current++ }, [])
  useEffect(() => {
    if (stage !== 'waiting') return
    let active = true
    let timer: ReturnType<typeof setTimeout>
    const poll = async () => {
      const status = await client.account.loginProgress().catch(() => 'waiting')
      if (!active) return
      if (status === 'complete') return complete.current()
      if (status === 'error' || status === 'idle') {
        setStage('email')
        setError('登录已失效，请重新开始。')
        return
      }
      timer = setTimeout(poll, 1500)
    }
    void poll()
    return () => { active = false; clearTimeout(timer) }
  }, [client, stage])

  function cancel() {
    attempt.current++
    setBusy(false)
    setCode('')
    setStage('email')
    setError('')
    void client.account.cancelLogin().catch(() => undefined)
  }

  async function run(method: Method, approved = agreed) {
    if (busy) return
    if (!approved) return setConsent(method)
    const ticket = ++attempt.current
    setBusy(true)
    setError('')
    try {
      if (method === 'email') {
        await client.account.requestEmailCode({ email: email.trim(), purpose: registering ? 'register' : 'login' })
        if (ticket !== attempt.current) return
        setCode('')
        setStage('code')
        setNow(Date.now())
        setRetryAt(Date.now() + 60_000)
      } else {
        if (method === 'google') {
          const result = await client.account.googleStart()
          if (ticket !== attempt.current) return
          if (result.status === 'signedIn') return onSignedIn()
          if (result.status === 'signedOut' && result.google.status === 'error') throw new Error(result.google.message)
        } else await client.account.githubStart()
        if (ticket === attempt.current) setStage('waiting')
      }
    } catch (cause) {
      if (ticket === attempt.current) setError(cause instanceof Error ? cause.message : '登录失败，请重试。')
    } finally {
      if (ticket === attempt.current) setBusy(false)
    }
  }
  async function submit(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    if (stage === 'email') return run('email')
    if (stage !== 'code' || code.length !== 6) return
    const ticket = ++attempt.current
    setBusy(true)
    setError('')
    try {
      const status = await client.account.verifyEmailCode({ code })
      if (ticket !== attempt.current) return
      if (status === 'complete') onSignedIn()
      else if (status === 'waiting') setStage('waiting')
      else setError('登录已失效，请重新开始。')
    } catch (cause) {
      if (ticket === attempt.current) setError(cause instanceof Error ? cause.message : '登录失败，请重试。')
    } finally {
      if (ticket === attempt.current) setBusy(false)
    }
  }
  const waiting = stage === 'waiting'
  return (
    <div className="mx-auto w-full max-w-[440px]">
      <section aria-labelledby="auth-title" className="animate-in fade-in-0 slide-in-from-bottom-1 animation-duration-300 border-border/80 dark:bg-card dark:border-border rounded-2xl border bg-white/85 p-6 shadow-[0_12px_36px_-16px_rgba(20,20,19,0.08)] backdrop-blur-xs sm:p-7 dark:shadow-none">
        <div className="mb-6">
          <h1 id="auth-title" className="font-display text-[28px] leading-tight font-semibold tracking-[-0.02em] text-balance sm:text-3xl">
            {t(waiting ? '完成身份验证' : stage === 'code' ? '验证你的邮箱' : registering ? '创建你的账号' : '欢迎回来')}
          </h1>
          <p className="text-muted-foreground mt-2.5 text-sm leading-6 text-pretty">
            {stage === 'code' ? t('验证码已发送至 {email}', { email }) :
              t(waiting ? '请在系统浏览器中完成授权，完成后将自动返回。' : registering ? '使用邮箱注册，完成邮箱验证后即可开始使用。' : '登录你的 巧狸 账号以继续。')}
          </p>
        </div>
        {waiting ? <div className="flex flex-col items-center gap-5"><Spinner /><Button className="w-full" variant="outline" onClick={cancel}>{t('取消')}</Button></div> : (
          <>
            {stage === 'email' && <>
              <div className="space-y-3">
                {(['google', 'github'] as const).map(provider => (
                  <Button type="button" key={provider} variant="outline" disabled={busy} onClick={() => void run(provider)}
                    className="relative min-h-11 w-full border-[#747775] bg-white px-[42px] text-center text-sm font-medium whitespace-normal text-[#1F1F1F] hover:bg-[#F2F2F2] dark:border-[#8E918F]/60 dark:bg-[#131314] dark:text-[#E3E3E3] dark:hover:bg-[#1f1f21]">
                    {provider === 'google'
                      ? <img src="/brand/google-g.png" alt="" className="absolute left-3 size-5" />
                      : <img src="/brand/github-mark.png" alt="" className="absolute left-[9px] size-[26px] mix-blend-multiply dark:mix-blend-screen dark:invert" />}
                    {t(provider === 'google' ? '使用 Google 继续' : '使用 GitHub 继续')}
                  </Button>
                ))}
              </div>
              <div className="text-muted-foreground my-5 flex items-center gap-3 text-xs">
                <Separator className="flex-1" />{t('或使用邮箱')}<Separator className="flex-1" />
              </div>
            </>}
            <form onSubmit={submit} aria-labelledby="auth-title" aria-busy={busy}>
              <FieldGroup className="gap-4">
                {stage === 'email' ? (
                  <Field>
                    <FieldLabel htmlFor="auth-email">{t('邮箱')}</FieldLabel>
                    <InputGroup className="h-11 bg-white dark:bg-input-background">
                      <InputGroupAddon className="pl-3.5"><MailIcon aria-hidden /></InputGroupAddon>
                      <InputGroupInput id="auth-email" type="email" name="email" autoComplete="email" autoCapitalize="none" spellCheck={false}
                        maxLength={254} required placeholder={registering ? 'you@gmail.com' : 'you@example.com'} disabled={busy}
                        value={email} onChange={event => { setEmail(event.target.value); setError('') }} className="h-full" />
                    </InputGroup>
                  </Field>
                ) : (
                  <Field>
                    <FieldLabel htmlFor="auth-code">{t('邮箱验证码')}</FieldLabel>
                    <InputGroup className="h-11 bg-white dark:bg-input-background">
                      <InputGroupInput id="auth-code" autoFocus inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" required
                        placeholder="000000" disabled={busy} className="h-full text-center text-lg font-medium tracking-[0.4em] tabular-nums"
                        value={code} onChange={event => { setCode(event.target.value.replace(/\D/g, '').slice(0, 6)); setError('') }} />
                    </InputGroup>
                    <div className="flex justify-between gap-3">
                      <Button variant="link" type="button" size="sm" disabled={busy} onClick={cancel}>{t('更换邮箱')}</Button>
                      <Button variant="link" type="button" size="sm" disabled={busy || remaining > 0} onClick={() => void run('email')}>
                        {remaining ? t('{seconds} 秒后重试', { seconds: remaining }) : t('重新发送验证码')}
                      </Button>
                    </div>
                  </Field>
                )}
                {error && <p role="alert" className="text-destructive text-sm leading-5">{t(error)}</p>}
                <Button type="submit" className="mt-1 h-11 w-full text-sm" disabled={busy || (stage === 'code' && code.length !== 6)}>
                  {busy ? <Spinner /> : <>{t(stage === 'email' ? '获取验证码' : registering ? '创建账号' : '登录')}<ArrowRightIcon aria-hidden data-icon="inline-end" /></>}
                </Button>
                {stage === 'email' && <div className="-mt-1 flex items-start gap-2 text-xs leading-5">
                  <Checkbox checked={agreed} onCheckedChange={value => setAgreed(value === true)} id="auth-legal-consent" disabled={busy} className="border-muted-foreground/45 bg-background mt-0.5" />
                  <div className="text-muted-foreground"><label htmlFor="auth-legal-consent">{t('已阅读并同意')}</label> <Agreements /></div>
                </div>}
              </FieldGroup>
            </form>
            <div className="border-border/60 text-muted-foreground mt-6 flex flex-wrap items-center justify-center gap-x-1 border-t pt-4 text-sm">
              {t(registering ? '已有账号？' : '还没有账号？')}
              <Button nativeButton={false} variant="link" disabled={busy} className="text-foreground hover:text-primary h-9 px-1 font-medium"
                render={<Link to={registering ? '/login' : '/register'} state={{ email }} onClick={() => { if (stage === 'code') cancel() }} />}>
                {t(registering ? '登录' : '创建账号')}
              </Button>
            </div>
          </>
        )}
      </section>
      <div className="mt-4 text-center">
        <Button type="button" variant="link" data-testid="skip-login" className="text-muted-foreground hover:text-foreground text-sm"
          onClick={() => { if (busy || stage !== 'email') cancel(); onSkip() }}>
          {t('跳过登录，直接使用')}<ArrowRightIcon aria-hidden data-icon="inline-end" />
        </Button>
      </div>
      <AlertDialog open={Boolean(consent)} onOpenChange={open => { if (!open) setConsent(undefined) }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('服务协议与隐私政策')}</AlertDialogTitle>
            <AlertDialogDescription>{t('请先阅读并同意')} <Agreements />
              {t(registering ? '，同意后将自动勾选并继续注册。' : '，同意后将自动勾选并继续登录。')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('暂不同意')}</AlertDialogCancel>
            <AlertDialogAction onClick={() => { setAgreed(true); if (consent) void run(consent, true) }}>
              {t(registering ? '同意并注册' : '同意并登录')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
