import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const { loadEnvConfig } = createRequire(import.meta.resolve('next'))('@next/env')
const cloud = fileURLToPath(new URL('../..', import.meta.url))

/** Standalone operator commands use the same files and precedence as Next.js. */
export function loadCloudEnvironment(mode = process.env.NODE_ENV || 'development', directory = cloud) {
  if (!['development', 'production', 'test'].includes(mode)) throw new Error('Invalid Cloud environment mode')
  process.env.NODE_ENV = mode
  return loadEnvConfig(directory, mode === 'development')
}
