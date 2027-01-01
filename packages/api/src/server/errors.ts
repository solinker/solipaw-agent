/** Application reasons carried in an oRPC error's data. */
export const serverErrorReasons = [
  'email_unverified',
  'stale_version',
  'id_reused',
  'in_use',
  'invalid_file',
  'storage_unavailable',
  'launch_unavailable',
  'stale_snapshot',
  'not_leased',
] as const
export type ServerErrorReason = (typeof serverErrorReasons)[number]
export type ServerErrorData = { reason?: ServerErrorReason }
