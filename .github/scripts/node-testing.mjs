// Sustituto mínimo de 'claude-code/testing' para correr con Node las pruebas de funciones puras
// (tests/pure.test.ts), donde `claude plugin test` no está disponible. Solo cubre lo que usan esas pruebas:
// `test(nombre, [opciones,] cuerpo)` y `expect` con toBe, toEqual, toContain, toBeGreaterThan,
// toBeLessThanOrEqual y `.not`. Ver .github/scripts/pure-tests.sh.
import assert from 'node:assert/strict'
import { test as nodeTest } from 'node:test'

export function test(name, ...rest) {
  const body = rest.at(-1)
  nodeTest(name, () => body())
}

function matchers(actual, message, negate) {
  const check = (pass, text) => assert.ok(negate ? !pass : pass, message ?? `${negate ? 'no ' : ''}${text}`)
  const isEqual = expected => {
    try {
      assert.deepStrictEqual(actual, expected)
      return true
    } catch {
      return false
    }
  }
  return {
    toBe: expected => check(Object.is(actual, expected), `se esperaba ${String(expected)} y llegó ${String(actual)}`),
    toEqual: expected => check(isEqual(expected), `se esperaba ${JSON.stringify(expected)} y llegó ${JSON.stringify(actual)}`),
    toContain: item => check(actual.includes(item), `se esperaba que ${JSON.stringify(actual)} contuviera ${JSON.stringify(item)}`),
    toBeGreaterThan: n => check(actual > n, `se esperaba ${actual} > ${n}`),
    toBeLessThanOrEqual: n => check(actual <= n, `se esperaba ${actual} <= ${n}`),
  }
}

export function expect(actual, message) {
  return { ...matchers(actual, message, false), not: matchers(actual, message, true) }
}
