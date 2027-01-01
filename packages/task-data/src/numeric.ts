// Decimal strings only. Preserve IDs such as "0012" as text, and bound the cost
// of BigInt conversion even when an imported cell is tens of thousands of characters.
const literal = /^([+-]?)(0|[1-9]\d*)(?:\.(\d+))?$/

export function isTableNumber(value: string): boolean {
  if (typeof value !== 'string') return false
  const text = value.trim()
  return text.length <= 128 && literal.test(text)
}

export interface Decimal { units: bigint; scale: number }

export function decimal(value: string): Decimal | undefined {
  const text = value.trim()
  const parts = text.length <= 128 && literal.exec(text)
  if (!parts) return
  const [, sign, integer, fraction = ''] = parts
  return { units: BigInt(sign + integer + fraction), scale: fraction.length }
}

function rescale(value: Decimal, scale: number) {
  return value.units * 10n ** BigInt(scale - value.scale)
}

export function compareDecimal(a: Decimal, b: Decimal) {
  const scale = Math.max(a.scale, b.scale)
  const difference = rescale(a, scale) - rescale(b, scale)
  return difference < 0n ? -1 : difference > 0n ? 1 : 0
}

// Summary scales are always at least six. Strip insignificant fractional zeros only.
function format(units: bigint, scale: number) {
  const digits = (units < 0n ? -units : units).toString().padStart(scale + 1, '0')
  const fraction = digits.slice(-scale).replace(/0+$/, '')
  return (units < 0n ? '-' : '') + digits.slice(0, -scale) + (fraction ? '.' + fraction : '')
}

export function decimalSummary(values: readonly Decimal[]) {
  if (!values.length) return { sum: '', average: '', min: '', max: '' }
  const scale = values.reduce((digits, value) => Math.max(digits, value.scale), 6)
  let sum = 0n
  let min = rescale(values[0], scale)
  let max = min
  for (const value of values) {
    const units = rescale(value, scale)
    sum += units
    if (units < min) min = units
    if (units > max) max = units
  }
  // Divide only after exact addition. Round at the group's greatest decimal
  // scale (at least six places), with ties rounded away from zero.
  const count = BigInt(values.length)
  const average = (sum + (sum < 0n ? -1n : 1n) * (count / 2n)) / count
  return { sum: format(sum, scale), average: format(average, scale), min: format(min, scale), max: format(max, scale) }
}
