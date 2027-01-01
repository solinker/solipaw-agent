// The browser, Pi agent, MCP client/server and Electron RPC are real. Only the model is scripted.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'

function sendReply(response, tool, args) {
  const id = randomUUID()
  const event = (delta, finish_reason = null) => response.write('data: ' + JSON.stringify({
    id, object: 'chat.completion.chunk', model: 'local-test', created: Math.floor(Date.now() / 1000),
    choices: [{ index: 0, delta, finish_reason }],
  }) + '\n\n')
  response.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' })
  event({ role: 'assistant' })
  if (args) {
    event({ tool_calls: [{ index: 0, id: 'call_' + id, type: 'function', function: { name: tool, arguments: '' } }] })
    event({ tool_calls: [{ index: 0, function: { arguments: JSON.stringify(args) } }] })
  } else event({ content: tool })
  event({}, args ? 'tool_calls' : 'stop')
  response.end('data: [DONE]\n\n')
}

export async function verifyBrowserUse({ client, page, profileId, origin, events }) {
  const { scope } = await client.models.list()
  const modelKey = randomUUID()
  const decoyText = 'Other-tab-' + randomUUID()
  const button = page.locator('button')
  const firstReply = 'Button changed to 42.'
  const secondReply = 'Checked the updated page.'
  let modelCalls = 0
  let failure
  let decoy
  const server = createServer(async (request, response) => {
    try {
      assert.equal(request.url, '/v1/chat/completions')
      assert.ok(request.headers.authorization === 'Bearer ' + modelKey)
      const chunks = []
      for await (const chunk of request) chunks.push(chunk)
      const payload = JSON.parse(Buffer.concat(chunks).toString())
      assert.equal(payload.stream, true)
      assert.equal(payload.model, 'local-test')
      assert.ok(!JSON.stringify(payload).includes(decoyText), 'unexpected data from the other tab')
      const last = payload.messages.at(-1)
      const result = typeof last.content === 'string' ? last.content : last.content.map(part => part.text).join('')
      const snapshot = () => sendReply(response, 'browser_snapshot', {})
      const click = name => {
        assert.equal(last.role, 'tool')
        assert.ok(payload.tools.some(tool => tool.function.name === 'browser_click'))
        const ref = result.match(/button "([^"]+)" \[ref=((?:f\d+)?e\d+)\]/)
        assert.ok(ref && ref[1] === name, 'expected a real snapshot of the ' + name + ' button')
        sendReply(response, 'browser_click', { target: ref[2] })
      }
      switch (++modelCalls) {
        case 1:
          assert.deepEqual(payload.tools.map(tool => tool.function.name).sort(), ['browser_navigate', 'browser_snapshot'])
          return snapshot()
        case 2: return click('Test')
        case 3:
        case 8:
          assert.equal(last.role, 'tool')
          assert.match(result, /button "42" \[ref=(?:f\d+)?e\d+\]/)
          return sendReply(response, modelCalls === 3 ? firstReply : secondReply)
        case 4:
          assert.ok(payload.messages.some(msg => msg.role === 'assistant' && msg.content === firstReply))
          return snapshot()
        case 5: return click('42') // Paused at the approval prompt. Must never dispatch this click.
        case 6:
          assert.equal(last.role, 'tool')
          assert.equal(await button.textContent(), 'Manual')
          return snapshot()
        case 7: return click('Manual')
        default: assert.fail('unexpected model step')
      }
    } catch (error) {
      failure ??= error
      response.writeHead(500).end()
    }
  })
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve))
  let conversation
  let replyId
  let staleRequest
  let paused = false
  let selected = false
  const approvals = []
  const control = (action, requestId, pageId) => client.chat.control({ scope, id: conversation, replyId, action, requestId, pageId })
  try {
    const { defaultModel: selection } = await client.models.save({
      scope, name: 'Local test', baseURL: 'http://127.0.0.1:' + server.address().port + '/v1',
      apiKey: modelKey, models: ['local-test'], systemPrompt: '',
    })
    await button.evaluate(element => {
      element.textContent = 'Test'
      element.dataset.clicks = '0'
      element.addEventListener('click', () => { element.dataset.clicks = String(Number(element.dataset.clicks) + 1) })
    })
    // Deliberately make the newest tab indistinguishable by origin. The user picks
    // the first page once. Even refocusing the decoy must not redirect the follow-up.
    decoy = await page.context().newPage()
    await decoy.goto(origin + '/probe#' + decoyText)
    await decoy.locator('button').evaluate((element, text) => {
      element.ownerDocument.title = text
      element.textContent = text
    }, decoyText)
    for (const expected of [firstReply, secondReply]) {
      await decoy.bringToFront()
      const stream = await client.chat.send({
        scope, id: conversation, selection, profileId, groupId: null,
        message: conversation ? 'Continue on the same page' : 'Click the test button',
      }, { signal: globalThis.AbortSignal.timeout(20_000) })
      let finished = false
      for await (const event of stream) {
        if (failure) throw failure
        if (event.type === 'start') {
          conversation ??= event.id
          assert.equal(event.id, conversation)
          replyId = event.history.messages.at(-1).id
        } else if (event.type === 'browser') {
          const { phase, requestId } = event.progress
          if (phase === 'selecting') {
            assert.equal(selected, false)
            assert.equal(modelCalls, 1)
            const { tabs } = event.progress
            assert(!JSON.stringify(tabs).includes(decoyText))
            assert.equal(tabs.filter(tab => tab.origin === origin).length, 2)
            const target = tabs.find(tab => tab.position === page.context().pages().indexOf(page) + 1)
            assert.equal(target?.origin, origin)
            assert.ok((await control('select', requestId, target.id)).ok)
            selected = true
          } else if (phase === 'approval') {
            assert.ok(selected)
            assert.ok(requestId && !approvals.includes(requestId))
            approvals.push(requestId)
            if (modelCalls === 5) {
              staleRequest = requestId
              assert.ok((await control('pause')).ok)
            } else {
              if (staleRequest) assert.equal((await control('approve', staleRequest)).ok, false)
              assert.ok((await control('approve', requestId)).ok)
            }
          } else if (phase === 'paused' && !paused) {
            assert.ok(staleRequest)
            paused = true
            assert.equal(await button.getAttribute('data-clicks'), '1')
            await button.evaluate(element => { element.textContent = 'Manual' })
            assert.ok((await control('resume')).ok)
          }
        } else if (event.type === 'finish') {
          const assistant = event.history.messages.at(-1)
          assert.equal(assistant.status, 'complete', assistant.error)
          assert.equal(assistant.text, expected)
          assert.deepEqual(assistant.pluginIds, ['solipaw.browser'])
          assert.deepEqual(assistant.browserSteps, { snapshots: expected === firstReply ? 2 : 3, actions: 1 })
          assert(!approvals.some(token => JSON.stringify(event.history).includes(token)))
          finished = true
        }
      }
      assert.ok(finished)
      assert.equal(await button.textContent(), '42')
      assert.equal(await button.getAttribute('data-clicks'), expected === firstReply ? '1' : '2')
    }
    assert.ok(paused)
    assert.equal(approvals.length, 8)
    assert.equal(modelCalls, 8)
    assert.equal(await decoy.locator('button').textContent(), decoyText)
    assert.equal(events.filter(([action]) => action === 'key').length, 1)
    assert.equal(events.filter(([action]) => action === 'acquire').length, 1)
    assert.equal(events.filter(([action]) => action === 'release').length, 0)
    assert.equal(page.isClosed(), false)
  } finally {
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
    await decoy?.close()
    if (!page.isClosed()) await button.evaluate(element => { element.textContent = '42' })
  }
}
