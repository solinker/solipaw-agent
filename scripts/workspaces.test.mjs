import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { buildTargets, checkPorts, services } from './dev.mjs'
import { choose, cloudConfig } from './dev-targets.mjs'
import { addNativeOutputs, cloudSourcePaths, dependencyFiles } from './deploy/cloud.mjs'

const root = path.resolve(import.meta.dirname, '..')
const host = {
  DATABASE_URL: 'unused',
  PAYLOAD_SECRET: 'unused',
  GH_TOKEN: 'publisher-only',
  GITHUB_TOKEN: 'publisher-only',
  AI_CATALOG_SIGNING_KEY: 'server-only',
  LAUNCH_SIGNING_KEY: 'server-only',
  BROWSER_GUEST_SIGNING_KEY: 'server-only',
  BROWSER_LEASE_SIGNING_KEY: 'server-only',
  SOLIPAW_WEB_URL: 'https://example.invalid',
}

test('Electron alone has no database, server selection, tunnel or Cloud credentials', async () => {
  const selection = await choose(undefined, {
    prompts: { checkbox: ({ choices }) => choices.filter((c) => c.checked).map((c) => c.value) },
  })
  assert.deepEqual(buildTargets(selection), ['--filter=@solipaw/electron^...'])
  const { jobs, cloud, tunnels, publicCloud } = await services(selection, null, host)
  assert.equal(cloud, null)
  assert.equal(publicCloud, null)
  assert.deepEqual(tunnels, [])
  assert.equal(jobs.length, 1)
  assert.equal(jobs[0].cwd, path.join(root, 'apps/electron'))
  assert.ok(!jobs[0].args.some((arg) => arg.startsWith('--user-data-dir')))
  assert.deepEqual(jobs[0].env, {
    NODE_ENV: 'development',
    SOLIPAW_WEB_URL: 'http://localhost:3000',
  })
})

test('local Cloud, Admin and Electron use their own workspaces and a shared API origin', async () => {
  const selection = await choose([], {
    prompts: {
      checkbox: () => ['cloud', 'admin', 'electron'],
      select: ({ choices }) => choices[0].value,
    },
    configured: false,
    env: {},
  })
  const config = {
    origin: 'http://localhost:3456',
    databaseURL: 'postgresql://localhost:5432/test',
    databaseIdentity: 'test',
    desktopDirectory: path.join(root, '.local-data/desktop/test'),
    secret: 'test',
  }
  const {
    jobs: [admin, electron],
    cloud,
    tunnels,
  } = await services(selection, config, host)
  assert.deepEqual(tunnels, [])
  assert.equal(cloud.cwd, path.join(root, 'apps/cloud'))
  assert.equal(cloud.env.DATABASE_URL, config.databaseURL)
  for (const job of [cloud, admin, electron]) {
    assert.equal(job.env.GH_TOKEN, undefined)
    assert.equal(job.env.GITHUB_TOKEN, undefined)
  }
  assert.equal(cloud.env.LAUNCH_SIGNING_KEY, host.LAUNCH_SIGNING_KEY)
  assert.equal(cloud.env.BROWSER_LEASE_SIGNING_KEY, host.BROWSER_LEASE_SIGNING_KEY)
  assert.equal(admin.cwd, path.join(root, 'apps/cloud/admin'))
  assert.equal(admin.env.ADMIN_WEB_ORIGIN, config.origin)
  assert.equal(electron.env.SOLIPAW_WEB_URL, config.origin)
  assert.ok(electron.args.includes('--user-data-dir=' + config.desktopDirectory))
  for (const job of [admin, electron]) {
    assert.equal(job.env.DATABASE_URL, undefined)
    assert.equal(job.env.AI_CATALOG_SIGNING_KEY, undefined)
    assert.equal(job.env.LAUNCH_SIGNING_KEY, undefined)
    assert.equal(job.env.BROWSER_LEASE_SIGNING_KEY, undefined)
  }
  await assert.rejects(checkPorts(selection, selection.api.address), /不能共用端口/)
})

test('production targets require explicit consent, remote Cloud never starts the local database', async () => {
  const server = {
    name: 'example',
    label: 'example',
    role: 'production',
    url: 'https://example.invalid',
    host: 'ops@example.invalid',
    databaseTunnel: { user: 'db', port: 15432 },
    adminTunnel: { user: 'admin', port: 3100 },
  }
  const select = (kind, approved) =>
    choose([server], {
      prompts: {
        checkbox: () => ['cloud', 'admin', 'electron'],
        select: ({ choices }) => (choices.find((c) => c.value.kind === kind) ?? choices[0]).value,
        confirm: (question) => {
          assert.equal(question.default, false)
          return approved
        },
      },
      configured: true,
      env: {},
    })
  assert.equal(await select('database', false), null)
  assert.equal(await select('remote', false), null)
  const database = await select('database', true)
  const config = cloudConfig(database.cloud, {
    DATABASE_NAME: 'test',
    DATABASE_USER: 'test',
    DATABASE_PASSWORD: 'test',
    PAYLOAD_SECRET: 'test',
  })
  const plan = await services(database, config, {})
  assert.equal(plan.cloud.env.SOLIPAW_DEV_EXISTING_DATABASE, '1')
  assert.equal(plan.cloud.env.PAYLOAD_DROP_DATABASE, 'false')
  assert.equal(new URL(plan.cloud.env.DATABASE_URL).host, '127.0.0.1:15432')
  assert.deepEqual(
    plan.tunnels.map((job) => job.kind),
    ['database']
  )
  assert.ok(plan.tunnels[0].args.includes('StrictHostKeyChecking=yes'))
  const selection = await select('remote', true)
  assert.ok(!buildTargets(selection).includes('--filter=@solipaw/cloud^...'))
  const { publicCloud, cloud, jobs, tunnels } = await services(
    selection,
    cloudConfig(selection.cloud),
    {}
  )
  assert.equal(publicCloud, server.url)
  assert.equal(cloud, null)
  assert.equal(jobs[1].env.SOLIPAW_WEB_URL, server.url)
  assert.deepEqual(
    tunnels.map((job) => job.kind),
    ['admin']
  )
  assert.ok(tunnels[0].args.includes('StrictHostKeyChecking=yes'))
})

async function fixture(t) {
  const directory = await mkdtemp(path.join(tmpdir(), 'solipaw-test-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const write = async (file, contents = '') => {
    await mkdir(path.dirname(path.join(directory, file)), { recursive: true })
    await writeFile(path.join(directory, file), contents)
  }
  return { directory, write }
}

test('a fresh checkout has no deployment targets and private inventories stay local', async (t) => {
  const { directory, write } = await fixture(t)
  const file = 'scripts/deploy/servers.mjs'
  await write(file, await readFile(path.join(root, file)))
  const run = (code, override = '') =>
    execFileSync(process.execPath, ['--input-type=module', '-e', `
      import assert from 'node:assert/strict'
      import { assertInventory, resolveTargets, servers } from './scripts/deploy/servers.mjs'
      assertInventory()
      ${code}
    `], { cwd: directory, env: { ...process.env, SOLIPAW_DEPLOY_SERVERS: override }, stdio: 'pipe' })
  run("assert.deepEqual(servers, []); assert.throws(() => resolveTargets('all'), /没有匹配/)")
  const server = { name: 'demo', host: 'deploy@demo.invalid', domain: 'demo.invalid', role: 'production', primary: true }
  await write('.local-data/deploy/servers.json', JSON.stringify({ servers: [server] }))
  run("assert.equal(resolveTargets('all')[0].name, 'demo')")
  await write('alternate.json', '{"servers":[]}')
  run('assert.deepEqual(servers, [])', 'alternate.json')
  assert.throws(() => run('', 'missing.json'), /无法读取服务器清单/)
})

test('Cloud git archive and Docker context exclude Pages, the nested Admin, Electron and private env files', async (t) => {
  const { directory, write } = await fixture(t)
  const git = (...args) => execFileSync('git', args, { cwd: directory })
  git('init', '--quiet')
  const included = [
    '.dockerignore',
    'scripts/build-package.mjs',
    'apps/cloud/src/app/page.tsx',
    ...dependencyFiles.map((file) => file.replace('*', 'fixture.patch')),
  ]
  const excluded = [
    'apps/cloud/admin/package.json',
    'apps/cloud/admin/src/app/page.tsx',
    'apps/electron/package.json',
    'apps/site/index.html',
    'apps/cloud/tests/example.test.ts',
    'apps/cloud/.env.local',
    'apps/cloud/.env',
    '.local-data/deploy/servers.json',
  ]
  for (const file of [...included, ...excluded]) await write(file)
  git('add', '-f', '.')
  const tree = git('write-tree').toString().trim()
  const input = git('archive', '--format=tar', tree, ...cloudSourcePaths)
  const entries = execFileSync('tar', ['-tf', '-'], { input, encoding: 'utf8' }).split('\n')
  for (const file of included) assert.ok(entries.includes(file), file)
  for (const file of excluded) assert.ok(!entries.includes(file), file)
  const ignored = (await readFile(path.join(root, '.dockerignore'), 'utf8')).split('\n')
  for (const item of [
    'apps/cloud/admin',
    'apps/cloud/tests',
    'apps/electron',
    'apps/site',
    '**/.env',
    '**/.env.*',
    '.local-data',
  ])
    assert.ok(ignored.includes(item), item)
})

test('native build output is assembled under Cloud without Next cache or desktop-only packages', async (t) => {
  const { directory, write } = await fixture(t)
  for (const file of dependencyFiles.filter((file) => file.startsWith('packages/'))) {
    const workspace = path.dirname(file)
    const manifest = await readFile(path.join(root, file), 'utf8')
    await write('source/' + file, manifest)
    await write('app/' + file, manifest)
    if (JSON.parse(manifest).scripts?.build) await write('source/' + workspace + '/dist/index.js')
  }
  await write('source/apps/cloud/.next/BUILD_ID', 'test')
  await write('source/apps/cloud/.next/cache/unused')
  await write('app/apps/cloud/package.json')
  const app = path.join(directory, 'app')
  await addNativeOutputs(path.join(directory, 'source'), app)
  assert.equal(await readFile(path.join(app, 'apps/cloud/.next/BUILD_ID'), 'utf8'), 'test')
  await assert.rejects(readFile(path.join(app, 'apps/cloud/.next/cache/unused')), {
    code: 'ENOENT',
  })
  await readFile(path.join(app, 'packages/api/dist/index.js'))
  await readFile(path.join(app, 'packages/browser-mirror/dist/index.js'))
})
