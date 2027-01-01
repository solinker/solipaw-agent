import { useRef, useState, type ReactNode } from 'react'
import { useAuiState } from '@assistant-ui/react'
import { FileSpreadsheet } from 'lucide-react'
import { Button } from '@solipaw/ui/components/button'
import { Spinner } from '@solipaw/ui/components/spinner'
import { useLocale } from '@/i18n/locale-provider'
import { tableWorkbook } from './table-export'

export function downloadWorkbook(bytes: Awaited<ReturnType<typeof tableWorkbook>>) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }))
  link.download = 'solipaw-table.xlsx'
  try { link.click() } finally { URL.revokeObjectURL(link.href) }
}

function* rows(table: HTMLTableElement) {
  for (const row of table.rows) yield Array.from(row.cells, cell => cell.textContent ?? '')
}

export function ExportableTable({ children }: { children?: ReactNode }) {
  const table = useRef<HTMLTableElement>(null)
  const { locale } = useLocale()
  const english = locale === 'en-US'
  const running = useAuiState(s => s.message.status?.type === 'running')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function download() {
    const current = table.current
    if (!current || running || busy) return
    setBusy(true)
    setError('')
    try {
      const bytes = await tableWorkbook(rows(current))
      if (table.current !== current) return
      downloadWorkbook(bytes)
    } catch (cause) {
      setError(cause instanceof RangeError
        ? english ? 'Table too large. Split it into smaller tables.' : '表格超出导出限制，请拆分后重试。'
        : english ? 'Could not export this table.' : '无法导出此表格。')
    } finally { setBusy(false) }
  }

  return <div className="space-y-1.5">
    <div className="overflow-auto"><table ref={table} className="w-full text-left text-sm">{children}</table></div>
    <div className="flex flex-wrap items-center justify-end gap-2">
      {error && <span role="alert" className="text-destructive text-xs">{error}</span>}
      <Button type="button" variant="outline" size="sm" disabled={running || busy} onClick={() => void download()}>
        {busy ? <Spinner /> : <FileSpreadsheet />}{english ? 'Export to Excel' : '导出 Excel'}
      </Button>
    </div>
  </div>
}
