import { Session } from 'node:inspector/promises'

const startCountKey = Symbol.for('vitest:test:start-precise-coverage-calls')

if (!Reflect.has(process, startCountKey)) {
  Reflect.set(process, startCountKey, 0)

  const post = Session.prototype.post

  Session.prototype.post = function (this: Session, method: string, ...args: unknown[]) {
    if (method === 'Profiler.startPreciseCoverage') {
      Reflect.set(process, startCountKey, Number(Reflect.get(process, startCountKey)) + 1)
    }

    return Reflect.apply(post, this, [method, ...args])
  }
}
