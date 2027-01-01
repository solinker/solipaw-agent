# Cloud 界面国际化

Cloud 账号控制台、登录注册、授权交接、法律文档和浏览器起始页支持 `zh-CN` 和 `en-US`。未保存选择时按请求的 `Accept-Language` 识别浏览器语言，默认英文。手动选择后，`solipaw-locale` cookie 保存一年。

- `getRequestLocaleSettings()` 向根布局提供语言偏好和浏览器语言。`getRequestLocale()` 给服务端页面及 metadata 提供实际语言。
- 客户端通过 `useLocale()` 获取当前语言并调用 `setLocalePreference()`。它会同步 cookie、页面语言和服务端内容。
- 使用 `t('中文原文')` 引用文案。各功能区的英文译文集中在 `*translations.ts` 并由 `english-translations.ts` 合并。含变量时用 `t('共有 {count} 项', { count })`。状态中保存原始键，渲染时调用 `t()`，切换语言时提示也会跟随更新。
- 控制台服务端使用 `dashboardText(locale)`，客户端共用同一份控制台词典。
- 管理后台的语言设置与用户端相互独立。Electron 的界面和翻译由桌面项目维护。
