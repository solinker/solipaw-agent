import { readAccountRequest } from '../../../../services/account-request'
import { checkSameOrigin, getAPIContext } from '../../../../services/api'
import {
  accountSettingsErrorResponse,
  changeAccountPassword,
  expiredAccountCookie,
} from '../../../../services/account-settings'

export const runtime = 'nodejs'
export async function POST(request: Request) {
  try {
    checkSameOrigin(request)
    const { req } = await getAPIContext(request)
    const input = await readAccountRequest(request)
    const result = await changeAccountPassword(req, input)
    return Response.json(result, {
      headers: { 'Cache-Control': 'no-store', 'Set-Cookie': expiredAccountCookie(req) },
    })
  } catch (error) {
    return accountSettingsErrorResponse(error)
  }
}
