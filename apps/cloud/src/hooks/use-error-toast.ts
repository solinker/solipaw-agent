'use client'

import { useCallback, useEffect, useId } from 'react'
import { toast } from '@solipaw/ui/components/toast'
import { useLocale } from '@/i18n/locale-provider'

/** 错误要读完再改，比默认的 5 秒留得久。 */
export const errorToast = { type: 'error', priority: 'high', timeout: 8000 } as const

/** 错误出现时弹一次；命令开始时错误会清空，同样的错误再次出现也会弹。 */
export function useErrorToast(error: string, description?: string) {
  const { t } = useLocale()
  useToastMessage(error && t(error), description && t(description))
}

/** 调用方已翻译消息，条件渲染时与错误状态同步挂载和清理。 */
export function ErrorToast({ message, description }: { message: string; description?: string }) {
  useToastMessage(message, description)
  return null
}

function useToastMessage(error: string, description?: string) {
  const id = useId()
  useEffect(() => {
    if (!error) return
    toast.add({ ...errorToast, id, title: error, ...(description && { description }) })
    return () => toast.close(id)
  }, [id, error, description])
}

/** 同一表单只保留一条提示。再次提交相同错误时重新计时，修改输入或离开时关闭。 */
export function useFormErrorToast() {
  const { t } = useLocale()
  const id = useId()
  useEffect(() => () => toast.close(id), [id])
  return useCallback((message: string) => {
    if (message) toast.add({ ...errorToast, id, title: t(message) })
    else toast.close(id)
  }, [id, t])
}
