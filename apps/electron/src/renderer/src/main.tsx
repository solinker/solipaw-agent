import { StrictMode } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { App } from './app'
import './styles.css'

const root = createRoot(document.getElementById('root')!)
// 主进程以 did-finish-load 交接窗口。首屏不能排到 load 事件之后才提交。
flushSync(() => root.render(
  <StrictMode>
    <App />
  </StrictMode>
))
