import assert from 'node:assert/strict'
import test from 'node:test'
import { BrowserTaskState } from '../dist/context/state.js'

const initial = '- button "Apply" [ref=e1]'
const click = ['browser_click', 'button “Apply”']
const progress = ['browser_click', 'button “Next”']

test('a dispatched but unconfirmed write stays blocked after rereading, page changes and handoff', () => {
  const state = new BrowserTaskState()
  state.observe(initial)
  state.dispatched(...click)
  assert.throws(() => state.beforeAction(...click), /awaiting verification/)
  state.uncertain()
  state.uncertain()
  assert.equal(state.checkpoint.outcome, 'uncertain')
  assert.equal(state.checkpoint.uncertain, 1)
  assert.match(state.feedback, /Do not repeat/)
  assert.doesNotThrow(() => state.beforeAction('browser_snapshot'))
  state.observe(initial.replace('e1', 'e2'))
  assert.throws(() => state.beforeAction(...click), /Do not repeat/)
  state.invalidate()
  state.observe(initial + '\n- heading "Updated"')
  assert.throws(() => state.beforeAction(...click), /Do not repeat/)
  assert.equal(state.checkpoint.blocked, 3)
  assert.equal(state.recovering, true)
  assert.doesNotThrow(() => state.beforeAction(...progress))
  assert.doesNotThrow(() => new BrowserTaskState().beforeAction(...click))
})

test('handoff during dispatch preserves the no-replay guard without recording the target', () => {
  const state = new BrowserTaskState()
  state.dispatched('browser_select_option', 'combobox “Marker”')
  state.invalidate()
  assert.equal(state.checkpoint.outcome, 'interrupted')
  assert.equal(state.checkpoint.uncertain, 1)
  state.observe('- combobox "Marker" [ref=e8]')
  assert.throws(() => state.beforeAction('browser_select_option', 'combobox “Marker”'), /Do not repeat/)
  assert.doesNotMatch(JSON.stringify(state.checkpoint), /Marker/)
})

test('the first unchanged click is protected across rereads, ref changes, handoff and unrelated activity', () => {
  const state = new BrowserTaskState()
  state.observe(initial)
  state.beforeAction(...click)
  state.dispatched(...click)
  state.observe(initial.replace('e1', 'e12'))
  assert.equal(state.checkpoint.outcome, 'unchanged')
  assert.equal(state.checkpoint.unchanged, 1)
  assert.equal(state.recovering, true)
  assert.throws(() => state.beforeAction(...click), /No visible progress/)
  state.beforeAction(...progress)
  state.dispatched(...progress)
  state.observe('- heading "Another result page"')
  state.invalidate()
  state.observe(initial)
  assert.throws(() => state.beforeAction(...click), /No visible progress/)
  assert.equal(state.checkpoint.blocked, 2)
})

test('click replay keys distinguish full filtered context and pages, hiding paths from checkpoints', () => {
  const state = new BrowserTaskState()
  const page = 'https://fixture.invalid/private?project=1'
  const item = { role: 'button', name: 'Apply', region: 'Project title '.repeat(4) + 'Amber', column: 'Start' }
  const check = (address, target) => state.beforeAction(...click, undefined, address, target)
  state.observe(initial)
  state.dispatched(...click, undefined, undefined, page, item)
  state.observe(initial)
  assert.throws(() => check(page + '#elsewhere', { ...item, ref: 'e99' }), /No visible progress/)
  assert.doesNotThrow(() => check(page, { ...item, region: item.region.replace('Amber', 'Blue') }))
  assert.doesNotThrow(() => check(page, { ...item, column: 'Finish' }))
  assert.doesNotThrow(() => check(page.replace('project=1', 'project=2'), item))
  assert.doesNotMatch(JSON.stringify(state.checkpoint), /private|project|Amber/i)
})

test('typing and selection keep the previous repeated no-progress threshold', () => {
  for (const name of ['browser_type', 'browser_select_option']) {
    const state = new BrowserTaskState()
    state.observe(initial)
    for (let i = 0; i < 2; i++) {
      state.beforeAction(name)
      state.dispatched(name)
      state.observe(initial)
    }
    assert.throws(() => state.beforeAction(name), /No visible progress/)
    state.dispatched(...progress)
    state.observe('- heading "Another result page"')
    assert.equal(state.recovering, false)
    assert.doesNotThrow(() => state.beforeAction(name))
  }
})

test('pagination with visible progress, scrolling and waits are not blocked by repeated controls', () => {
  const state = new BrowserTaskState()
  state.observe(initial)
  for (let n = 1; n <= 5; n++) {
    const text = initial + '\n- status "Results page ' + n + '"'
    for (const action of [progress, ['browser_scroll'], ['browser_wait_for']]) {
      state.beforeAction(...action)
      state.dispatched(...action)
      state.observe(text)
    }
  }
  assert.equal(state.checkpoint.actions, 15)
  assert.equal(state.checkpoint.blocked, 0)
  assert.equal(state.recovering, false)
})

test('homonymous controls retain separate replay guards when their confirmed regions differ', () => {
  const state = new BrowserTaskState()
  state.dispatched(...click, 'Amber')
  state.uncertain()
  state.observe(initial)
  assert.throws(() => state.beforeAction(...click, 'Amber'), /Do not repeat/)
  assert.doesNotThrow(() => state.beforeAction(...click, 'Blue'))
  assert.doesNotMatch(JSON.stringify(state.checkpoint), /Amber|Blue/)
})

test('losing the receipt across a redirect cannot authorize a duplicate click', () => {
  const state = new BrowserTaskState()
  state.observe(initial)
  state.dispatched(...click, undefined, undefined, 'https://example.invalid/draft')
  state.uncertain()
  state.observe(initial.replace('e1', 'e2'))
  assert.throws(() => state.beforeAction(...click, undefined, 'https://example.invalid/review'), /Do not repeat/)
})
