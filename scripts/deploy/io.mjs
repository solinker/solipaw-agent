import { execFile, spawn } from 'node:child_process'
import { createWriteStream } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'

export const repository = fileURLToPath(new URL('../..', import.meta.url))
const outputDirectory = path.join(repository, 'output/deploy')
const statePath = path.join(outputDirectory, 'last.json')

/** 每次运行写一份完整日志 output/deploy/<时间>-<进程号>.log；终端照常显示。 */
export async function openLog(now = new Date()) {
  await mkdir(outputDirectory, { recursive: true })
  const pad = (value) => String(value).padStart(2, '0')
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-` +
    `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
  // 进程号区分同一秒里并行运行的几次（如同时 provision 几台服务器）。
  const file = path.join(outputDirectory, `${stamp}-${process.pid}.log`)
  const stream = createWriteStream(file, { flags: 'a' })
  // 去掉终端颜色与光标控制序列，日志里只留文字。
  // eslint-disable-next-line no-control-regex
  const write = (text) => stream.write(text.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, ''))
  const log = (...parts) => {
    const text = parts.join(' ')
    console.log(text)
    write(`${text}\n`)
  }
  /** 并行任务按行标明来源，其他命令原样转发终端输出。 */
  const run = (command, args, options = {}, label) => new Promise((resolve, reject) => {
    const prefix = label ? `[${label}] ` : ''
    write(`${prefix}$ ${command} ${args.join(' ')}\n`)
    const child = spawn(command, args, { ...options, stdio: ['inherit', 'pipe', 'pipe'] })
    for (const [input, output] of [[child.stdout, process.stdout], [child.stderr, process.stderr]]) {
      const forward = (chunk) => { output.write(chunk); write(chunk.toString()) }
      if (prefix) createInterface({ input, crlfDelay: Infinity }).on('line', (line) => forward(`${prefix}${line}\n`))
      else input.on('data', forward)
    }
    child.on('error', reject)
    child.on('close', (code, signal) => code === 0 ? resolve()
      : reject(new Error(`${command} ${args.slice(0, 3).join(' ')} 失败：${signal ?? code}`)))
  })
  const close = () => new Promise((resolve) => stream.end(resolve))
  return { file, log, write, run, close }
}

/** 运行并取回输出，不显示在终端；`allowFailure` 时失败也返回结果。 */
export function capture(command, args, { cwd = repository, allowFailure = false, timeout = 0, env } = {}) {
  return new Promise((resolve, reject) => {
    execFile(command, args, { cwd, timeout, env, maxBuffer: 32 * 1024 * 1024 }, (error, stdout, stderr) => {
      const result = { ok: !error, code: error?.code ?? 0, stdout: String(stdout), stderr: String(stderr) }
      if (error && !allowFailure) {
        const detail = (result.stderr || result.stdout).trim().split('\n').slice(-5).join('\n')
        reject(new Error(`${command} ${args.slice(0, 2).join(' ')} 失败${detail ? `：\n${detail}` : ''}`))
      } else resolve(result)
    })
  })
}

/** 上次的选择，作为这次的默认值。坏掉或不存在时当作空。 */
export async function readLastAnswers() {
  try {
    return JSON.parse(await readFile(statePath, 'utf8'))
  } catch {
    return {}
  }
}

export async function saveLastAnswers(answers) {
  await mkdir(outputDirectory, { recursive: true })
  await writeFile(statePath, `${JSON.stringify(answers, null, 2)}\n`)
}
