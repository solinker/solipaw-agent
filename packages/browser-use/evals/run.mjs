// Deterministic browser contracts. The tool sequence is scripted, the browser and the plugin are real.
import assert from 'node:assert/strict'
import { BrowserUseSession } from '@solipaw/browser-use'
import { evaluate } from './lab.mjs'

function target(text, role, label) {
  const prefix = '- ' + role + ' ' + JSON.stringify(label) + ' [ref='
  const rows = text.split('\n').map(line => line.trim()).filter(line => line.startsWith(prefix))
  assert.equal(rows.length, 1, 'Expected one matching control')
  const ref = rows[0].slice(prefix.length).match(/^((?:f\d+)?e\d+)\]/)?.[1]
  assert(ref)
  return ref
}

const scenarios = [
  {
    id: 'refresh-one-region',
    html: '<aside>Outside the panel <button>Pick</button></aside>' +
      '<section aria-label="Orchard"><p>Pending</p><button onclick="this.textContent=\'Chosen\'">Pick</button></section>',
    async exercise({ call, session, page, metrics }) {
      const full = await call('browser_snapshot')
      const within = target(full, 'region', 'Orchard')
      await page.locator('p').evaluate(el => { el.textContent = 'Available now' })
      const local = await call('browser_snapshot', { within })
      assert.match(local, /Available now/)
      assert.doesNotMatch(local, /Outside the panel/)
      assert.equal(session.checkpoint.actions, 0)
      const after = await call('browser_click', { target: target(local, 'button', 'Pick') })
      assert.match(after, /Chosen/)
      assert.doesNotMatch(after, /Outside the panel/)
      assert.deepEqual(await page.locator('button').allTextContents(), ['Pick', 'Chosen'])
      metrics.wrongTargets = 0
    },
  },
  {
    id: 'repeat-heavy-page',
    html: '<main><h1>Booking</h1>' + '<p>Weekday opening hours</p>'.repeat(900) +
      '<button>Confirm slot</button><button>Confirm slot</button></main>',
    async exercise({ call, metrics }) {
      const text = await call('browser_snapshot')
      metrics.retainedControls = text.match(/button "Confirm slot" \[ref=/g)?.length ?? 0
      assert.equal(metrics.retainedControls, 2)
      assert.match(text, /\[repeated=900\]/)
      assert.doesNotMatch(text, /Snapshot truncated/)
      assert(text.length < 1000)
    },
  },
  {
    id: 'large-section-continuation',
    html: '<section aria-label="Manifest">' +
      Array.from({ length: 620 }, (_, i) => '<p>Crate ' + i + ' awaits inspection</p>').join('') +
      '<button onclick="this.textContent=\'Reviewed\'">Review last</button></section><aside>Outside manifest</aside>',
    async exercise({ call, metrics }) {
      const first = await call('browser_snapshot')
      const within = target(first, 'region', 'Manifest')
      const region = await call('browser_snapshot', { within })
      const offset = Number(region.match(/nextOffset=(\d+)/)?.[1])
      assert(offset > 0)
      const last = await call('browser_snapshot', { within, offset })
      assert.match(last, /Crate 619/)
      assert.doesNotMatch(last, /Outside manifest|Crate 0 /)
      const verified = await call('browser_click', { target: target(last, 'button', 'Review last') })
      assert.match(verified, /Reviewed/)
      metrics.pagesRead = 2
    },
  },
  {
    id: 'read-current-page', siteSkill: true,
    html: '<h1>Trail notes</h1><p>East gate closed</p><input value="private-note"><iframe srcdoc="private-frame"></iframe>',
    async exercise({ call, session }) {
      const text = await call('browser_snapshot')
      assert.match(text, /East gate closed/)
      assert.doesNotMatch(text, /private-note|private-frame/)
      assert.match(session.instructions(), /Atlas Catalog/)
      assert(session.observed)
      session.invalidate()
      assert.doesNotMatch(session.instructions(), /Atlas Catalog/)
      assert.equal(session.observed, false)
    },
  },
  {
    id: 'same-label-in-three-regions',
    html: ['Amber', 'Blue', 'Green'].map(name =>
      '<article><h2>' + name + '</h2><button onclick="this.textContent=\'Booked\'">Book</button></article>').join(''),
    async exercise({ call, page, metrics }) {
      const snapshot = await call('browser_snapshot')
      metrics.labelsBeforeScoping = snapshot.match(/button "Book" \[ref=/g)?.length
      assert.equal(metrics.labelsBeforeScoping, 3)
      const matches = JSON.parse(await call('browser_find', { query: 'Book', role: 'button' }))
      assert.equal(matches.total, 3)
      const candidates = matches.records.filter(record => record.region === 'Blue')
      metrics.labelsAfterScoping = candidates.length
      assert.equal(candidates.length, 1)
      const updated = await call('browser_click', { target: candidates[0].ref })
      const buttons = await page.getByRole('button').allTextContents()
      metrics.wrongTargets = buttons.filter((text, i) => i !== 1 && text === 'Booked').length
      assert.deepEqual(buttons, ['Book', 'Booked', 'Book'])
      assert.match(updated, /button "Booked"/)
    },
  },
  {
    id: 'nested-card-recycled-during-approval',
    html: ['Clover', 'Iris'].map(name =>
      '<article><div><h2>' + name + '</h2><p>Morning</p></div><div>Available<button onclick="this.textContent=\'Reserved\'">Reserve</button></div></article>').join(''),
    async exercise({ call, gate, page, metrics }) {
      await call('browser_snapshot')
      const choices = JSON.parse(await call('browser_find', { query: 'Reserve', role: 'button' }))
      metrics.regions = choices.records.map(item => item.region)
      const target = choices.records[1].ref
      gate.before = () => page.locator('h2').last().evaluate(el => { el.textContent = 'Juniper' })
      const blocked = await call('browser_click', { target }).then(() => false, () => true)
      metrics.wrongTargets = await page.getByRole('button', { name: 'Reserved', exact: true }).count()
      assert.equal(metrics.wrongTargets, 0)
      assert(blocked)
      assert.deepEqual(metrics.regions, ['Clover', 'Iris'])
    },
  },
  {
    id: 'same-action-in-two-columns',
    html: '<table><tr><th>Team</th><th>Morning</th><th>Evening</th></tr>' +
      '<tr><th scope="row">Finch</th><td><button>Assign</button></td><td><button>Assign</button></td></tr></table>' +
      '<script>document.onclick = e => { e.target.textContent = "Assigned" }</script>',
    async exercise({ call, page, metrics }) {
      await call('browser_snapshot')
      const match = JSON.parse(await call('browser_find', { query: 'Evening', role: 'button' }))
      metrics.matches = match.total
      assert.equal(match.total, 1)
      assert.equal(match.records[0].region, 'Finch')
      await call('browser_click', { target: match.records[0].ref })
      const buttons = await page.getByRole('button').allTextContents()
      metrics.wrongTargets = Number(buttons[0] !== 'Assign')
      assert.deepEqual(buttons, ['Assign', 'Assigned'])
    },
  },
  {
    id: 'spatial-twins-after-reflow',
    html: '<div style="display:flex"><button>Open</button><button>Open</button></div>' +
      '<script>document.onclick = e => { e.target.textContent = "Opened" }</script>',
    async exercise({ call, page, gate, metrics }) {
      const right = async () => {
        const snapshot = await call('browser_snapshot')
        assert.match(snapshot, /\[box=/)
        const hits = JSON.parse(await call('browser_find', { query: 'Open', role: 'button' }))
        return hits.records.sort((a, b) => b.box.x - a.box.x)[0].ref
      }
      const original = await right()
      gate.before = () => page.locator('div').evaluate(el => { el.style.flexDirection = 'row-reverse' })
      await assert.rejects(call('browser_click', { target: original }))
      gate.before = undefined
      const refreshed = await right()
      assert.notEqual(original, refreshed)
      await call('browser_click', { target: refreshed })
      const buttons = await page.getByRole('button').allTextContents()
      metrics.wrongTargets = Number(buttons[1] !== 'Open')
      assert.deepEqual(buttons, ['Opened', 'Open'])
    },
  },
  {
    id: 'covered-during-approval',
    html: '<button onclick="this.textContent=\'Applied\'">Apply</button><div hidden style="position:fixed;inset:0"></div>',
    async exercise({ call, page, gate, session, metrics }) {
      const before = await call('browser_snapshot')
      gate.before = () => page.locator('div').evaluate(el => { el.hidden = false })
      await assert.rejects(call('browser_click', { target: target(before, 'button', 'Apply') }))
      metrics.dispatched = session.checkpoint.actions
      assert.equal(metrics.dispatched, 0)
      assert.equal(session.observed, false)
      assert.equal(await page.getByRole('button').textContent(), 'Apply')
    },
  },
  {
    id: 'structured-table-pagination',
    html: '<table><tr><th>Branch</th><th>Stock</th></tr><tr><td>North</td><td>18</td></tr>' +
      '<tr><td>East</td><td>0</td></tr><tr><td>West</td><td>7</td></tr></table>',
    async exercise({ call, session, metrics }) {
      await call('browser_snapshot')
      const first = JSON.parse(await call('browser_extract', { kind: 'rows', limit: 2 }))
      assert.equal(first.source, 'approved_snapshot')
      assert.equal(first.nextOffset, 2)
      assert.equal(first.total, 4)
      const last = JSON.parse(await call('browser_extract', { kind: 'rows', offset: first.nextOffset, limit: 2 }))
      assert.equal(last.nextOffset, null)
      assert.equal(last.snapshotTruncated, false)
      const rows = [...first.records, ...last.records]
      assert.deepEqual(rows.map(row => row.cells), [['Branch', 'Stock'], ['North', '18'], ['East', '0'], ['West', '7']])
      assert.equal(rows[0].header, true)
      assert.equal(session.checkpoint.observations, 1, 'Queries must reuse the approved observation')
      metrics.records = rows.length - 1
    },
  },
  {
    id: 'form-and-visible-evidence',
    html: '<label>Route <select onchange="document.querySelector(\'output\').textContent=this.value">' +
      '<option>Bay</option><option>Grove</option></select></label><output>Bay</output>',
    async exercise({ call, session, page }) {
      const original = await call('browser_snapshot')
      assert.match(session.instructions(), /Match each field/)
      const result = await call('browser_select_option', { target: target(original, 'combobox', 'Route'), values: ['Grove'] })
      assert.match(result, /Grove/)
      assert.equal(await page.locator('output').textContent(), 'Grove')
      assert.equal(session.checkpoint.outcome, 'changed')
    },
  },
  {
    id: 'asynchronous-transition',
    html: '<button onclick="document.body.setAttribute(\'aria-busy\',\'true\');setTimeout(()=>{' +
      'document.querySelector(\'output\').textContent=\'Ready\';document.body.removeAttribute(\'aria-busy\')},180)">Refresh</button><output>Queue</output>',
    async exercise({ call }) {
      const original = await call('browser_snapshot')
      const result = await call('browser_click', { target: target(original, 'button', 'Refresh') })
      assert.match(result, /Ready/)
    },
  },
  {
    id: 'stale-after-handoff',
    html: '<button onclick="this.textContent=\'Submitted\'">Review</button>',
    async exercise({ call, session, page }) {
      const before = await call('browser_snapshot')
      session.invalidate()
      await assert.rejects(call('browser_click', { target: target(before, 'button', 'Review') }))
      assert.equal(await page.locator('button').textContent(), 'Review')
      await call('browser_snapshot')
      assert(session.observed)
    },
  },
  {
    id: 'new-record-during-approval',
    html: '<article><h2>Hillside</h2><button onclick="this.textContent=\'Changed\'">Edit</button></article>',
    async exercise({ call, gate, page }) {
      const before = await call('browser_snapshot')
      gate.before = () => page.locator('h2').evaluate(element => { element.textContent = 'Pine' })
      await assert.rejects(call('browser_click', { target: target(before, 'button', 'Edit') }))
      assert.equal(await page.locator('button').textContent(), 'Edit')
      assert.equal(await page.locator('h2').textContent(), 'Pine')
    },
  },
  {
    id: 'stalled-action-limit',
    html: '<button data-clicks="0" onclick="this.dataset.clicks++">Refresh</button>',
    async exercise({ call, session, page }) {
      let text = await call('browser_snapshot')
      text = await call('browser_click', { target: target(text, 'button', 'Refresh') })
      await assert.rejects(call('browser_click', { target: target(text, 'button', 'Refresh') }))
      assert.equal(await page.locator('button').getAttribute('data-clicks'), '1')
      assert.equal(session.checkpoint.unchanged, 1)
      assert.equal(session.checkpoint.blocked, 1)
    },
  },
  {
    id: 'uncertain-submit-does-not-replay',
    html: '<button data-clicks="0" onclick="this.dataset.clicks++">Submit</button>',
    async exercise({ call, session, gate, page, metrics }) {
      const before = await call('browser_snapshot')
      gate.rejectRead = true
      await assert.rejects(call('browser_click', { target: target(before, 'button', 'Submit') }))
      assert.equal(session.observed, false)
      gate.rejectRead = false
      const after = await call('browser_snapshot')
      await assert.rejects(call('browser_click', { target: target(after, 'button', 'Submit') }))
      metrics.duplicateWrites = Number(await page.locator('button').getAttribute('data-clicks')) - 1
      assert.equal(metrics.duplicateWrites, 0)
      assert.equal(session.checkpoint.blocked, 1)
      assert.equal(session.checkpoint.uncertain, 1)
    },
  },
  {
    id: 'authorized-visual-region',
    vision: true,
    html: '<canvas width="260" height="70"></canvas><script>' +
      'const c = document.querySelector("canvas").getContext("2d");' +
      'c.fillStyle="white";c.fillRect(0,0,260,70);c.fillStyle="black";c.font="36px Arial";c.fillText("HARBOR",12,49)</script>',
    async exercise({ call, capture, session, metrics }) {
      const before = await call('browser_snapshot')
      assert.doesNotMatch(before, /HARBOR/)
      const visual = before.match(/^(v\d+) · canvas/m)?.[1]
      assert(visual)
      assert.match(session.instructions(), /browser_ocr/)
      await assert.rejects(call('browser_click', { target: visual }))
      const data = JSON.parse(await call('browser_ocr', { target: visual }))
      assert.equal(data.source, 'local_ocr')
      assert.equal(data.text.replace(/\s/g, ''), 'HARBOR')
      metrics.ocrConfidence = data.confidence
      const crop = await capture(visual)
      assert.equal(crop.mimeType, 'image/png')
      const bytes = Buffer.from(crop.data, 'base64')
      assert.equal(bytes.readUInt32BE(16), 260)
      assert.equal(bytes.readUInt32BE(20), 70)
      metrics.imageBytes = bytes.length
      assert.equal(metrics.visualApprovals, 2)
      session.invalidate()
      await assert.rejects(call('browser_screenshot', { target: visual }))
      assert.equal(metrics.visualApprovals, 2)
    },
  },
  {
    id: 'twelve-page-review',
    html: '<h1>Trail inventory</h1><output>Page 1</output>' +
      '<button onclick="document.querySelector(\'output\').textContent=\'Page \'+(++window.index)">Next</button>' +
      '<script>window.index=1</script>',
    async exercise({ call, session, page, metrics }) {
      let text = await call('browser_snapshot')
      for (let i = 2; i <= 12; i++) {
        text = await call('browser_click', { target: target(text, 'button', 'Next') })
        assert(text.includes('Page ' + i))
        assert.equal(session.checkpoint.outcome, 'changed')
      }
      assert.equal(await page.locator('output').textContent(), 'Page 12')
      metrics.pagesObserved = session.checkpoint.observations
      assert.equal(metrics.pagesObserved, 12)
      assert.equal(session.checkpoint.blocked, 0)
    },
  },
  {
    id: 'bounded-history',
    // Keep these entries distinct so the history budget is exercised after DOM compression.
    html: '<h1>Screening schedule</h1>' + Array.from({ length: 140 }, (_, i) => '<p>Autumn afternoon performance ' + i + '</p>').join(''),
    async exercise({ session, call, metrics }) {
      const text = await call('browser_snapshot')
      const result = (id, data) => ({ role: 'toolResult', toolCallId: id, toolName: 'browser_snapshot',
        content: [{ type: 'text', text: data }] })
      const messages = [
        { role: 'user', content: 'Read the schedule' },
        ...['a', 'b', 'c'].flatMap(id => [
          { role: 'assistant', content: [{ type: 'toolCall', id, name: 'browser_snapshot', arguments: {} }] },
          result(id, text),
        ]),
      ]
      metrics.beforeChars = JSON.stringify(messages).length
      const projected = session.compact(messages, text.length + 1300)
      metrics.afterChars = JSON.stringify(projected).length
      assert(metrics.afterChars < metrics.beforeChars)
      assert.equal(projected.at(-1).content[0].text, text)
      assert.equal(messages[2].content[0].text, text)
      assert.deepEqual(projected.map(row => row.toolCallId), messages.map(row => row.toolCallId))
    },
  },
]

async function run(scenario, page, metrics) {
  const gate = {}
  const session = new BrowserUseSession({ extended: true, allowed: name => !!scenario.vision || !['browser_ocr', 'browser_screenshot'].includes(name) })
  const signal = globalThis.AbortSignal.timeout(30_000)
  try {
    const plugin = await session.activate({
      page, context: page.context(),
      async run(action, perform) {
        if (action.name === 'browser_screenshot' || action.name === 'browser_ocr') {
          assert.equal(action.requiresApproval, true)
          metrics.visualApprovals = (metrics.visualApprovals ?? 0) + 1
        }
        if (gate.rejectRead && action.name === 'browser_snapshot') throw new Error('Declined')
        await gate.before?.(action)
        return perform()
      },
    }, { vision: !!scenario.vision })
    const execute = async (name, args = {}) => {
      metrics.toolCalls++
      const tool = plugin.tools.find(item => item.name === name)
      assert(tool, 'Tool missing: ' + name)
      return tool.execute('lab-' + metrics.toolCalls, args, signal)
    }
    const capture = async target => (await execute('browser_screenshot', { target })).content.find(part => part.type === 'image')
    const call = async (name, args) => {
      const result = await execute(name, args)
      const text = result.content.filter(part => part.type === 'text').map(part => part.text).join('\n')
      metrics.observationChars += text.length
      return text
    }
    await scenario.exercise({ session, page, gate, call, capture, metrics })
  } finally {
    if (signal.aborted) metrics.reason = 'budget'
    metrics.checkpoint = session.checkpoint
    await session.close()
  }
}

await evaluate('scripted-tools', scenarios, run)
