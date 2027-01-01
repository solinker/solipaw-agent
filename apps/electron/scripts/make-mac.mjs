import { spawnSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import path from 'node:path'
import { freeMacBuildEnvironment } from './mac-signing.cjs'

const desktop = fileURLToPath(new URL('..', import.meta.url))

export function makeFreeMac(options = {}) {
  const platform = options.platform ?? process.platform
  const arch = options.arch ?? process.arch
  if (platform !== 'darwin' || !['arm64', 'x64'].includes(arch))
    throw new Error('免费 macOS 打包需要在 Apple Silicon 或 Intel Mac 上执行')
  const env = {
    ...freeMacBuildEnvironment(options.env ?? process.env),
    SOLIPAW_RELEASE_PLATFORM: 'darwin',
    SOLIPAW_RELEASE_ARCH: arch,
  }
  const run = options.run ?? spawnSync
  console.log(`构建 macOS ${arch} 免费 ad-hoc 签名包，不进行 Apple 公证`)
  for (const args of [
    ['compile'],
    ['exec', 'electron-builder', '--config', 'electron-builder.config.cjs', '--mac', `--${arch}`, '--publish', 'never'],
  ]) {
    const result = run('pnpm', args, { cwd: desktop, env, stdio: 'inherit' })
    if (result.error) throw result.error
    if (result.status !== 0) throw new Error(`macOS 打包失败：${result.signal ?? result.status}`)
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  if (process.argv.length > 2) throw new Error('make:mac 使用当前 Mac 的架构，不接受交叉编译参数')
  makeFreeMac()
}
