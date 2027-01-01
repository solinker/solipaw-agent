import { profiles, readPrivateEnv, safeValue, validateDevDatabase } from './private-config.mjs'

// Inspect default files in isolation. No process overrides, login or network requests.
function check(role, keys, values) {
  if (!values) return '未配置'
  const missing = keys.filter(key => !values[key]?.trim())
  if (missing.length) throw new Error('缺少 ' + missing.join('、'))
  if (role === 'devDatabase') validateDevDatabase(values)
  if (role === 'captcha') {
    const unsafe = keys.filter(key => !safeValue.test(values[key]))
    if (unsafe.length) throw new Error('不能写入 runtime.env 的字段 ' + unsafe.join('、'))
  }
  return '通过'
}

console.log('Solipaw 本机默认配置文件（离线）')
for (const [role, { file, keys }] of Object.entries(profiles)) {
  try {
    const values = readPrivateEnv(role)
    const status = check(role, keys, values)
    console.log(file, status)
  } catch (error) {
    console.log(file, '异常', error.code ? '请检查目录和文件权限' : error.message)
    process.exitCode = 1
  }
}
