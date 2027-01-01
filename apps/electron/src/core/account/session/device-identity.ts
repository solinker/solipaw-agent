import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import { deviceIdentitySchema, type DeviceIdentity } from '@solipaw/contracts'

const run = promisify(execFile)
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Extracts the OS machine identifier from the platform tool's output. */
export function parseMachineId(platform: NodeJS.Platform, output: string): string | undefined {
  const value = platform === 'darwin' ? /"IOPlatformUUID"\s*=\s*"([^"]+)"/.exec(output)?.[1]
    : platform === 'win32' ? /MachineGuid\s+REG_SZ\s+(\S+)/i.exec(output)?.[1]
    : output.trim()
  if (!value) return undefined
  return platform === 'linux' ? (/^[0-9a-f]{32}$/i.test(value) ? value.toLowerCase() : undefined)
    : uuid.test(value) ? value.toLowerCase() : undefined
}

/**
 * The raw hardware identifier never leaves this device; the server keys this hash again.
 * 也是启动票据的 `host_id`：内核按同一规则自己算一遍并比对（solibrowser `docs/launch-attestation.md` §15.3），
 * 不一致时内核静默崩溃。前缀是与内核约定的协议常量，不是产品名，改名时不要动它。
 */
export const machineHash = (machineId: string) =>
  createHash('sha256').update(`solinker-machine:v1:${machineId}`).digest('hex')

async function readMachineId(platform: NodeJS.Platform = process.platform): Promise<string | undefined> {
  if (platform === 'darwin') {
    const { stdout } = await run('/usr/sbin/ioreg', ['-rd1', '-c', 'IOPlatformExpertDevice'], { timeout: 3000 })
    return parseMachineId(platform, stdout)
  }
  if (platform === 'win32') {
    const reg = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'reg.exe')
    const { stdout } = await run(reg, ['query', 'HKLM\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid', '/reg:64'],
      { timeout: 3000, windowsHide: true })
    return parseMachineId(platform, stdout)
  }
  for (const file of ['/etc/machine-id', '/var/lib/dbus/machine-id']) {
    const value = parseMachineId('linux', await readFile(file, 'utf8').catch(() => ''))
    if (value) return value
  }
  return undefined
}

/**
 * Stable per-installation identity sent with device-session enrollment and renewal (invitation
 * abuse checks). Read once per process; a missing machine identifier only omits `machineHash`.
 */
export class DeviceIdentityStore {
  private identity?: Promise<DeviceIdentity>
  private readonly file: string
  constructor(directory: string, private readonly machineId: () => Promise<string | undefined> = readMachineId) {
    this.file = path.join(directory, 'device-installation-id')
  }
  /** 安装 ID 写不进去时抛错；机器标识读取失败只省略 machineHash。 */
  read(): Promise<DeviceIdentity> {
    this.identity ??= this.load()
    void this.identity.catch(() => { this.identity = undefined })
    return this.identity as Promise<DeviceIdentity>
  }
  private async installationId(): Promise<string> {
    const existing = (await readFile(this.file, 'utf8').catch(() => '')).trim()
    if (uuid.test(existing)) return existing.toLowerCase()
    const created = randomUUID()
    try {
      await writeFile(this.file, created, { mode: 0o600, flag: existing ? 'w' : 'wx' })
      return created
    } catch (error) {
      // Another process created it first; use theirs.
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      return (await readFile(this.file, 'utf8')).trim().toLowerCase()
    }
  }
  private async load(): Promise<DeviceIdentity> {
    const installationId = await this.installationId()
    const raw = await this.machineId().catch(() => undefined)
    return deviceIdentitySchema.parse({ installationId, ...(raw ? { machineHash: machineHash(raw) } : {}) })
  }
}
