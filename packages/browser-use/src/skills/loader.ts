import { readFileSync } from 'node:fs'

type Skill = 'solipaw-browser' | 'navigation' | 'observation' | 'forms' | 'extraction' | 'verification' | 'recovery' | 'visual'
const loaded = new Map<string, string>()
let sites: Map<string, string> | undefined

// Both the internal skill list and the site manifest ship with the package. There is
// no folder scan, network fetch or path derived from page text, URLs or model arguments.
function load(directory: 'skills' | 'site-skills', name: string) {
  if (!/^[a-z][a-z0-9-]{0,63}$/.test(name)) throw new Error('浏览器技能标识无效。')
  const key = directory + '/' + name
  const existing = loaded.get(key)
  if (existing) return existing
  const url = new URL('../../' + key + '/SKILL.md', import.meta.url)
  const body = readFileSync(url, 'utf8').replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '').trim()
  if (!body || body.length > 4096) throw new Error('浏览器技能内容无效。')
  loaded.set(key, body)
  return body
}

export function skill(name: Skill) {
  return load('skills', name)
}

function loadSites() {
  const file = new URL('../../site-skills/index.json', import.meta.url)
  const manifest: unknown = JSON.parse(readFileSync(file, 'utf8'))
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) throw new Error('浏览器站点技能清单无效。')
  const result = new Map<string, string>()
  for (const [origin, name] of Object.entries(manifest)) {
    if (URL.parse(origin)?.origin !== origin || !/^https?:\/\//.test(origin) || typeof name !== 'string')
      throw new Error('浏览器站点技能清单无效。')
    result.set(origin, name)
  }
  return result
}

// Exact canonical origin only. Never inherit knowledge from a parent domain or a redirected tab.
export function siteSkill(origin: string) {
  const name = (sites ??= loadSites()).get(origin)
  return name && load('site-skills', name)
}
