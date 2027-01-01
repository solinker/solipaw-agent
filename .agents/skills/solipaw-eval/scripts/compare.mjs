import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { summary } from '../../../../packages/browser-use/evals/lab.mjs'

const [before, after, metric, ...extra] = process.argv.slice(2)
assert(before && after && !extra.length, 'Usage: compare.mjs A.json B.json [metric]')

function load(file) {
  const { mode, chrome, modelId, results, passed, status } = JSON.parse(readFileSync(file, 'utf8'))
  assert(Array.isArray(results) && results.length, file + ': no scored report (' + status + ')')
  assert(['scripted-tools', 'scripted-pi', 'scripted-journeys', 'local-model'].includes(mode))
  assert(chrome && (mode !== 'local-model' || modelId), file + ': missing browser or model')
  const journeys = mode === 'scripted-journeys'
  // long-tasks.mjs emits a report only after every scripted assertion passes.
  if (journeys) assert.equal(passed, results.length)
  const rows = new Map()
  for (const row of results) {
    assert(typeof row.id === 'string' && row.id)
    if (journeys) {
      assert.equal(typeof row.extend, 'boolean')
      if (row.stoppedAtLimit) {
        row.status = 'waiting'
        row.reason = 'budget'
      } else {
        assert.equal(row.correct, true, 'Expected verified journey: ' + row.id)
        row.status = 'passed'
      }
    }
    assert(['passed', 'failed', 'waiting'].includes(row.status))
    const key = journeys ? row.id + '/extend=' + row.extend : row.id
    assert(!rows.has(key), 'Duplicate scenario: ' + key)
    rows.set(key, row)
  }
  const { results: _, ...counts } = summary(mode, results)
  if (journeys) counts.scriptedChecksPassed = passed
  return { config: { mode, chrome, modelId }, counts, rows }
}

const a = load(before)
const b = load(after)
assert.deepEqual(a.config, b.config, 'Match Lab mode, browser and model')
assert.deepEqual(
  [...a.rows.keys()].sort(),
  [...b.rows.keys()].sort(),
  'Match the same tasks and budgets'
)
const changes = []
const pairs = []
const missing = []
for (const [key, left] of a.rows) {
  const right = b.rows.get(key)
  if (left.status !== 'passed' || right.status !== 'passed') {
    changes.push({
      key,
      before: left.status,
      after: right.status,
      reasons: [left.reason, right.reason],
    })
    continue
  }
  if (!metric) continue
  const x = left[metric]
  const y = right[metric]
  if (!Number.isFinite(x) || !Number.isFinite(y)) missing.push(key)
  else pairs.push({ key, before: x, after: y, delta: y - x })
}

const report = { ...a.config, before: a.counts, after: b.counts, changes }
if (metric) {
  Object.assign(report, { metric, pairs, missing })
  // Show individual pairs only for mixed budgets or incomplete usage reports.
  if (pairs.length && !missing.length && a.config.mode !== 'scripted-journeys') {
    const x = pairs.reduce((sum, p) => sum + p.before, 0)
    const y = pairs.reduce((sum, p) => sum + p.after, 0)
    report.pairedTotals = {
      before: x,
      after: y,
      delta: y - x,
      percent: x ? (100 * (y - x)) / x : null,
    }
  }
}
console.log(JSON.stringify(report, null, 2))
