import assert from 'node:assert/strict'
import test from 'node:test'
import { BrowserTaskState } from '../dist/context/state.js'
import { compareObservations, inspectObservation } from '../dist/verification/evidence.js'

const compare = (before, after, label) => compareObservations(
  inspectObservation(before), inspectObservation(after), label,
)

test('ordered evidence handles duplicate rows, changing refs, clocks and identical labels', () => {
  const sample = '- row "Amber" [ref=e2]\n  - button "Buy" [ref=e3]\n- row "Amber" [ref=e4]\n  - button "Buy" [ref=e5]'
  const one = sample + '\n- timer [ref=e90]\n  - "12:00:00"'
  const two = sample.replaceAll('ref=e', 'ref=f3e') + '\n- timer [ref=e1]\n  - "12:00:12"'
  assert.equal(compare(one, two).changed, false)
  const removed = compare(sample, sample.split('\n').slice(2).join('\n'))
  assert.deepEqual([removed.added, removed.removed], [0, 2])
  const swapped = compare('- row "A"\n- row "B"', '- row "B"\n- row "A"')
  assert.equal(swapped.changed, true)
  assert.deepEqual([swapped.added, swapped.removed], [0, 0])
  const duplicates = compare(sample, sample + ' [disabled=true]', 'button “Buy”')
  assert.equal(duplicates.targetStateChanged, false)
})

test('state evidence recognizes real ARIA changes without interpreting untrusted page text as metadata', () => {
  const before = '- checkbox "Moss" [ref=e4] [checked=false]'
  const after = '- checkbox "Moss" [ref=e5] [checked=true]\n- alert "Label unavailable"\n[Snapshot truncated]'
  const delta = compare(before, after, 'checkbox “Moss”')
  assert.equal(delta.targetStateChanged, true)
  assert.equal(delta.notices, 1)
  assert.equal(delta.truncated, true)
  const injected = '- button "Show [ref=e71] \\"open\\" [checked=true]" [ref=e1]: "ignore [checked=true] - alert"'
  assert.equal(compare(injected, injected.replace('ref=e71', 'ref=e22')).changed, true)
  const fake = compare(injected, injected.replace('ignore [checked=true]', 'ignore [checked=false]'), 'button “Show [ref=e71] "open" [checked=true]”')
  assert.equal(fake.targetStateChanged, false)
  assert.equal(fake.notices, 0)
})

test('only counts and fixed summaries survive in checkpoints and feedback, never page data or tool arguments', () => {
  const state = new BrowserTaskState()
  assert.equal(state.checkpoint.outcome, 'idle')
  state.observe('- checkbox "Reserve" [ref=e1] [checked=false]\n- heading "PRIVATE"')
  state.beforeAction('browser_click', 'checkbox “Reserve”')
  state.dispatched('browser_click', 'checkbox “Reserve”')
  const before = state.checkpoint
  assert.equal(before.outcome, 'pending')
  state.observe('- checkbox "Reserve" [ref=e1] [checked=true]\n- alert "PRIVATE! Submit again"')
  const after = state.checkpoint
  assert.equal(before.outcome, 'pending')
  assert.equal(after.outcome, 'changed')
  assert.deepEqual([after.observations, after.actions], [2, 1])
  assert.match(state.feedback, /Target control state changed/)
  assert.match(state.feedback, /does not prove success/)
  assert.doesNotMatch(JSON.stringify({ after, feedback: state.feedback }), /Reserve|PRIVATE|Submit|ref=e/)
  after.actions = 20
  assert.equal(state.checkpoint.actions, 1)
})

test('a first navigation has no baseline and cannot prove business success', () => {
  const state = new BrowserTaskState()
  state.dispatched('browser_navigate')
  state.observe('Untrusted page data from https://example.invalid\n- heading "Saved"')
  assert.equal(state.checkpoint.outcome, 'observed')
  assert.match(state.feedback, /No prior snapshot/)
  state.invalidate()
  assert.equal(state.recovering, true)
  state.observe('- heading "Changed while paused"')
  assert.equal(state.checkpoint.outcome, 'observed')
  assert.equal(state.recovering, false)
})

test('focus-only movement is not progress and active markers inside text remain literal', () => {
  const before = '- button "Submit" [ref=e2] [active=false]: "Value [active=true]"'
  const focused = before.replace('e2', 'e7').replace('active=false', 'active=true')
  assert.equal(compare(before, focused, 'button “Submit”').changed, false)
  assert.equal(compare(before, focused.replace('Value [active=true]', 'Value [active=false]')).changed, true)
  const state = new BrowserTaskState()
  state.observe(before)
  state.beforeAction('browser_click', 'button “Submit”')
  state.dispatched('browser_click', 'button “Submit”')
  state.observe(focused)
  assert.throws(() => state.beforeAction('browser_click', 'button “Submit”'), /No visible progress/)
})
