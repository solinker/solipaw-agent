export type Doc = { id: number | string } & Record<string, unknown>
export type PageResult<T> = {
  docs: T[]; page: number; totalPages: number; totalDocs: number; hasNextPage: boolean; hasPrevPage: boolean
}

export function idOf(value: unknown): number | null {
  const id = typeof value === 'object' && value !== null && 'id' in value ? value.id : value
  const numeric = typeof id === 'string' && /^\d+$/.test(id) ? Number(id) : id
  return typeof numeric === 'number' && Number.isSafeInteger(numeric) && numeric > 0 ? numeric : null
}

export class OpsError extends Error {
  constructor(public readonly status: number, message: string) { super(message) }
}

export async function ops<T>(path: string, { method = 'GET', body, signal }: {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE'; body?: unknown; signal?: AbortSignal
} = {}): Promise<T> {
  const response = await fetch('/api/ops/' + path, {
    method, signal, cache: 'no-store',
    ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  })
  const result = await response.json()
  if (!response.ok) {
    if (response.status === 401) window.location.assign('/login')
    const messages = result.errors?.flatMap((error: { message?: string; data?: { errors?: { message?: string }[] } }) =>
      error.data?.errors?.map(field => field.message) ?? [error.message])?.filter(Boolean)
    throw new OpsError(response.status, result.error || messages?.join('。') || '操作未完成，请重试')
  }
  return result
}
