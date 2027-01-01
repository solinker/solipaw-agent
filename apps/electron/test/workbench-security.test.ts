import test from 'node:test'
import assert from 'node:assert/strict'
import { corePortTarget, isAuthPage, isSplashPage, isWorkbenchPage, LOCAL_ORIGIN } from '../src/main/security'

const server = new URL('https://example.invalid')
test('the desktop bridge is restricted to the local renderer entry', () => {
  const entry = LOCAL_ORIGIN + '/index.html'
  assert.equal(corePortTarget(entry + '#/fingerprints?edit=1', { server }), LOCAL_ORIGIN)
  assert.equal(isSplashPage(entry + '?startup=1', { server }), true)
  for (const url of [
    server.href, server.href + 'login', 'file:///index.html', entry + '?startup=1',
    'solipaw-app://other/index.html', 'solipaw-app://user@workbench/index.html',
    LOCAL_ORIGIN + '/assets/index.html', 'http://localhost:5173/', 'invalid',
  ]) {
    assert.equal(isWorkbenchPage(url, { server }), false, url)
    assert.equal(corePortTarget(url, { server }), null)
  }
  const devServer = 'http://localhost:5173'
  assert.equal(corePortTarget(devServer + '/#/chat', { server, devServer }), devServer)
  assert.equal(corePortTarget(devServer + '/other.html', { server, devServer }), null)
  assert.equal(corePortTarget(server.href, { server, devServer }), null)
})

test('desktop sign-in only opens a known authorization route on the configured service', () => {
  for (const path of ['/api/account/google/authorize', '/api/account/github/authorize', '/api/account/desktop-login/approve', '/auth/desktop/verify']) {
    assert.equal(isAuthPage(server.origin + path + '?id=example', server), true)
    assert.equal(isAuthPage('https://other.invalid' + path, server), false)
  }
  assert.equal(isAuthPage(server.href + 'arbitrary', server), false)
})
