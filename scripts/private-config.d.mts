type Role = 'devDatabase' | 'captcha'
export const profiles: Record<Role, { file: string; keys: string[] }>
export function configFile(role: Role): string
export function readPrivateEnv(role: Role, file?: string): Record<string, string> | undefined
export function parseAssignments(text: string): Record<string, string>
export const safeValue: RegExp
export function validateDevDatabase(values: Record<string, string>): void
