declare const __SOLIPAW_SERVER_URL__: string
export const officialUrl = (path: '/terms' | '/privacy' | '/dashboard') =>
  new URL(path, __SOLIPAW_SERVER_URL__).href
