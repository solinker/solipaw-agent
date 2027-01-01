import { z } from 'zod'

export const MAX_MIRROR_PREVIEWS = 9
export const MAX_FRAME_DATA = 4_000_000
const sourceId = z.uuid()
const pageId = z.uuid()

export const mirrorSubscribeSchema = z.strictObject({ id: sourceId, pageId: pageId.optional() })
export const mirrorFrameAckSchema = z.strictObject({
  sessionId: z.uuid(),
  seq: z.number().int().positive(),
  painted: z.boolean(),
})

// sessionId 是一次有效画面连续期的标识，换页、断流、导航、尺寸变化时失效。
export const mirrorFrameSchema = z.strictObject({
  type: z.literal('frame'),
  sourceId,
  sessionId: z.uuid(),
  pageId,
  seq: z.number().int().positive(),
  at: z.number().int().nonnegative(),
  // Coordinates of the visible CSS surface, independent of JPEG downsampling.
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  mimeType: z.literal('image/jpeg'),
  data: z.string().min(1).max(MAX_FRAME_DATA),
})

export const mirrorStreamEventSchema = z.discriminatedUnion('type', [
  mirrorFrameSchema,
  z.strictObject({ type: z.literal('heartbeat'), sourceId, sessionId: z.uuid() }),
  z.strictObject({
    type: z.literal('tabs'),
    sourceId,
    tabs: z.array(z.strictObject({ pageId, title: z.string().max(160) })).max(100),
  }),
  z.strictObject({
    type: z.literal('unavailable'),
    sourceId,
    reason: z.enum(['not-running', 'no-page', 'capture-failed', 'refreshing']),
  }),
])
export type MirrorStreamEvent = z.infer<typeof mirrorStreamEventSchema>
export type MirrorFrame = z.infer<typeof mirrorFrameSchema>
export type MirrorTab = Extract<MirrorStreamEvent, { type: 'tabs' }>['tabs'][number]

const coordinate = z.number().finite().min(0).max(20_000)
const delta = z.number().finite().min(-20_000).max(20_000)
/** 浏览器 MouseEvent 的修饰键位掩码：Alt=1、Ctrl=2、Meta=4、Shift=8（同 Moltskin）。 */
export const mirrorModifierBitmask = { alt: 1, ctrl: 2, meta: 4, shift: 8 } as const

export const mirrorInputEventSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('mouse'),
    type: z.enum(['mouseMoved', 'mousePressed', 'mouseReleased']),
    /** CSS 像素，相对主框架视口左上角。 */
    x: coordinate,
    y: coordinate,
    button: z.enum(['none', 'left', 'right', 'middle']).optional(),
    buttons: z.number().int().min(0).max(63).optional(),
    modifiers: z.number().int().min(0).max(15).optional(),
    clickCount: z.number().int().min(1).max(4).optional(),
  }),
  z.strictObject({
    kind: z.literal('wheel'),
    x: coordinate,
    y: coordinate,
    deltaX: delta,
    deltaY: delta,
    modifiers: z.number().int().min(0).max(15).optional(),
  }),
  z.strictObject({
    kind: z.literal('key'),
    type: z.enum(['keyDown', 'keyUp']),
    /** Playwright `keyboard` 的按键名（与浏览器 KeyboardEvent.key 大多一致）。 */
    key: z.string().min(1).max(64),
    modifiers: z.number().int().min(0).max(15).optional(),
  }),
  z.strictObject({
    kind: z.literal('insertText'),
    text: z.string().min(1).max(10_000),
  }),
])
export type MirrorInputEvent = z.infer<typeof mirrorInputEventSchema>

export const mirrorControlSchema = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('navigate'), url: z.url({ protocol: /^https?$/ }).max(4096) }),
  z.strictObject({ action: z.literal('reload') }),
  z.strictObject({ action: z.literal('back') }),
  z.strictObject({ action: z.literal('forward') }),
])
export type MirrorControl = z.infer<typeof mirrorControlSchema>

// 导航与输入共用同一条有序队列。退出独立于队列，以便立即取消尚未执行的操作。
export const mirrorCommandSchema = z.strictObject({
  takeoverId: z.uuid(),
  sequence: z.number().int().positive(),
  command: z.union([
    mirrorControlSchema,
    z.strictObject({
      action: z.literal('input'),
      events: z.array(mirrorInputEventSchema).min(1).max(32),
    }),
  ]),
})
export type MirrorCommand = z.infer<typeof mirrorCommandSchema>
