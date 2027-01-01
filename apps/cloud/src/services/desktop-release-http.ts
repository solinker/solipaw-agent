import { desktopAssetUrl, desktopReleaseTargets } from '@solipaw/contracts/desktop-release'
import YAML from 'yaml'
import { desktopReleaseService } from './desktop-releases'
import { desktopOffers, requestUpdateId } from './desktop-rollout'

const noStore = { 'Cache-Control': 'no-store' }

export interface DesktopUpdateParams {
  platform: string
  arch: string
  manifest: string
}

/** Cloud only selects a version. Installers and differential updates go straight to GitHub. */
export async function desktopUpdateResponse(
  request: Request,
  params: DesktopUpdateParams,
  service = desktopReleaseService,
  offers = desktopOffers
) {
  const target = desktopReleaseTargets.find(
    (item) => item.platform === params.platform && item.arch === params.arch
  )
  if (!target || target.manifest !== params.manifest)
    return new Response(null, { status: 404, headers: noStore })
  try {
    const release = await service.offered(target.id, await offers(requestUpdateId(request)))
    const entry = release?.targets.find(({ id }) => id === target.id)
    if (!release || !entry) return new Response(null, { status: 404, headers: noStore })
    const body = YAML.stringify({
      ...entry.update,
      version: release.version,
      files: entry.update.files.map((file) => ({
        ...file,
        url: desktopAssetUrl(release.version, file.url),
      })),
      path: desktopAssetUrl(release.version, entry.update.path),
    })
    return new Response(request.method === 'HEAD' ? null : body, {
      headers: {
        ...noStore,
        'Content-Type': 'text/yaml; charset=utf-8',
        'Content-Length': String(Buffer.byteLength(body)),
      },
    })
  } catch {
    return new Response(null, { status: 503, headers: noStore })
  }
}
