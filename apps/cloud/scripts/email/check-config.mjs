import { loadCloudEnvironment } from '../lib/cloud-environment.mjs'

// Match the Cloud server's mode and dotenv precedence, including local overrides.
const mode = process.argv.includes('--production') ? 'production' : 'development'
const { loadedEnvFiles } = loadCloudEnvironment(mode)
const { readEmailConfig } = await import('../../src/services/email-config.ts')

try {
  const { issues } = readEmailConfig()
  // Only names and validation results leave this process; never print secrets or recipients.
  console.log(JSON.stringify({
    mode,
    loadedFiles: loadedEnvFiles.map(({ path }) => path),
    configured: issues.length === 0,
    issues,
  }, null, 2))
  if (issues.length) process.exitCode = 1
} catch {
  console.error('无法检查邮件配置，请检查 Cloud 环境文件。')
  process.exitCode = 1
}
