import { readAccountRequest } from '../../../../services/account-request'
import { checkSameOrigin, getAPIContext } from '../../../../services/api'
import {
  accountSettingsErrorResponse,
  readAccountSettings,
  updateAccountSettings,
} from '../../../../services/account-settings'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export async function GET(request: Request) {
  try {
    const { req } = await getAPIContext(request)
    return Response.json(await readAccountSettings(req), {
      headers: { 'Cache-Control': 'no-store' },
    })
  } catch (error) {
    return accountSettingsErrorResponse(error)
  }
}
export async function PATCH(request: Request) {
  try {
    checkSameOrigin(request)
    const { req } = await getAPIContext(request)
    const input = await readAccountRequest(request)
    return Response.json(await updateAccountSettings(req, input), {
      headers: { 'Cache-Control': 'no-store' },
    })
  } catch (error) {
    return accountSettingsErrorResponse(error)
  }
}
