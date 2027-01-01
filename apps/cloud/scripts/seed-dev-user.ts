import type { Payload } from 'payload'
import { registrationSchema } from '../src/services/register'
import { assertDevelopmentEnvironment } from './lib/development-environment'

/** Local development account: created when the database is initialized, so a reset never needs manual sign-up. */
const email = process.env.DEV_USER_EMAIL || 'dev@solinker.com'
const password = process.env.DEV_USER_PASSWORD || 'Aa123456.'

let payload: Payload | undefined
try {
  assertDevelopmentEnvironment(process.env)
  const input = registrationSchema.parse({ email, password, confirmPassword: password })
  const name = input.email.slice(0, input.email.lastIndexOf('@')).slice(0, 80)
  const { getAppPayload } = await import('../src/services/app-payload')
  const { provisionPersonalAccount } = await import('../src/services/register')
  payload = await getAppPayload()
  const existing = await payload.find({ collection: 'users', where: { email: { equals: input.email } }, limit: 1, overrideAccess: true })
  if (existing.docs.length) {
    console.info(JSON.stringify({ event: 'dev_user_exists', email: input.email }))
  } else {
    const req = { payload, context: {} } as unknown as import('payload').PayloadRequest
    const transactionID = await payload.db.beginTransaction()
    if (!transactionID) throw new Error('数据库不支持账户创建事务')
    req.transactionID = transactionID
    req.context.provisionAccount = true
    try {
      const user = await provisionPersonalAccount(payload, req, { name, email: input.email, password: input.password, emailVerified: false })
      // Same as the verified-account test fixture: a local account skips mailbox delivery.
      await payload.db.updateOne({ collection: 'users', id: user.id, req, data: { emailVerified: true } })
      await payload.db.commitTransaction(transactionID)
      console.info(JSON.stringify({ event: 'dev_user_created', id: user.id, email: input.email }))
    } catch (error) {
      await payload.db.rollbackTransaction(transactionID)
      throw error
    }
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : '测试用户创建失败')
  process.exitCode = 1
} finally {
  await payload?.destroy()
}
// Payload may retain imported runtime handles after closing its pool.
process.exit(process.exitCode ?? 0)
