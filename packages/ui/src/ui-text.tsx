'use client'

import { createContext, useContext, type ReactNode } from 'react'

/** 共享组件的可见文案以中文为源文本；应用通过 Provider 注入自己的翻译函数。 */
export type UiTranslate = (source: string, values?: Record<string, string | number>) => string

const identity: UiTranslate = (source) => source
const UiTextContext = createContext<UiTranslate>(identity)

export function UiTextProvider({ translate, children }: { translate: UiTranslate; children: ReactNode }) {
  return <UiTextContext.Provider value={translate}>{children}</UiTextContext.Provider>
}

export function useUiText(): UiTranslate {
  return useContext(UiTextContext)
}
