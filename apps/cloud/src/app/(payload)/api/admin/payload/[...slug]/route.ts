import config from '@payload-config'
import { REST_DELETE, REST_GET, REST_OPTIONS, REST_PATCH, REST_POST, REST_PUT } from '@payloadcms/next/routes'
import { configuredPayloadREST } from '../../../../../../services/payload-rest'

export const GET = configuredPayloadREST(REST_GET(config), 'admin')
export const POST = configuredPayloadREST(REST_POST(config), 'admin')
export const DELETE = configuredPayloadREST(REST_DELETE(config), 'admin')
export const PATCH = configuredPayloadREST(REST_PATCH(config), 'admin')
export const PUT = configuredPayloadREST(REST_PUT(config), 'admin')
export const OPTIONS = configuredPayloadREST(REST_OPTIONS(config), 'admin')
