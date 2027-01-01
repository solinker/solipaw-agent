import { os } from './base'
import { accountCall, business } from './errors'

export const accountRouter = os.account.router({
  deviceId: os.account.deviceId.handler(({ context }) => accountCall(async () => ({ deviceId: await context.devices.ensure() }))),
  requestEmailCode: os.account.requestEmailCode.handler(({ context, input }) => business(() => context.account.requestEmailCode(input))),
  verifyEmailCode: os.account.verifyEmailCode.handler(({ context, input }) => business(() => context.account.verifyEmailCode(input.code))),
  githubStart: os.account.githubStart.handler(({ context }) => business(() => context.account.githubStart())),
  loginProgress: os.account.loginProgress.handler(({ context }) => accountCall(() => context.account.loginProgress())),
  cancelLogin: os.account.cancelLogin.handler(({ context }) => accountCall(() => context.account.cancelLogin())),
  state: os.account.state.handler(({ context }) => accountCall(() => context.account.state())),
  googleStart: os.account.googleStart.handler(({ context }) => accountCall(() => context.account.googleStart())),
  googleCancel: os.account.googleCancel.handler(({ context }) => accountCall(() => context.account.googleCancel())),
  emailRegistrationStart: os.account.emailRegistrationStart.handler(({ context }) => accountCall(() => context.account.emailRegistrationStart())),
})
