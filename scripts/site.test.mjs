import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { chromium } from 'playwright-core'

const site = 'https://solinker.github.io/solipaw/'
const source = 'https://github.com/solinker/solipaw-agent'
const releases = 'https://github.com/solinker/solipaw/releases'
const latest = 'https://api.github.com/repos/solinker/solipaw/releases/latest'
const files = ['index.html', 'site.css', 'mark.svg', 'site.js']
const installers = ['arm64.dmg', 'x64.dmg', 'x64.exe', 'amd64.deb', 'x86_64.AppImage']

test('project Pages path, languages, profile selection and direct release downloads', async (t) => {
  const browser = await chromium.launch({ headless: true })
  t.after(() => browser.close())
  for (const [width, locale, online] of [
    [1440, 'zh-CN', true],
    [390, 'en-US', false],
    [320, 'zh-CN', true],
    [1280, 'en-US', true],
  ]) {
    const page = await browser.newPage({
      locale,
      colorScheme: width === 1280 ? 'dark' : 'light',
      viewport: { width, height: 920 },
    })
    page.setDefaultTimeout(4000)
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.route('**/*', async (route) => {
      const url = route.request().url()
      if (url === latest) {
        if (!online) return route.fulfill({ status: 403 })
        return route.fulfill({
          json: {
            tag_name: 'desktop-v1.2.3',
            assets: [...installers, 'arm64.zip', 'x64.exe.blockmap'].map((suffix) => ({
              state: 'uploaded',
              name: 'Solipaw-1.2.3-' + suffix,
              browser_download_url: 'https://invalid.example/',
            })),
          },
        })
      }
      const name = url === site ? 'index.html' : files.find((file) => site + file === url)
      if (!name) {
        errors.push(url)
        return route.abort()
      }
      return route.fulfill({
        body: await readFile(new URL('../apps/site/' + name, import.meta.url)),
        contentType: {
          'index.html': 'text/html',
          'site.css': 'text/css',
          'site.js': 'text/javascript',
          'mark.svg': 'image/svg+xml',
        }[name],
      })
    })
    await page.goto(site)
    await page.waitForLoadState('networkidle')
    assert.equal(await page.locator('header .docs').getAttribute('href'), source + '#readme')
    assert.equal(await page.getByRole('link', { name: 'GitHub' }).getAttribute('href'), source)
    assert.equal(await page.locator('footer a').first().getAttribute('href'), source + '/issues')
    assert.equal(await page.locator('.primary').getAttribute('href'), releases + '/latest')
    assert.equal(
      await page.locator('html').getAttribute('lang'),
      locale === 'en-US' ? 'en' : locale
    )
    assert.equal(await page.locator('#installers').isVisible(), online)
    if (process.env.SITE_PREVIEW_DIR)
      await page.screenshot({
        path: process.env.SITE_PREVIEW_DIR + '/' + width + '.png',
        fullPage: true,
      })
    if (online) {
      await page.locator('#installers button').click()
      assert.deepEqual(
        await page.locator('#assets a').evaluateAll((links) => links.map((a) => a.href)),
        installers.map((suffix) => releases + '/download/desktop-v1.2.3/Solipaw-1.2.3-' + suffix)
      )
      await page.keyboard.press('Escape')
    }
    await page.locator('.switches button').nth(1).click()
    assert.equal(await page.locator('dd').first().textContent(), 'Windows')
    await page.locator('#language').click()
    assert.equal(
      await page.locator('#profile-name').textContent(),
      locale === 'en-US' ? '个人浏览' : 'Personal'
    )
    assert.equal(await page.evaluate(() => document.body.scrollWidth <= window.innerWidth), true)
    assert.deepEqual(errors, [])
    await page.close()
  }
})
