import { useLocale } from '@/i18n/locale-provider'
import { draftOs, getIn } from '@solipaw/contracts'
import { useEditor } from './fields'

export function GraphicsReference() {
  const { t } = useLocale()
  const { catalog, draft } = useEditor()
  const source = catalog.moltskin
  if (!source) return null
  const os = draftOs(draft, catalog.kernel.platform)
  const renderer = getIn(draft, 'graphics.surfaces.webgl2.identity.renderer_label')
  const gpu = source.gpus.find((item) => item.platform === os && item.renderer === renderer)
  const profile = source.profiles[gpu?.profile ?? (os === 'linux' ? 'linux-mesa' : '')]
  if (!profile && !gpu) return null
  return (
    <details className="space-y-2 border-t pt-3 text-xs">
      <summary className="cursor-pointer font-medium">{t('查看模板参考参数')}</summary>
      {gpu && (
        <p className="mt-2 break-words">
          {gpu.renderer} · WebGPU {gpu.brand} / {gpu.architecture}
        </p>
      )}
      {profile && (
        <>
          <p className="text-muted-foreground my-2">
            {t('参考参数不代表本机实测，不会覆盖手动上限。')}
          </p>
          <dl className="grid grid-cols-[1fr_auto] gap-1 tabular-nums">
            {Object.entries({ ...profile.params, ...gpu?.limits }).map(([key, value]) => (
              <div key={key} className="contents">
                <dt className="break-all">{key}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
          <details className="mt-2">
            <summary>WebGL · {profile.extensions.length}</summary>
            <p className="mt-1 break-all">{profile.extensions.join(' · ')}</p>
          </details>
        </>
      )}
    </details>
  )
}
