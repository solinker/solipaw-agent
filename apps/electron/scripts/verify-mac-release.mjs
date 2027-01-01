import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

/** Read-only verification; never signs, submits for notarization, or relaxes Gatekeeper. */
export async function verifyMacRelease(application, teamId, options = {}) {
  if ((options.platform ?? process.platform) !== 'darwin') throw new Error('macOS release verification must run on macOS')
  if (typeof application !== 'string' || !application.endsWith('.app') || !/^[A-Z0-9]{10}$/.test(teamId ?? ''))
    throw new Error('Provide an .app path and the approved APPLE_TEAM_ID')
  const run = options.run ?? promisify(execFile)
  const app = path.resolve(application)
  const settings = { timeout: 60000, maxBuffer: 1024 * 1024, encoding: 'utf8' }
  const identity = await run('codesign', ['--display', '--verbose=4', app], settings)
  const text = `${identity.stdout}\n${identity.stderr}`
  if (!/^Authority=Developer ID Application:/m.test(text) ||
      !text.split(/\r?\n/).includes(`TeamIdentifier=${teamId}`) ||
      !/^Identifier=com\.solipaw\.solipaw\r?$/m.test(text) || !/flags=.*\bruntime\b/.test(text))
    throw new Error('Release requires this team’s Developer ID Application identity and hardened runtime; ad-hoc builds are not publishable')
  await run('codesign', ['--verify', '--deep', '--strict', app], settings)
  await run('xcrun', ['stapler', 'validate', app], settings)
  const assessment = await run('spctl', ['--assess', '--type', 'execute', '--verbose=2', app], settings)
  if (!/^source=Notarized Developer ID\r?$/m.test(`${assessment.stdout}\n${assessment.stderr}`))
    throw new Error('Gatekeeper did not confirm a notarized Developer ID release')
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  await verifyMacRelease(process.argv[2], process.env.APPLE_TEAM_ID)
  console.log('PASS approved Developer ID team, hardened runtime, signature integrity, stapled ticket and Gatekeeper assessment')
}
