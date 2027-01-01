import { modelsRouter } from './models'
import { workspaceRouter } from './workspace'
import { chatRouter } from './chat'
import { pluginsRouter } from './plugins'
import { workflowsRouter } from './workflows'
import { externalRouter } from './external'
import type { Router } from '@orpc/server'
import type { CoreContract } from '@solipaw/api/desktop'
import { accountRouter } from './account'
import { os, type CoreServices } from './base'
import { browsersRouter } from './browsers'
import { systemRouter } from './system'
import { storageRouter } from './storage'

export const coreRouter: Router<CoreContract, CoreServices> = os.router({
  account: accountRouter,
  workspace: workspaceRouter,
  chat: chatRouter,
  plugins: pluginsRouter,
  workflows: workflowsRouter,
  external: externalRouter,
  models: modelsRouter,
  browsers: browsersRouter,
  system: systemRouter,
  storage: storageRouter,
})
