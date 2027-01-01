/* THIS FILE WAS GENERATED AUTOMATICALLY BY PAYLOAD. */
/* Extended with the application environment guard. */
import config from '@payload-config'
import { configuredPayloadREST } from '../../../../services/payload-rest'
import '@payloadcms/next/css'
import {
  REST_DELETE,
  REST_GET,
  REST_OPTIONS,
  REST_PATCH,
  REST_POST,
  REST_PUT,
} from '@payloadcms/next/routes'

export const GET = configuredPayloadREST(REST_GET(config), 'product')
export const POST = configuredPayloadREST(REST_POST(config), 'product')
export const DELETE = configuredPayloadREST(REST_DELETE(config), 'product')
export const PATCH = configuredPayloadREST(REST_PATCH(config), 'product')
export const PUT = configuredPayloadREST(REST_PUT(config), 'product')
export const OPTIONS = configuredPayloadREST(REST_OPTIONS(config), 'product')
