import { randomUUID } from 'node:crypto'
import { lstat, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { z } from 'zod'

// Chromium 的 BookmarkBarVisibilityState 按 0、1、2 排列。启动时由该值回写 show_on_all_tabs。
// 未显式选择时，true 会被内核升为常显，false 表示跟随默认值，不能等同于用户选了「仅新标签页」。
const bookmarkVisibility = [true, 'newTab', 'hidden'] as const
const visibilityState = z.literal([0, 1, 2])
export const displaySchema = z.strictObject({
  bookmarkBar: z.literal([false, ...bookmarkVisibility]),
  // Chromium 在默认分区 x 记录全局缩放级别，其他分区和按站点设置留在本机。
  zoomLevel: z.number().min(-8).max(9),
})

const object = z.record(z.string(), z.unknown())
const section = (value: unknown) => value === undefined ? {} : object.parse(value)
const fileOf = (dir: string) => path.join(dir, 'Default', 'Preferences')

async function readPreferences(dir: string) {
  const file = fileOf(dir)
  const info = await lstat(file).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error
    return null
  })
  if (!info) return null
  if (!info.isFile()) throw new Error('无法读取浏览器偏好设置')
  return object.parse(JSON.parse(await readFile(file, 'utf8')))
}

export async function displayPreferences(dir: string) {
  const prefs = await readPreferences(dir)
  if (!prefs) return undefined
  const bar = section(prefs.bookmark_bar)
  const zoom = section(section(prefs.partition).default_zoom_level)
  return displaySchema.parse({
    bookmarkBar: bar.visibility_state === undefined
      ? z.boolean().parse(bar.show_on_all_tabs ?? false)
      : bookmarkVisibility[visibilityState.parse(bar.visibility_state)],
    zoomLevel: zoom.x ?? 0,
  })
}

export async function restoreDisplayPreferences(dir: string, input: unknown) {
  const values = displaySchema.parse(input)
  const prefs = await readPreferences(dir) ?? {}
  const partition = section(prefs.partition)
  const bar = section(prefs.bookmark_bar)
  if (values.bookmarkBar === false) {
    delete bar.visibility_state
    delete bar.show_on_all_tabs
  } else {
    bar.visibility_state = bookmarkVisibility.indexOf(values.bookmarkBar)
    bar.show_on_all_tabs = values.bookmarkBar === true
  }
  prefs.bookmark_bar = bar
  prefs.partition = {
    ...partition,
    default_zoom_level: { ...section(partition.default_zoom_level), x: values.zoomLevel },
  }
  const target = fileOf(dir)
  await mkdir(path.dirname(target), { recursive: true })
  const temp = target + '.' + randomUUID()
  try {
    await writeFile(temp, JSON.stringify(prefs), { mode: 0o600, flag: 'wx' })
    await rename(temp, target)
  } finally {
    await rm(temp, { force: true })
  }
}
