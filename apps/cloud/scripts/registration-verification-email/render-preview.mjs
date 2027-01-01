import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { registrationVerificationEmailTemplate } from '../../src/services/registration-verification-email.ts'

const output = new URL('../../../../output/registration-verification-email/', import.meta.url)
await mkdir(output, { recursive: true })
const { chromium } = createRequire(new URL('../../../../packages/engine/package.json', import.meta.url))('playwright-core')
const content = registrationVerificationEmailTemplate({ email: 'friend@example.com', token: 'A'.repeat(43),
  origin: 'https://solipaw.com', supportEmail: 'support@solinker.com',
  expiresAt: new Date('2026-10-12T09:15:00Z') })
await writeFile(new URL('./preview.html', output), content.html)
await writeFile(new URL('./preview.txt', output), content.text)
const browser = await chromium.launch({ headless: true })
try {
  for (const colorScheme of ['light', 'dark']) for (const width of [640, 320]) {
    const page = await browser.newPage({ viewport: { width, height: 720 }, colorScheme })
    await page.route('**/*', (route) => route.abort())
    await page.setContent(content.html)
    const result = await page.evaluate(() => ({
      width: document.documentElement.clientWidth, contentWidth: document.documentElement.scrollWidth,
      background: window.getComputedStyle(document.body).backgroundColor,
      button: window.getComputedStyle(document.querySelector('.mail-button-cell')).backgroundColor,
    }))
    assert.equal(result.contentWidth, result.width, 'Mail must not overflow horizontally')
    assert.equal(result.background, colorScheme === 'light' ? 'rgb(250, 249, 245)' : 'rgb(24, 23, 21)')
    assert.equal(result.button, colorScheme === 'light' ? 'rgb(169, 88, 62)' : 'rgb(204, 120, 92)')
    await page.screenshot({ path: fileURLToPath(new URL(`./preview-${width}${colorScheme === 'dark' ? '-dark' : ''}.png`, output)), fullPage: true })
    console.log(JSON.stringify({ width, colorScheme, ...result }))
    await page.close()
  }
} finally { await browser.close() }
