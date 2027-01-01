import { postgresAdapter, sql } from '@payloadcms/db-postgres'
import { check } from '@payloadcms/db-postgres/drizzle/pg-core'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildConfig } from 'payload'
import { en } from '@payloadcms/translations/languages/en'
import { zh } from '@payloadcms/translations/languages/zh'
import { BRAND_NAME, brandIcons } from './lib/brand'
import { Users } from './collections/Users'
import { AdminUsers } from './collections/AdminUsers'
import { Devices } from './collections/Devices'
import { BrowserKernels } from './collections/BrowserKernels'
import { FingerprintGpus } from './collections/FingerprintGpus'
import { payloadAPIError } from './services/api-errors'
import { DesktopRollout } from './globals/DesktopRollout'
import { payloadEmailAdapter } from './services/payload-email'
import { ADMIN_API_ROUTE, ADMIN_COOKIE_PREFIX, installRealmAuthentication } from './services/auth-realms'

const dirname = path.dirname(fileURLToPath(import.meta.url))

export default buildConfig({
  cookiePrefix: ADMIN_COOKIE_PREFIX,
  routes: { api: ADMIN_API_ROUTE },
  onInit: installRealmAuthentication,
  email: payloadEmailAdapter,
  hooks: { afterError: [payloadAPIError] },
  admin: {
    user: 'admin-users',
    importMap: { baseDir: dirname },
    components: {
      graphics: {
        Icon: '/app/(payload)/_components/admin-brand#AdminIcon',
        Logo: '/app/(payload)/_components/admin-brand#AdminLogo',
      },
    },
    meta: {
      icons: brandIcons,
      titleSuffix: `· ${BRAND_NAME}`,
      openGraph: { siteName: BRAND_NAME, images: ['/brand/solipaw/logo.png'] },
    },
  },
  i18n: { fallbackLanguage: 'zh', supportedLanguages: { zh, en } },
  collections: [
    Users,
    AdminUsers,
    Devices,
    BrowserKernels,
    FingerprintGpus,
  ],
  globals: [DesktopRollout],
  secret: process.env.PAYLOAD_SECRET || '',
  serverURL: process.env.NEXT_PUBLIC_SERVER_URL,
  csrf: process.env.NEXT_PUBLIC_SERVER_URL ? [process.env.NEXT_PUBLIC_SERVER_URL] : [],
  db: postgresAdapter({
    push: false,
    // Mirror the check installed by the kernel migration.
    afterSchemaInit: [({ schema, extendTable }) => {
      extendTable({
        table: schema.tables.browser_kernels!,
        extraConfig: () => ({
          browserKernelIdentity: check('browser_kernel_identity', sql`
            (engine = 'chromium' AND milestone = 'm' || split_part(version, '.', 1)
              AND version ~ '^[0-9]{2,4}[.]0[.][0-9]+[.][0-9]+$')
            OR
            (engine = 'gecko' AND NOT (mac_x64 OR win_x64 OR linux_x64) AND milestone = 'f' || split_part(version, '.', 1)
              AND version ~ '^[0-9]{2,4}[.]0([.][0-9]+)?$')
          `),
        }),
      })
      return schema
    }],
    disableCreateDatabase: process.env.SOLIPAW_DEV_EXISTING_DATABASE === '1',
    pool: { connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 5000 },
    migrationDir: path.resolve(dirname, 'migrations'),
  }),
  typescript: { outputFile: path.resolve(dirname, 'payload-types.ts') },
  graphQL: { disable: true },
})
