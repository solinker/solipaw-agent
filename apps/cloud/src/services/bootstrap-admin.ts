import { createLocalReq } from 'payload'
import { getAppPayload } from './app-payload'
import { z } from 'zod'
import { adminProvisionToken } from './admin-provision-capability'
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from '../lib/password-policy'

if (!process.env.PAYLOAD_SECRET || !process.env.DATABASE_URL) {
  throw new Error('请先配置 PAYLOAD_SECRET 和 DATABASE_URL')
}
// admin:create 只初始化第一个管理员；admin:add（--add）由同一受信任命令追加管理员。
const additional = process.argv.includes('--add')
const input = z
  .object({
    name: z.string().trim().min(1).max(80),
    email: z.string().trim().toLowerCase().pipe(z.email()),
    password: z.string().min(PASSWORD_MIN_LENGTH).max(PASSWORD_MAX_LENGTH),
  })
  .parse({
    name: process.env.ADMIN_NAME,
    email: process.env.ADMIN_EMAIL,
    password: process.env.ADMIN_PASSWORD,
  })
const payload = await getAppPayload()
try {
  const req = await createLocalReq({ context: { adminProvision: adminProvisionToken } }, payload)
  const existing = await payload.find({
    collection: 'admin-users',
    where: additional ? { email: { equals: input.email } } : undefined,
    limit: 1,
    req,
    overrideAccess: true,
  })
  if (existing.docs.length) {
    throw new Error(additional
      ? '该邮箱已是平台管理员，追加操作已拒绝'
      : '平台管理员已存在，初始化操作已拒绝；追加管理员请使用 admin:add')
  }
  await payload.create({
    collection: 'admin-users',
    data: input,
    req,
    overrideAccess: true,
  })
  console.info(`平台管理员 ${input.email} 已创建`)
} finally {
  await payload.destroy()
}
