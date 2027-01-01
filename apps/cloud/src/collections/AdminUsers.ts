import { APIError, type CollectionConfig } from 'payload'
import { deny, isPlatformAdmin, platformAdmin } from '../access/identity'
import { adminProvisionToken } from '../services/admin-provision-capability'
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from '../lib/password-policy'

/** Management identity is separate from every product account and workspace. */
export const AdminUsers: CollectionConfig = {
  slug: 'admin-users',
  auth: {
    cookies: { sameSite: 'Lax', secure: process.env.NODE_ENV === 'production' },
    maxLoginAttempts: 5,
    lockTime: 600_000,
  },
  admin: { useAsTitle: 'email' },
  access: {
    admin: ({ req }) => isPlatformAdmin(req),
    create: deny,
    read: platformAdmin,
    update: ({ req }) => req.user?.collection === 'admin-users'
      ? { id: { equals: req.user.id } } : false,
    delete: deny,
  },
  hooks: {
    beforeChange: [({ data, operation, req }) => {
      // Payload's first-register endpoint bypasses collection access. Provisioning
      // must remain exclusive to the trusted bootstrap process even on an empty DB.
      if (operation === 'create' && req.context.adminProvision !== adminProvisionToken)
        throw new APIError('请通过管理员初始化命令创建管理账号', 403)
      if (typeof data.password === 'string' && (data.password.length < PASSWORD_MIN_LENGTH || data.password.length > PASSWORD_MAX_LENGTH))
        throw new APIError(`管理密码长度必须为 ${PASSWORD_MIN_LENGTH} 至 ${PASSWORD_MAX_LENGTH} 字符`, 400)
      return data
    }],
  },
  fields: [{ name: 'name', type: 'text', required: true, maxLength: 80 }],
}
