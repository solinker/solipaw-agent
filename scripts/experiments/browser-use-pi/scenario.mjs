// Copied into the isolated fixture's package directory by run.mjs.
// The sole source of worker code is this file. Never pass user, model or page text as executable JS.
import assert from 'node:assert/strict'
import { Browser, BrowserUse } from '@browser_use/pi'
import { createModels } from '@earendil-works/pi-ai'
import { fauxProvider, fauxAssistantMessage, fauxToolCall } from '@earendil-works/pi-ai/providers/faux'

const scripted = (tool, args) => fauxAssistantMessage(fauxToolCall(tool, args), { stopReason: 'toolUse' })
const cell = code => scripted('javascript', { code })

export async function exercise({ cdpUrl, targetId, workspace, page }) {
  const models = createModels()
  const faux = fauxProvider()
  models.setProvider(faux.provider)
  const first = 'Inspect the fixture and increment its counter.'
  const commands = [
    `const originalTab = page.targetId;
     const snap = await page.snapshot();
     const button = snap.nodes.find(node => node.role === 'button' && node.name === 'Increment');
     if (!button) throw new Error('Missing control');
     const box = (await page.cdp('DOM.getBoxModel', {backendNodeId: button.id})).model.content;
     await page.clickAt((box[0]+box[4])/2, (box[1]+box[5])/2);
     console.log(await page.evaluate(() => document.querySelector('output').textContent))`,
    `if (page.targetId !== originalTab) throw new Error('Tab changed');
     console.log(await page.evaluate(() => document.querySelector('output').textContent))`,
  ]
  const observed = []
  const deliver = expected => context => {
    const result = context.messages.at(-1)
    assert.equal(result.role, 'toolResult')
    assert.equal(result.isError, false)
    assert.equal(result.content[0].text.trim(), expected)
    assert(JSON.stringify(context.messages).includes(first))
    return scripted('finish', { result: expected })
  }
  faux.setResponses([cell(commands[0]), deliver('Count 1'), cell(commands[1]), deliver('Count 11'), cell(commands[0])])
  const agent = await BrowserUse.create({
    model: 'faux/faux-1', models, telemetry: false, researchTools: false,
    browser: Browser.chrome({ cdpUrl, targetId }), workspace, allowedDomains: ['127.0.0.1'],
    afterToolCall: async ({ result }) => {
      if (result.isError) throw new Error('Browser Use Pi failed its scripted JS cell')
      observed.push(result.details.targetId)
    },
  })
  const options = { maxSteps: 4, timeoutMs: 15_000, compaction: false }
  try {
    const a = await agent.run(first, options)
    assert.equal(a.status, 'completed', a.error)
    assert.equal(a.output, 'Count 1')
    assert.equal(await page.locator('output').innerText(), a.output)
    const b = agent.followUp('Observe the counter after the operator takes over.', options)
    await agent.pause()
    assert(agent.isPaused)
    // The existing Playwright owner simulates a human handoff on the same physical tab.
    await page.getByRole('button', { name: 'Operator' }).click()
    assert.equal(await page.locator('output').innerText(), 'Count 11')
    await agent.resume()
    const resumed = await b
    assert.equal(resumed.status, 'completed', resumed.error)
    assert.equal(resumed.output, 'Count 11')
    assert.deepEqual(observed, [targetId, targetId])
    const c = agent.followUp('Cancel this increment before its first tool executes.', options)
    await agent.pause()
    assert(agent.isPaused)
    agent.cancel()
    assert.equal((await c).status, 'cancelled')
    assert.equal(await page.locator('output').innerText(), 'Count 11')
    return { firstMs: a.durationMs, followUpMs: resumed.durationMs, modelRequests: faux.state.callCount }
  } finally {
    await agent.close()
  }
}
