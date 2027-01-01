import { spawn, type ChildProcess } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import net from 'node:net'
import path from 'node:path'
import type { ProxyConnection } from '@solipaw/contracts'

/**
 * 本机代理桥接：起一个 mihomo 进程，每条链一个本机 SOCKS5/HTTP 入口
 * （`127.0.0.1`，随机账号密码，别的程序用不了），入口直接交给链的最后一跳；前面的每一跳是后一跳的 `dialer-proxy`。
 * 浏览器用的按链复用同一个进程，最后一个浏览器关掉 30 秒后停；检测用的一批一个进程，测完就停。
 */

/** 一条链：从离浏览器最近的前置代理到出口（最后一个）。 */
export type ProxyChain = readonly { name: string; connection: ProxyConnection }[]
export type BridgeEntry = { server: string; username: string; password: string }
type Proxy = Record<string, unknown>

/** 原生代理在 mihomo 里的写法；SOCKS4 mihomo 不支持。 */
function hopOf(connection: ProxyConnection, name: string): Proxy {
  if (connection.kind === 'node') return { ...connection.node, name }
  const url = new URL(connection.server)
  const scheme = url.protocol.slice(0, -1)
  if (scheme === 'socks4') throw new Error('SOCKS4 代理不能用在链式代理里')
  return {
    name,
    type: scheme === 'socks5' ? 'socks5' : 'http',
    server: url.hostname.replace(/^\[|\]$/g, ''),
    // 端口按文本取：`URL` 会吞掉默认端口（https 的 443）。
    port: Number(/:(\d{1,5})\/?$/.exec(connection.server)?.[1]),
    ...(scheme === 'https' && { tls: true }),
    ...(scheme === 'socks5' && { udp: true }),
    ...(connection.username && { username: connection.username, password: connection.password ?? '' }),
  }
}

/**
 * mihomo 的配置（JSON 也是 YAML）：只有入口、节点和“其余直连”的规则，不开 DNS、不查 GeoIP、不开控制接口。
 * `entries[i]` 的入口端口是 `ports[i]`。
 */
export function mihomoConfig(chains: readonly ProxyChain[], entries: readonly { port: number; username: string; password: string }[]) {
  const proxies: Proxy[] = []
  const listeners: Proxy[] = []
  chains.forEach((chain, index) => {
    if (!chain.length) throw new Error('代理链是空的')
    chain.forEach((hop, position) => {
      proxies.push({
        ...hopOf(hop.connection, `c${index}h${position}`),
        ...(position > 0 && { 'dialer-proxy': `c${index}h${position - 1}` }),
      })
    })
    const entry = entries[index]!
    listeners.push({
      name: `in${index}`,
      type: 'mixed',
      listen: '127.0.0.1',
      port: entry.port,
      udp: true,
      users: [{ username: entry.username, password: entry.password }],
      proxy: `c${index}h${chain.length - 1}`,
    })
  })
  return {
    'allow-lan': false,
    'bind-address': '127.0.0.1',
    mode: 'rule',
    'log-level': 'warning',
    ipv6: true,
    'find-process-mode': 'off',
    'geodata-mode': false,
    'geo-auto-update': false,
    'unified-delay': false,
    profile: { 'store-selected': false, 'store-fake-ip': false },
    proxies,
    listeners,
    rules: ['MATCH,DIRECT'],
  }
}

async function freePorts(count: number) {
  const servers = await Promise.all(Array.from({ length: count }, () => new Promise<net.Server>((resolve, reject) => {
    const server = net.createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => resolve(server))
  })))
  const ports = servers.map((server) => (server.address() as net.AddressInfo).port)
  await Promise.all(servers.map((server) => new Promise((resolve) => server.close(resolve))))
  return ports
}
const listening = (port: number) => new Promise<boolean>((resolve) => {
  const socket = net.connect({ host: '127.0.0.1', port })
  socket.once('connect', () => {
    socket.destroy()
    resolve(true)
  })
  socket.once('error', () => resolve(false))
})
/** mihomo 的日志行里给用户看的部分（`msg="…"`），没有时整行。 */
const logMessage = (line: string) => /msg="((?:[^"\\]|\\.)*)"/.exec(line)?.[1]?.replace(/\\"/g, '"') ?? line

/** 运行中的一个 mihomo 进程。 */
export class BridgeProcess {
  private stopped = false
  constructor(private readonly child: ChildProcess, private readonly directory: string, readonly entries: BridgeEntry[]) {
    child.once('exit', () => {
      this.stopped = true
    })
  }
  get alive() {
    return !this.stopped
  }
  async stop() {
    if (!this.stopped) {
      const exited = new Promise((resolve) => this.child.once('exit', resolve))
      this.child.kill()
      await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 3_000))])
      this.stopped = true
    }
    await rm(this.directory, { recursive: true, force: true }).catch(() => undefined)
  }
}

type Lease = { process: Promise<BridgeProcess>; refs: number; idle?: ReturnType<typeof setTimeout> }

export class ProxyBridges {
  private readonly leases = new Map<string, Lease>()
  private readonly running = new Set<BridgeProcess>()
  private serial = 0

  constructor(
    /** mihomo 程序的位置；没装时下载。 */
    private readonly executable: () => Promise<string>,
    private readonly directory: string,
    private readonly options: { startTimeout?: number; idleTimeout?: number; log?: (event: string, detail: string) => void } = {},
  ) {}

  /** 起一个进程，每条链一个入口，顺序同 `chains`。入口都能连上才返回；mihomo 先退出或超时时报错（带它的日志）。 */
  async open(chains: readonly ProxyChain[]): Promise<BridgeProcess> {
    const executable = await this.executable()
    const ports = await freePorts(chains.length)
    const entries = ports.map((port) => ({ port, username: 'solipaw', password: randomBytes(12).toString('hex') }))
    const directory = path.join(this.directory, `${process.pid}-${++this.serial}`)
    await mkdir(directory, { recursive: true })
    const config = path.join(directory, 'config.yaml')
    try {
      await writeFile(config, JSON.stringify(mihomoConfig(chains, entries)))
    } catch (error) {
      await rm(directory, { recursive: true, force: true })
      throw error
    }
    const child = spawn(executable, ['-d', directory, '-f', config], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    child.on('error', () => undefined)
    const bridge = new BridgeProcess(child, directory, entries.map((entry) => ({
      server: `socks5://127.0.0.1:${entry.port}`, username: entry.username, password: entry.password,
    })))
    const lines: string[] = []
    const collect = (chunk: Buffer) => {
      for (const line of chunk.toString('utf8').split(/\r?\n/)) if (line.trim()) lines.push(line.trim())
      lines.splice(0, Math.max(0, lines.length - 20))
    }
    child.stdout?.on('data', collect)
    child.stderr?.on('data', collect)
    const failed = () => {
      const errors = lines.filter((line) => /level=(error|fatal)|FATA|ERRO|Parse config error/i.test(line))
      return (errors.at(-1) ?? lines.at(-1) ?? '').slice(0, 300)
    }
    const status: { exited: boolean; error: Error | null } = { exited: false, error: null }
    child.once('exit', () => {
      status.exited = true
    })
    child.once('error', (error) => {
      status.error = error
      status.exited = true
    })
    const deadline = Date.now() + (this.options.startTimeout ?? 15_000)
    try {
      for (;;) {
        if (status.exited) {
          const reason = status.error ? status.error.message : logMessage(failed())
          throw new Error(`代理内核启动失败${reason ? `：${reason}` : ''}`)
        }
        if ((await Promise.all(entries.map((entry) => listening(entry.port)))).every(Boolean)) break
        if (Date.now() > deadline) throw new Error('代理内核启动超时')
        await new Promise((resolve) => setTimeout(resolve, 100))
      }
    } catch (error) {
      this.options.log?.('proxy_bridge.start_failed', lines.join('\n').slice(-2000))
      await bridge.stop()
      throw error
    }
    this.running.add(bridge)
    child.once('exit', () => this.running.delete(bridge))
    return bridge
  }

  /**
   * 浏览器用的入口：同一条链复用同一个进程（进程退出了就重起），`release` 后没人用时 30 秒后停。
   */
  async lease(chain: ProxyChain): Promise<BridgeEntry & { release(): void }> {
    const key = createHash('sha256').update(JSON.stringify(chain.map((hop) => hop.connection))).digest('hex')
    let lease = this.leases.get(key)
    if (lease) {
      const current = await lease.process.catch(() => null)
      if (!current?.alive) {
        this.leases.delete(key)
        lease = undefined
      }
    }
    if (!lease) {
      lease = { process: this.open([chain]), refs: 0 }
      this.leases.set(key, lease)
      lease.process.catch(() => this.leases.delete(key))
    }
    lease.refs += 1
    if (lease.idle) clearTimeout(lease.idle)
    lease.idle = undefined
    let bridge: BridgeProcess
    try {
      bridge = await lease.process
    } catch (error) {
      lease.refs -= 1
      throw error
    }
    let released = false
    const held = lease
    return {
      ...bridge.entries[0]!,
      release: () => {
        if (released) return
        released = true
        held.refs -= 1
        if (held.refs > 0) return
        held.idle = setTimeout(() => {
          if (held.refs > 0 || this.leases.get(key) !== held) return
          this.leases.delete(key)
          void bridge.stop()
        }, this.options.idleTimeout ?? 30_000)
        held.idle.unref?.()
      },
    }
  }

  /** core 退出时：停掉所有进程。 */
  async stopAll() {
    this.leases.clear()
    await Promise.all([...this.running].map((bridge) => bridge.stop()))
  }

  /** 上次没停掉的进程留下的目录（崩溃、断电）。 */
  async clean() {
    await rm(this.directory, { recursive: true, force: true }).catch(() => undefined)
  }
}
