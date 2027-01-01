import { createHash } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import {
  desktopCatalogName,
  desktopReleaseTag,
  githubReleases,
  solipawRepository,
} from '@solipaw/contracts/desktop-release'
import { releaseCatalog, validateReleaseArtifacts } from './release-artifacts.mjs'
import { allTargets, currentVersion, normalizeTargets, stagingRoot } from './release.mjs'

export async function verifyReleaseTag(version, capture) {
  const tag = desktopReleaseTag(version)
  const { stdout: head } = await capture('git', ['rev-parse', 'HEAD'])
  const { stdout: remote } = await capture('gh', [
    'api',
    `repos/${solipawRepository}/commits/${tag}`,
    '--jq',
    '.sha',
  ])
  if (remote.trim() !== head.trim()) throw new Error(`GitHub 标签 ${tag} 与当前提交不同`)
}

export function verifyAssets(files, assets) {
  if (
    assets.length !== files.length ||
    new Set(files.map((file) => file.name)).size !== files.length
  )
    throw new Error('GitHub 附件数量与发布清单不一致')
  for (const file of files) {
    const asset = assets.find((item) => item.name === file.name)
    if (
      asset?.state !== 'uploaded' ||
      asset.size !== file.size ||
      asset.digest !== `sha256:${file.sha256}`
    )
      throw new Error(`GitHub 附件校验失败：${file.name}`)
  }
}

/** Stage a new draft only. Never replace an existing release or upload an audit receipt. */
export async function publishDesktop({ version, targets, capture, log, staging = stagingRoot }) {
  targets = normalizeTargets(targets)
  if ((await currentVersion()) !== version) throw new Error('暂存安装包与当前版本不一致')
  const releases = await validateReleaseArtifacts(
    staging,
    version,
    true,
    targets,
    'unsigned',
    'adhoc'
  )
  const catalog = releaseCatalog(releases, version, targets, 'unsigned', 'adhoc')
  const tag = desktopReleaseTag(version)
  const repo = ['--repo', solipawRepository]
  const directory = await mkdtemp(path.join(tmpdir(), 'solipaw-release-'))
  try {
    const bytes = Buffer.from(JSON.stringify(catalog, null, 2) + '\n')
    const file = path.join(directory, desktopCatalogName)
    await writeFile(file, bytes)
    const files = [
      ...releases.flatMap((release) => release.files),
      {
        name: desktopCatalogName,
        file,
        size: bytes.length,
        sha256: createHash('sha256').update(bytes).digest('hex'),
      },
    ]
    await verifyReleaseTag(version, capture)
    log(`上传 ${files.length} 个附件到 GitHub 草稿 ${tag}`)
    await capture('gh', [
      'release',
      'create',
      tag,
      ...repo,
      '--verify-tag',
      '--draft',
      '--generate-notes',
      '--title',
      `SoliPaw ${version}`,
      ...files.map((item) => item.file),
    ])
    const { stdout } = await capture('gh', [
      'release',
      'view',
      tag,
      ...repo,
      '--json',
      'databaseId,isDraft,tagName',
    ])
    const draft = JSON.parse(stdout)
    if (!draft.isDraft || draft.tagName !== tag || !Number.isSafeInteger(draft.databaseId))
      throw new Error('GitHub 草稿与发布标签不一致')
    const endpoint = `repos/${solipawRepository}/releases/${draft.databaseId}`
    const { stdout: assets } = await capture('gh', ['api', `${endpoint}/assets?per_page=100`])
    verifyAssets(files, JSON.parse(assets))
    const complete = targets.length === allTargets.length
    const { stdout: result } = await capture('gh', [
      'api',
      '--method',
      'PATCH',
      endpoint,
      '-F',
      'draft=false',
      '-F',
      `prerelease=${!complete}`,
      '-f',
      `make_latest=${complete}`,
    ])
    const published = JSON.parse(result)
    if (
      published.id !== draft.databaseId ||
      published.tag_name !== tag ||
      published.draft !== false ||
      published.prerelease !== !complete
    )
      throw new Error('未确认 GitHub 发布结果，请检查远端状态后再操作')
    log(`已发布 ${githubReleases}/tag/${tag}`)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}
