import { LOCAL_DATABASE_VERSION } from '../storage/db/schema'
import { os } from './base'

export const systemRouter = os.system.router({
  info: os.system.info.handler(({ context }) => ({
    version: context.config.version,
    platform: context.config.platform,
    arch: context.config.arch,
    databaseVersion: LOCAL_DATABASE_VERSION,
    secretsAvailable: context.secrets.available,
    serverOrigin: context.config.serverOrigin,
  })),
})
