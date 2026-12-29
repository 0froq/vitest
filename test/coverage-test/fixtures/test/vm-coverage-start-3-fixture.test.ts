import { expect, test } from 'vitest'

test('coverage starts once per worker', () => {
  const starts = Number(
    Reflect.get(process, Symbol.for('vitest:test:start-precise-coverage-calls')),
  )

  expect(starts).toBeLessThanOrEqual(1)
})
