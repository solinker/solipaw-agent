import type { ExitInfo } from './start-probe'

/** 文案是 `t()` 的键，渲染时再翻译。 */
export type Message = { key: string; values?: Record<string, string> }
export type CheckState = 'ok' | 'warn' | 'bad' | 'unknown'
export type Check = { name: string; state: CheckState; label: string; detail?: Message }

/** 某个时区现在的 UTC 偏移，如 GMT+08:00；时区无效时为空。 */
export function utcOffset(timeZone: string, at = new Date()) {
  try {
    const name = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'longOffset' })
      .formatToParts(at).find((part) => part.type === 'timeZoneName')?.value
    return name === 'GMT' ? 'GMT+00:00' : (name ?? '')
  } catch {
    return ''
  }
}

/** 名称不同但现在的偏移相同（Asia/Shanghai 与 Asia/Chongqing）也算一致：网站比的是时间。 */
export function timezoneCheck(browser: string, exit: ExitInfo | null, at = new Date()): Check {
  const name = '时区'
  const local = utcOffset(browser, at)
  if (!exit?.timezone) return { name, state: 'unknown', label: '无法判断', detail: { key: '浏览器时区 {zone}', values: { zone: browser } } }
  const remote = utcOffset(exit.timezone, at)
  if (exit.timezone === browser) return { name, state: 'ok', label: '一致', detail: { key: '{zone}（{offset}）', values: { zone: browser, offset: local } } }
  if (local && local === remote)
    return { name, state: 'ok', label: '偏移一致', detail: { key: '浏览器 {browser}，出口 {exit}，都是 {offset}', values: { browser, exit: exit.timezone, offset: local } } }
  return {
    name, state: 'bad', label: '不一致',
    detail: { key: '浏览器 {browser}（{browserOffset}），出口 {exit}（{exitOffset}）', values: { browser, browserOffset: local, exit: exit.timezone, exitOffset: remote } },
  }
}

/** 首选语言的地区和出口国家不同只是提示：在国外用母语的人很多。 */
export function languageCheck(languages: readonly string[], exit: ExitInfo | null): Check {
  const name = '首选语言'
  const first = languages[0] ?? ''
  let region = ''
  try {
    region = new Intl.Locale(first).region ?? ''
  } catch {
    // 无效的语言标记
  }
  if (!exit?.country || !region) return { name, state: 'unknown', label: '无法判断', detail: { key: '首选语言 {language}', values: { language: first } } }
  if (region === exit.country) return { name, state: 'ok', label: '一致', detail: { key: '{language}，出口在 {country}', values: { language: first, country: exit.country } } }
  return { name, state: 'warn', label: '地区不同', detail: { key: '{language} 对应 {region}，出口在 {country}', values: { language: first, region, country: exit.country } } }
}

export function webrtcCheck(addresses: string[] | null, exit: ExitInfo | null): Check {
  const name = 'WebRTC'
  if (addresses === null) return { name, state: 'ok', label: '已禁用', detail: { key: '网页不能建立 WebRTC 连接' } }
  if (!addresses.length) return { name, state: 'ok', label: '未暴露', detail: { key: '没有通过 STUN 暴露公网地址' } }
  const list = addresses.join(', ')
  if (!exit) return { name, state: 'unknown', label: '无法判断', detail: { key: '暴露的地址：{list}', values: { list } } }
  const leaked = addresses.filter((ip) => ip !== exit.ip)
  if (!leaked.length) return { name, state: 'ok', label: '与出口一致', detail: { key: '暴露的地址：{list}', values: { list } } }
  return { name, state: 'bad', label: '泄露真实 IP', detail: { key: '暴露 {list}，与出口 {ip} 不同', values: { list: leaked.join(', '), ip: exit.ip } } }
}
