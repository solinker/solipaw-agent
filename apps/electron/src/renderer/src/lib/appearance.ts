import { useLayoutEffect } from 'react'
import { getAppearanceTokens, parseAppearancePreferences, resolveAppearanceMode } from '@solipaw/contracts/appearance-preferences'

/** 本地页面和网页使用同一份主题定义。首帧前应用，系统模式随媒体查询更新。 */
export function useColorScheme() {
  useLayoutEffect(() => {
    const preferences = parseAppearancePreferences(window.location.hash.slice(1) || undefined)
    const root = document.documentElement
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const apply = () => {
      const mode = resolveAppearanceMode(preferences.mode, media.matches)
      root.classList.toggle('dark', mode === 'dark')
      root.style.colorScheme = mode
      root.dataset.appearanceMotion = preferences.motion
      for (const [name, value] of Object.entries(getAppearanceTokens(preferences, mode)))
        root.style.setProperty(name, value)
    }
    apply()
    media.addEventListener('change', apply)
    return () => media.removeEventListener('change', apply)
  }, [])
}
