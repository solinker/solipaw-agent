/* global Request, Response */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import {
  desktopInstallerUrl,
  desktopReleaseTargets,
  desktopReleaseManifestSchema,
} from '../packages/contracts/dist/desktop-release.js'
import { desktopUpdateResponse } from '../apps/cloud/src/services/desktop-release-http.ts'
import { DesktopReleaseService } from '../apps/cloud/src/services/desktop-releases.ts'
import { resolveBrowserKernel } from '../apps/cloud/src/services/browser-kernels.ts'
import { releaseCatalog } from '../apps/electron/scripts/release-artifacts.mjs'
import { verifyAssets, verifyReleaseTag } from '../apps/electron/scripts/publish-github.mjs'

const root = 'https://github.com/solinker/solipaw/releases'
const sha256 = createHash('sha256').update('x').digest('hex')
const sha512 = createHash('sha512').update('x').digest('base64')

function catalog(version, targets = desktopReleaseTargets) {
  const releases = targets.map((target) => {
    const suffixes = {
      'darwin-arm64': ['arm64.zip', 'arm64.dmg'],
      'darwin-x64': ['x64.zip', 'x64.dmg'],
      'win32-x64': ['x64.exe'],
      'linux-x64': ['x86_64.AppImage', 'amd64.deb'],
    }[target.id]
    const files = suffixes.map((suffix) => ({
      url: `Solipaw-${version}-${suffix}`,
      size: 1,
      sha512,
    }))
    return {
      target,
      metadata: Buffer.from(JSON.stringify({ version, path: files[0].url, sha512, files })),
      files: files
        .flatMap(({ url }) => (target.platform === 'linux' ? [url] : [url, url + '.blockmap']))
        .map((name) => ({ name, size: 1, sha256, sha512 })),
    }
  })
  return releaseCatalog(
    releases,
    version,
    targets.map((t) => t.id),
    'unsigned',
    'adhoc'
  )
}

test('all updater feeds use exact GitHub tags and match manual downloads, without Cloud file routes', async () => {
  const calls = []
  const service = new DesktopReleaseService(async (url) => {
    calls.push(url)
    return Response.json(catalog('1.2.3'))
  })
  const request = new Request('https://cloud.example/')
  for (const target of desktopReleaseTargets) {
    const response = await desktopUpdateResponse(request, target, service, async () => ({}))
    assert.equal(response.status, 200)
    const body = await response.text()
    assert.ok(body.includes(desktopInstallerUrl('1.2.3', target)))
    for (const { url } of catalog('1.2.3', [target]).targets[0].update.files)
      assert.ok(body.includes(`url: ${root}/download/desktop-v1.2.3/${url}`))
    assert.ok(!body.includes('/api/desktop/'))
  }
  assert.deepEqual(calls, [root + '/latest/download/desktop.json'])
  const wrong = { ...desktopReleaseTargets[0], manifest: 'latest.yml' }
  assert.equal((await desktopUpdateResponse(request, wrong, service)).status, 404)
})

test('partial candidate only updates its published platforms and never overrides a pinned stable version', async () => {
  const service = new DesktopReleaseService(async (url) => {
    if (url === root + '/download/desktop-v2.0.0/desktop.json')
      return Response.json(catalog('2.0.0', [desktopReleaseTargets[0]]))
    assert.equal(url, root + '/download/desktop-v1.0.0/desktop.json')
    return Response.json(catalog('1.0.0'))
  })
  const offer = { stable: '1.0.0', candidate: '2.0.0' }
  assert.equal((await service.offered('darwin-arm64', offer)).version, '2.0.0')
  assert.equal((await service.offered('darwin-x64', offer)).version, '1.0.0')
})

test('invalid asset names, catalog substitutions, oversized responses and missing releases fail safely', async () => {
  const wrong = JSON.stringify(catalog('1.0.0')).replaceAll('arm64.dmg', 'x64.dmg')
  assert.equal(desktopReleaseManifestSchema.safeParse(JSON.parse(wrong)).success, false)
  const responses = [
    new Response(null, { status: 404 }),
    new Response('x'.repeat(262145)),
    Response.json(catalog('2.0.0')),
    Response.json(catalog('1.0.0')),
  ]
  const service = new DesktopReleaseService(async () => responses.shift())
  assert.equal(await service.latest(), null)
  await assert.rejects(service.version('../file'), { status: 400 })
  await assert.rejects(service.version('1.0.0'), { status: 503 })
  await assert.rejects(service.version('1.0.0'), { status: 503 })
  assert.equal((await service.version('1.0.0')).version, '1.0.0')
})

test('publisher rejects a different tag commit, changed bytes, extra attachments and unfinished uploads', async () => {
  await assert.rejects(
    verifyReleaseTag('1.2.3', async (command) => ({ stdout: command })),
    /与当前提交不同/
  )
  const file = { name: 'desktop.json', size: 1, sha256 }
  const asset = { name: file.name, size: 1, state: 'uploaded', digest: 'sha256:' + sha256 }
  verifyAssets([file], [asset])
  for (const invalid of [
    { size: 2 },
    { digest: 'sha256:0' },
    { state: 'starter' },
    { name: 'other.json' },
  ])
    assert.throws(() => verifyAssets([file], [{ ...asset, ...invalid }]))
  assert.throws(() => verifyAssets([file], [asset, asset]))
})

test('only enabled kernel identities are resolved, and the client receives verified metadata without temporary URLs', async () => {
  const row = { engine: 'chromium', version: '159.0.8154.59', milestone: 'm159' }
  const payload = {
    find: async ({ where }) => {
      assert.deepEqual(where, {
        milestone: { equals: 'm159' },
        enabled: { equals: true },
        winX64: { equals: true },
      })
      return { docs: [row] }
    },
  }
  const manifest = {
    milestone: 'm159',
    chromium: row.version,
    platforms: {
      'win-x64': {
        file: 'solibrowser-win-x64.zip',
        size: 1,
        sha256,
        executable: 'solibrowser-win-x64/browser.exe',
      },
    },
  }
  const resolve = (source) =>
    resolveBrowserKernel(payload, 'm159', 'win-x64', async (url) => {
      assert.equal(url, root + '/download/browser-m159-159.0.8154.59/version.json')
      return Response.json(source)
    })
  const build = await resolve(manifest)
  assert.equal(build.sha256, sha256)
  assert.ok(!('url' in build || 'expiresAt' in build))
  await assert.rejects(resolve({ ...manifest, chromium: '159.0.8154.60' }), { status: 503 })
  await assert.rejects(resolve({ ...manifest, platforms: {} }), { status: 404 })
  await assert.rejects(
    resolveBrowserKernel({ find: async () => ({ docs: [] }) }, 'm159', 'win-x64'),
    { status: 404 }
  )
})
