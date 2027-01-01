import { useCallback, useEffect, useRef, useState } from 'react'
import { FINGERPRINT_PAGE_SIZES, type FingerprintPage, type FingerprintPageSize } from '@solipaw/contracts'
import type { BrowserSettingsState } from '../../_hooks/use-browser-settings'

const PAGE_SIZE_KEY = 'solipaw.fingerprints.pageSize'
/** 输入停顿这么久再查，免得每敲一个字查一次服务器。 */
const QUERY_DELAY_MS = 300
/** 还没读到列表时的空页：固定引用，免得调用方按 items 记忆的值每次渲染都变、effect 反复触发。 */
const NO_ITEMS: FingerprintPage['items'] = []

function storedPageSize(): FingerprintPageSize {
  if (typeof window === 'undefined') return 20
  const value = Number(window.localStorage.getItem(PAGE_SIZE_KEY))
  return (FINGERPRINT_PAGE_SIZES as readonly number[]).includes(value) ? (value as FingerprintPageSize) : 20
}

/**
 * 配置管理的分页（服务器分页，按序号从小到大）。每页条数记在本机；搜索词变了、换每页条数时回到第 1 页；
 * 当前页删空了退到最后一页。
 */
export function useFingerprintPage(state: BrowserSettingsState) {
  const { available, loadPage } = state
  const [query, setQuery] = useState('')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSizeState] = useState<FingerprintPageSize>(storedPageSize)
  const [result, setResult] = useState<FingerprintPage | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [version, setVersion] = useState(0)
  const request = useRef(0)
  /** 下一次读完跳到最后一页（新建、复制之后：按序号排，新的在最后）。 */
  const toLast = useRef(false)

  useEffect(() => {
    if (query.trim() === search) return
    const timer = setTimeout(() => {
      setSearch(query.trim())
      setPage(1)
    }, QUERY_DELAY_MS)
    return () => clearTimeout(timer)
  }, [query, search])

  useEffect(() => {
    if (!available) return
    const current = ++request.current
    setLoading(true)
    setError('')
    loadPage({ page, pageSize, ...(search ? { query: search } : {}) })
      .then((next) => {
        if (current !== request.current) return
        const last = Math.max(1, Math.ceil(next.total / pageSize))
        if (toLast.current) {
          toLast.current = false
          if (page !== last) return setPage(last)
        }
        if (!next.items.length && page > last) setPage(last)
        setResult(next)
      })
      .catch((cause: unknown) => {
        if (current === request.current) setError(cause instanceof Error ? cause.message : '读取配置列表失败')
      })
      .finally(() => {
        if (current === request.current) setLoading(false)
      })
  }, [available, loadPage, page, pageSize, search, version])

  const setPageSize = useCallback((size: FingerprintPageSize) => {
    window.localStorage.setItem(PAGE_SIZE_KEY, String(size))
    setPageSizeState(size)
    setPage(1)
  }, [])
  /** 重新读当前页；`last` 时清空搜索并跳到最后一页（新建、复制之后）。 */
  const reload = useCallback((to?: 'last') => {
    if (to === 'last') {
      toLast.current = true
      setQuery('')
      setSearch('')
    }
    setVersion((value) => value + 1)
  }, [])

  const total = result?.total ?? 0
  return {
    query, setQuery, search,
    page, setPage, pageSize, setPageSize,
    pages: Math.max(1, Math.ceil(total / pageSize)),
    items: result?.items ?? NO_ITEMS,
    total,
    loaded: Boolean(result),
    loading, error, reload,
  }
}
