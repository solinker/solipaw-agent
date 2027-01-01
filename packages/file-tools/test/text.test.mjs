import assert from 'node:assert/strict'
import test from 'node:test'
import { taskTableLimits as limits } from '@solipaw/task-data'
import { readText } from '../dist/text.js'
import { FileImportError } from '../dist/errors.js'

const read = (text, format) => readText(Buffer.from(text), format)
function reject(text, format, code = 'invalid') {
  assert.throws(() => read(text, format), error =>
    error instanceof FileImportError && error.code === code && !error.message.includes('secret'))
}

test('CSV imports quoted multiline values, escaped quotes, empty fields and original text', () => {
  const source = '\uFEFF"编号",Note,Amount,Extra\r\n001,"a,\r\n""b""",1.00,\r\n' +
    '002,"",=SUM(2), x \n,🐾,,+2\r003,"a ""quote""",3,\n'
  const table = read(source, 'csv')
  assert.deepEqual(table.snapshot(), {
    headers: ['编号', 'Note', 'Amount', 'Extra'],
    rows: [['001', 'a,\r\n"b"', '1.00', ''], ['002', '', '=SUM(2)', ' x '], ['', '🐾', '', '+2'], ['003', 'a "quote"', '3', '']],
    pageNumbers: [1, 1, 1, 1],
  })
  assert.deepEqual(read('a,b\n01,', 'csv').snapshot().rows, [['01', '']])
  assert.deepEqual(read('Code\n""\n001\n001', 'csv').snapshot(true).rows, [[''], ['001']])
})

test('malformed or incomplete CSV never returns a partial dataset', () => {
  for (const bad of ['a,b\n1,2\n3', 'a\n1,2', 'a\n"secret', 'a\n"secret"x', 'a\nx"y', 'a\n"escaped""', ',\n1,2'])
    reject(bad, 'csv')
  for (const text of ['', '   \n', 'Header', 'Header\n']) reject(text, 'csv', 'empty')
})

test('flat JSON objects keep numeric lexemes and column order, including prototype-like names', () => {
  const source = '\uFEFF [ {"Code":9007199254740993123,"1":-0,"Label":"001","__proto__":"A"},\n' +
    '{"constructor":"B","Label":true,"1":null,"Code":1.2300,"toString":false}, {"Code":1e+9999}, {} ] '
  assert.deepEqual(read(source, 'json').snapshot(), {
    headers: ['Code', '1', 'Label', '__proto__', 'constructor', 'toString'],
    rows: [
      ['9007199254740993123', '-0', '001', 'A', '', ''],
      ['1.2300', '', 'true', '', 'B', 'false'],
      ['1e+9999', '', '', '', '', ''],
      ['', '', '', '', '', ''],
    ],
    pageNumbers: [1, 1, 1, 1],
  })
})

test('JSON matrices use the first row as headers and decode string escapes once', () => {
  const source = '[["Item","Note","Units"],["A\\"B","\\uD83D\\uDC3E\\n\\\\",null],["C","=SUM(1)",-3.5E-2]]'
  assert.deepEqual(read(source, 'json').snapshot(), {
    headers: ['Item', 'Note', 'Units'], rows: [['A"B', '🐾\n\\', ''], ['C', '=SUM(1)', '-3.5E-2']], pageNumbers: [1, 1],
  })
})

test('reject mixed shapes, duplicate keys, invalid tokens, nested values and trailing content', () => {
  for (const text of [
    '[{"secret":"x","secr\\u0065t":2}]', '{"a":"secret"}', '[1,"secret"]', '[{"x":1},[]]',
    '[["a"],["b","secret"]]', '[["a"],{}]', '[{"x":01}]', '[{"x":1.}]', '[{"x":trueee}]',
    '[{"x":"\\uD800"}]', '[{"x":"\\u0000"}]', '[{"x":"\\p"}]', '[{"x":"a\nb"}]', '[{"x":2,}]',
    '[{"x":2},]', '[["a"],[1]] false', '[][]', '[{"x":', '[["a"],["secret',
  ]) reject(text, 'json')
  for (const text of ['[]', '  ', '[{}]', '[["a"]]']) reject(text, 'json', 'empty')
  for (const text of ['[{"x":[1]}]', '[{"x":{"secret":1}}]', '['.repeat(100_000)]) reject(text, 'json', 'unsupported')
})

test('UTF-8 decoding is strict for both formats and rejects binary NULs', () => {
  for (const format of ['csv', 'json']) {
    reject(Buffer.from([0x61, 0x0a, 0xc0, 0x80]), format, 'encoding')
    reject(Buffer.from('a\nb', 'utf16le'), format, 'encoding')
    reject('\uFEFF', format, 'empty')
  }
})

test('bound field, row, column, expanded sparse cell and character counts before import', () => {
  const max = 'a'.repeat(limits.cellCharacters)
  assert.equal(read('h\n' + max, 'csv').snapshot().rows[0][0], max)
  reject('h\n' + max + 'b', 'csv', 'limit')
  reject('h\n"' + '""'.repeat(max.length + 1) + '"', 'csv', 'limit')
  reject('h\n' + 'v\n'.repeat(limits.rows), 'csv', 'limit')
  reject(','.repeat(limits.columns), 'csv', 'limit')
  reject(JSON.stringify([{ h: max + 'b' }]), 'json', 'limit')
  reject(JSON.stringify(Array.from({ length: limits.columns + 1 }, (_, i) => ({ [i]: 1 }))), 'json', 'limit')
  reject(JSON.stringify([...Array(200).fill({ a: 1 }), Object.fromEntries(Array.from({ length: 100 }, (_, i) => [i, '']))]), 'json', 'limit')
  reject(JSON.stringify(Array(16).fill({ a: max })), 'json', 'limit')
  assert.equal(read(JSON.stringify(Array(limits.rows - 1).fill({ a: 1 })), 'json').stats.rows, limits.rows - 1)
})
