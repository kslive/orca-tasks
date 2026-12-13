// Маленький expect в духе vitest поверх node:assert — чтобы тесты Paseo переносились почти дословно.
import assert from 'node:assert/strict'

export function expect<T>(actual: T) {
  const api = {
    toBe: (expected: unknown) => assert.equal(actual, expected),
    toEqual: (expected: unknown) => assert.deepEqual(actual, expected),
    toBeNull: () => assert.equal(actual, null),
    toBeUndefined: () => assert.equal(actual, undefined),
    toBeTruthy: () => assert.ok(actual),
    toBeFalsy: () => assert.ok(!actual),
    toHaveLength: (n: number) => assert.equal((actual as { length: number }).length, n),
    toContain: (item: unknown) => assert.ok((actual as unknown as unknown[] | string).includes(item as never), `${String(actual)} не содержит ${String(item)}`),
    toMatch: (re: RegExp) => assert.match(String(actual), re),
    not: {
      toBe: (expected: unknown) => assert.notEqual(actual, expected),
      toEqual: (expected: unknown) => assert.notDeepEqual(actual, expected),
      toContain: (item: unknown) => assert.ok(!(actual as unknown as unknown[] | string).includes(item as never))
    }
  }
  return api
}
