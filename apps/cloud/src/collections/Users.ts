import { APIError, type CollectionConfig } from 'payload'
import { deny, isPlatformAdmin, isProductUser } from '../access/identity'
import { accountUpdateAccess, assertAccountUpdateFields } from '../services/account-settings'
import { RegistrationVerificationRequiredError } from '../services/email-verification-errors'

/** Only the Google login service sets this context; a JSON body cannot forge it. */
export const googleProvisionToken = Symbol.for('solipaw.google.provision')

export const passwordlessProvisionToken = Symbol.for('solipaw.passwordless.provision')

export const Users: CollectionConfig = {
  slug: 'users',
  auth: {
    cookies: { sameSite: 'Lax', secure: process.env.NODE_ENV === 'production' },
    maxLoginAttempts: 5,
    lockTime: 600_000,
  },
  admin: { useAsTitle: 'email' },
  access: {
    admin: ({ req }) => isPlatformAdmin(req),
    create: deny,
    read: ({ req }) =>
      isPlatformAdmin(req) || (isProductUser(req.user) ? { id: { equals: req.user.id } } : false),
    update: accountUpdateAccess,
    delete: deny,
  },
  hooks: {
    beforeLogin: [
      ({ user }) => {
        if (user.hasLocalPassword === false) throw new APIError('请使用绑定的第三方账号或邮箱验证码登录', 401)
        if (user.emailVerified !== true)
          throw new RegistrationVerificationRequiredError(user.id, user.email)
        return user
      },
    ],
    beforeOperation: [
      ({ operation, args, req }) => {
        if (operation === 'update' || operation === 'updateByID')
          assertAccountUpdateFields(req, args.data as Record<string, unknown>)
      },
    ],
    beforeChange: [
      ({ data, operation, req }) => {
        if (operation === 'create' && !req.context.provisionAccount) {
          throw new APIError('请通过账户注册接口创建账号', 403)
        }
        if (operation === 'create') {
          const google = req.context.provisionGoogleAccount === googleProvisionToken
          const passwordless = req.context.passwordlessProvision === passwordlessProvisionToken
          data.emailVerified = (google || passwordless) && data.emailVerified === true
          data.hasLocalPassword = !google && !passwordless
          if (!google) {
            delete data.googleSub
            delete data.googleEmail
            delete data.googleLinkedAt
          }
        }
        return data
      },
    ],
  },
  fields: [
    {
      name: 'googleSub',
      type: 'text',
      unique: true,
      maxLength: 255,
      access: { create: () => false, update: () => false, read: () => false },
    },
    { name: 'googleEmail', type: 'email', access: { create: () => false, update: () => false } },
    { name: 'googleLinkedAt', type: 'date', access: { create: () => false, update: () => false } },
    {
      name: 'hasLocalPassword',
      type: 'checkbox',
      defaultValue: true,
      access: { create: () => false, update: () => false },
    },
    { name: 'name', type: 'text', required: true, maxLength: 80 },
    {
      name: 'emailVerified',
      type: 'checkbox',
      required: true,
      defaultValue: false,
      saveToJWT: false,
      admin: { readOnly: true },
      access: { create: () => false, update: () => false },
    },
  ],
}
