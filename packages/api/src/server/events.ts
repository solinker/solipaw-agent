import { z } from 'zod'
import { idSchema } from './common.js'

/**
 * Server → device push channel (architecture §7): `GET deviceEventsPath(deviceId)` with
 * `Authorization: Bearer <access JWT>` returns `text/event-stream`. Each event is
 * `event: <type>` + `data: <DeviceEvent JSON>`; `: ping` comments keep the connection alive.
 * The server ends the stream when the access JWT expires; reconnect with a fresh token.
 */
export const deviceEventsPath = (deviceId: string) => `/api/devices/${encodeURIComponent(deviceId)}/events`

export const deviceEventSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('ready'), deviceId: idSchema, connectionId: z.uuid() }),
  /** 其他设备取得或释放了配置。实际占用以 fingerprintLeases.list 为准。 */
  z.strictObject({ type: z.literal('fingerprintLease'), fingerprintId: idSchema }),
])
export type DeviceEvent = z.infer<typeof deviceEventSchema>
