export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { getAppPayload } = await import('./services/app-payload')
    await getAppPayload()
  }
}
