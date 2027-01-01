import { spawn } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { repository } from './io.mjs'

/**
 * 本机到服务器的所有连接都走这里：不提问（BatchMode）、连接超时、断线检测；需要 root 的命令非 root 用户自动加 sudo -n。
 * SOLIPAW_DEPLOY_SSH_CONFIG 指定一个 ssh 配置文件（本机沙箱用它把服务器名指到本机端口）。
 */
export function sshOptions(env = process.env) {
  const options = ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=15', '-o', 'ServerAliveInterval=15', '-o', 'ServerAliveCountMax=4']
  const config = env.SOLIPAW_DEPLOY_SSH_CONFIG
  return config ? ['-F', config, ...options] : options
}

/** 拼进远端 shell 命令的单个参数。 */
export function quote(value) {
  const text = String(value)
  return /^[\w@%+=:,./-]+$/.test(text) ? text : `'${text.replaceAll("'", `'\\''`)}'`
}

/** 以 root 运行一条远端命令：root 用户直接运行，其他用户经 sudo -n（不提示密码，没有免密 sudo 时直接失败）。 */
export function asRoot(host, command) {
  return host.startsWith('root@') ? `sh -c ${quote(command)}` : `sudo -n sh -c ${quote(command)}`
}

/**
 * 运行 ssh，返回 { ok, code, stdout, stderr }；不抛错，由调用方看结果。
 * `onOutput(text, stream)` 边运行边拿输出；`input` 写进远端 stdin；`timeout` 毫秒，到时结束。
 * code 255 是 ssh 自己失败（连不上、断线），其余是远端命令的退出码。
 */
export function ssh(host, command, { input, onOutput, timeout = 0 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn('ssh', [...sshOptions(), host, command], { stdio: ['pipe', 'pipe', 'pipe'] })
    let stdout = '', stderr = '', timedOut = false
    const timer = timeout ? setTimeout(() => { timedOut = true; child.kill('SIGTERM') }, timeout) : undefined
    child.stdout.on('data', (chunk) => { stdout += chunk; onOutput?.(chunk.toString(), 'stdout') })
    child.stderr.on('data', (chunk) => { stderr += chunk; onOutput?.(chunk.toString(), 'stderr') })
    child.on('error', reject)
    child.on('close', (code, signal) => {
      if (timer) clearTimeout(timer)
      if (timedOut) stderr += `\n（${Math.round(timeout / 1000)} 秒没有结束，已中止）`
      resolve({ ok: code === 0, code: code ?? (signal ? 255 : 1), stdout, stderr })
    })
    child.stdin.on('error', () => {})
    child.stdin.end(input ?? '')
  })
}

/** 以 root 运行远端命令，失败时抛出带最后几行输出的错误。 */
export async function rootRun(host, command, options = {}) {
  const result = await ssh(host, asRoot(host, command), options)
  if (!result.ok && !options.allowFailure) throw new Error(`${host}：${command.split('\n')[0].slice(0, 80)} 失败${tail(result)}`)
  return result
}

/** 把本机的一个脚本经 stdin 发到服务器以 root 运行（不在服务器上留文件）。 */
export async function rootScript(host, file, args = [], options = {}) {
  const script = await readFile(path.resolve(repository, file), 'utf8')
  const argv = args.map(quote).join(' ')
  const command = host.startsWith('root@') ? `sh -s -- ${argv}` : `sudo -n sh -s -- ${argv}`
  return ssh(host, command, { ...options, input: script })
}

export function tail(result, lines = 6) {
  const text = `${result.stdout ?? ''}\n${result.stderr ?? ''}`.trim().split('\n').slice(-lines).join('\n')
  return text ? `：\n${text}` : ''
}

/** 解析 key=value 行（probe.sh、deploy.sh --plan、verify-backup.sh 的输出）。同一个键取最后一个。 */
export function keyValues(text) {
  const values = {}
  for (const line of String(text).split('\n')) {
    const match = /^([A-Za-z_][\w.]*)=(.*)$/.exec(line)
    if (match) values[match[1]] = match[2]
  }
  return values
}

export function hostAddress(host) {
  return host.slice(host.lastIndexOf('@') + 1)
}
