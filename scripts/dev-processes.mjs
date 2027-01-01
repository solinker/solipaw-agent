import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { setTimeout as delay } from 'node:timers/promises'
import { checkExistingDatabase } from './setup-local.mjs'

export async function checkPort(origin) {
  const { hostname, port } = new URL(origin)
  const server = createServer()
  server.listen(Number(port), hostname.replace(/^\[|\]$/g, ''))
  try {
    await once(server, 'listening')
  } catch (error) {
    if (error.code === 'EADDRINUSE')
      throw new Error(`${origin} 已被占用，请先关闭已有服务或更换端口。`)
    throw error
  } finally {
    server.close()
  }
}

async function waitForHttp(url, timeout, signal, timeoutMessage) {
  const deadline = Date.now() + timeout
  const requestSignal = globalThis.AbortSignal.any([
    signal,
    globalThis.AbortSignal.timeout(timeout),
  ])
  while (Date.now() < deadline) {
    const response = await globalThis
      .fetch(url, {
        redirect: 'error',
        signal: globalThis.AbortSignal.any([requestSignal, globalThis.AbortSignal.timeout(10_000)]),
      })
      .catch(() => null)
    if (response) return response
    await delay(300, undefined, { signal: requestSignal }).catch(() => {})
    signal.throwIfAborted()
  }
  throw new Error(timeoutMessage)
}

async function waitForCloud(origin, signal) {
  const response = await waitForHttp(
    new URL('/api/app-version', origin),
    90_000,
    signal,
    '等待本机 Cloud 启动超时。'
  )
  const info = await response.json().catch(() => null)
  if (!response.ok || info?.build !== 'dev')
    throw new Error('本机 Cloud 未就绪，请检查端口和 Cloud 启动日志。')
}

async function waitForAdminTunnel(origin, signal) {
  const response = await waitForHttp(
    new URL('/api/admin/fingerprint-quotas', origin),
    20_000,
    signal,
    '等待 Admin SSH 隧道超时，请检查 SSH 和服务器的 Cloud 端口。'
  )
  await response.body?.cancel()
  if (response.status !== 401)
    throw new Error(
      `SSH 隧道内的管理 API 返回 HTTP ${response.status}，预期为未登录的 401，请检查转发目标。`
    )
}

async function checkPublicCloud(origin, signal) {
  const response = await globalThis
    .fetch(new URL('/api/app-version', origin), {
      redirect: 'error',
      signal: globalThis.AbortSignal.any([signal, globalThis.AbortSignal.timeout(15000)]),
    })
    .catch(() => null)
  const info = await response?.json().catch(() => null)
  if (!response?.ok || typeof info?.build !== 'string' || !info.build || info.build === 'dev')
    throw new Error('公网 Cloud 版本检查失败，请检查站点地址和部署状态。')
  console.log(`公网 Cloud 已就绪 → ${origin}`)
}

async function waitForDatabase(connection, signal) {
  const deadline = Date.now() + 20000
  while (true) {
    signal.throwIfAborted()
    try {
      await checkExistingDatabase(new URL(connection))
      return
    } catch (error) {
      if (error.code === 'SCHEMA_NOT_READY')
        throw new Error('正式库与当前代码版本不兼容，已停止启动，不执行迁移。')
      if (error.code !== 'ECONNREFUSED' || Date.now() >= deadline)
        throw new Error('正式库连接检查失败，请检查 SSH 转发、数据库账号及读取权限。')
      // Only retry while ssh is still binding. A failed login or query is final.
      await delay(250, undefined, { signal })
    }
  }
}

// 每个长期服务拥有自己的进程组，停止时一并关闭 Next 和 Electron 的子进程。
export async function serve({ cloud, jobs, tunnels = [], publicCloud }) {
  const controller = new globalThis.AbortController()
  const { signal } = controller
  const tunnelsStarted = []
  const appsStarted = []
  const stop = () => controller.abort()
  const start = ({ name, command = process.execPath, args, env, cwd }, required = false) => {
    const child = spawn(command, args, {
      cwd,
      env,
      stdio: 'inherit',
      detached: process.platform !== 'win32',
    })
    const done = new Promise((resolve) => {
      child.once('error', (error) => {
        controller.abort(error)
        resolve()
      })
      child.once('exit', (code, reason) => {
        if (code === 0 && !required) stop()
        else controller.abort(new Error(`${name} 已退出（${reason ?? code}）`))
        resolve()
      })
    })
    const group = required ? tunnelsStarted : appsStarted
    group.push({ child, done })
  }
  const signals = ['SIGINT', 'SIGTERM', 'SIGHUP']
  for (const name of signals) process.on(name, stop)
  try {
    if (publicCloud) await checkPublicCloud(publicCloud, signal)
    for (const tunnel of tunnels) {
      await checkPort(tunnel.origin)
      signal.throwIfAborted()
      start(tunnel, true)
      if (tunnel.kind === 'database') await waitForDatabase(cloud.env.DATABASE_URL, signal)
      else await waitForAdminTunnel(tunnel.origin, signal)
      console.log(tunnel.name + '已就绪。')
    }
    signal.throwIfAborted()
    if (cloud) {
      start(cloud)
      if (jobs.length) await waitForCloud(cloud.env.NEXT_PUBLIC_SERVER_URL, signal)
    }
    signal.throwIfAborted()
    for (const job of jobs) start(job)
    if (appsStarted.length && !signal.aborted)
      await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }))
  } catch (error) {
    if (!signal.aborted) throw error
  } finally {
    // Keep PostgreSQL and the operations API reachable until their consumers have exited.
    await stopGroup(appsStarted)
    await stopGroup(tunnelsStarted)
    for (const name of signals) process.off(name, stop)
  }
  if (signal.aborted && signal.reason?.name !== 'AbortError') throw signal.reason
}

async function stopGroup(children) {
  for (const { child } of children) {
    if (!child.pid) continue
    if (process.platform === 'win32') {
      spawnSync('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore' })
    } else {
      try {
        process.kill(-child.pid, 'SIGTERM')
      } catch (error) {
        if (error.code !== 'ESRCH') console.error('无法停止子进程', error.code)
      }
    }
  }
  await Promise.all(children.map(({ done }) => done))
}
