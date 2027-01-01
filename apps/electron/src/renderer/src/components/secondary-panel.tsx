import {
  Activity,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type CSSProperties,
  type ReactNode,
} from 'react'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@solipaw/ui/components/alert-dialog'
import { ScrollArea } from '@solipaw/ui/components/scroll-area'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@solipaw/ui/components/sheet'
import { useLocale } from '@/i18n/locale-provider'
import { floatingSheet, useAnimatedSheet } from './floating-sheet'

type ContentProps = ComponentProps<typeof SheetContent>
export const SecondaryPanelVisible = createContext(true)
const EditorWidth = createContext<string | null>(null)

/** 两个抽屉分别通过 Portal 挂在 body 上，共用主抽屉的宽度，窗口变化时只需 CSS 重新布局。 */
export function EditorSheetContent({
  width,
  children,
  ...props
}: Omit<ContentProps, 'side' | 'className' | 'style'> & { width: `${number}rem` }) {
  return (
    <SheetContent
      side="right"
      data-floating=""
      className={floatingSheet}
      style={{ maxWidth: width }}
      {...props}
    >
      <EditorWidth.Provider value={width}>{children}</EditorWidth.Provider>
    </SheetContent>
  )
}

type Controls = { requestClose(): void; close(): void }
type SheetState = { dirty?: boolean; locked?: boolean; onClose(): void }

/** 主抽屉和子面板各自处理自己的草稿。只有保存成功或确认放弃才能绕过 requestClose。 */
export function GuardedSheet({
  dirty,
  locked,
  onClose,
  children,
}: SheetState & { children(controls: Controls): ReactNode }) {
  const { t } = useLocale()
  const { open, close, onOpenChangeComplete } = useAnimatedSheet(onClose)
  const [confirming, setConfirming] = useState(false)
  const cancel = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!dirty && !locked) return
    const warn = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty, locked])
  const requestClose = useCallback(() => {
    if (locked) return
    if (dirty) setConfirming(true)
    else close()
  }, [dirty, locked, close])
  const controls = useMemo(() => ({ requestClose, close }), [requestClose, close])
  return (
    <Sheet
      open={open}
      onOpenChange={(next) => !next && requestClose()}
      onOpenChangeComplete={onOpenChangeComplete}
    >
      {children(controls)}
      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent initialFocus={cancel}>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('放弃未保存的修改？')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t('当前修改尚未保存，放弃后无法恢复。')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel ref={cancel}>{t('继续编辑')}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={locked}
              onClick={() => {
                setConfirming(false)
                close()
              }}
            >
              {t('放弃修改')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Sheet>
  )
}

type PanelSlot = ReactNode | ((controls: Controls) => ReactNode)
type PanelProps = SheetState &
  Pick<ContentProps, 'initialFocus' | 'finalFocus'> & {
    title: ReactNode
    description?: ReactNode
    children: PanelSlot
    footer?: PanelSlot
    onSubmit?(controls: Controls): void
    'data-testid'?: string
  }

/** 列表直接打开的独立操作，和详情里的同一操作共用表单、关闭保护和滚动区域。 */
export function PrimaryPanel(props: PanelProps) {
  return <Panel {...props} secondary={false} />
}

/** 主抽屉左边留半个 rem 的间距。放不下最小宽度时从窗口左边覆盖主抽屉，极窄时保留两侧边距。 */
export function SecondaryPanel(props: PanelProps) {
  // Portal 不在分类的 DOM 里。切页时一并隐藏弹层并暂停焦点管理，保留局部草稿。
  const visible = useContext(SecondaryPanelVisible)
  return (
    <Activity mode={visible ? 'visible' : 'hidden'}>
      <Panel {...props} secondary />
    </Activity>
  )
}

function Panel({
  secondary,
  title,
  description,
  dirty,
  locked,
  onClose,
  onSubmit,
  children,
  footer,
  ...props
}: PanelProps & { secondary: boolean }) {
  const width = useContext(EditorWidth)
  if (secondary && !width) throw new Error('SecondaryPanel requires an EditorSheetContent')
  return (
    <GuardedSheet onClose={onClose} dirty={dirty} locked={locked}>
      {(controls) => {
        const body = (
          <>
            <ScrollArea className="flex-1" contentClassName="flex flex-col gap-4 p-4 wrap-anywhere">
              {description && <SheetDescription>{description}</SheetDescription>}
              {typeof children === 'function' ? children(controls) : children}
            </ScrollArea>
            {footer && (
              <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t p-4">
                {typeof footer === 'function' ? footer(controls) : footer}
              </div>
            )}
          </>
        )
        const content = (
          <>
            <SheetHeader className="shrink-0 border-b pr-12">
              <SheetTitle className="wrap-anywhere">{title}</SheetTitle>
            </SheetHeader>
            {onSubmit ? (
              <form
                className="flex min-h-0 flex-1 flex-col"
                onSubmit={(event) => {
                  event.preventDefault()
                  if (!locked) onSubmit(controls)
                }}
              >
                {body}
              </form>
            ) : (
              body
            )}
          </>
        )
        const shared = {
          ...props,
          showCloseButton: !locked,
          // Portal 里的子表单也会沿 React 树冒泡，不能触发主抽屉的保存。
          onSubmit: (event: React.FormEvent) => event.stopPropagation(),
        }
        return secondary ? (
          <SheetContent
            {...shared}
            data-floating=""
            data-secondary=""
            className={floatingSheet}
            style={{ '--editor-width': width } as CSSProperties}
          >
            {content}
          </SheetContent>
        ) : (
          <EditorSheetContent {...shared} width="32rem">{content}</EditorSheetContent>
        )
      }}
    </GuardedSheet>
  )
}
