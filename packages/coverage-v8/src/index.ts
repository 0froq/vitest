import type { Profiler } from 'node:inspector'
import type { CoverageProviderModule } from 'vitest/node'
import type { ScriptCoverageWithOffset, V8CoverageProvider } from './provider'
import assert from 'node:assert'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readdir, readFile, rm } from 'node:fs/promises'
import inspector from 'node:inspector/promises'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { normalize } from 'pathe'
import { provider } from 'std-env'
import { writeCoverageFile } from './commands'
import { loadProvider } from './load-provider'

// vm pools evaluate this module once per test file, while `process` is shared by every vm context in the worker
const COVERAGE_STATE_KEY = Symbol.for('$$vitest:coverage-v8:state')

interface V8CoverageState {
  enabled: boolean
  extendedContextCoverageDir?: string
  // Use unknown to avoid bundling node:inspector
  session?: unknown | null
}

function getCoverageState(): V8CoverageState {
  // @ts-expect-error untyped property on process
  let state: V8CoverageState | undefined = process[COVERAGE_STATE_KEY]
  if (!state) {
    state = { enabled: false, session: null }
    // @ts-expect-error untyped property on process
    process[COVERAGE_STATE_KEY] = state
  }
  return state
}

const mod: CoverageProviderModule = {
  async startCoverage({ isolate, autoAttachSubprocess, reportsDirectory }) {
    const state = getCoverageState()

    if (isolate === false && state.enabled) {
      return
    }

    state.enabled = true

    if (autoAttachSubprocess) {
      state.extendedContextCoverageDir = resolve(reportsDirectory, '.tmp', randomUUID())
      process.env.NODE_V8_COVERAGE = state.extendedContextCoverageDir
    }

    state.session ||= new inspector.Session()
    const session = state.session as inspector.Session

    session.connect()
    await session.post('Profiler.enable')
    await session.post('Profiler.startPreciseCoverage', { callCount: true, detailed: true })
  },

  async takeCoverage(options): Promise<string | undefined> {
    if (provider === 'stackblitz') {
      return
    }

    const state = getCoverageState()
    const session = state.session as inspector.Session

    if (!session) {
      throw new Error('V8 provider missing inspector session.')
    }

    const coverage = await session.post('Profiler.takePreciseCoverage')
    const result: ScriptCoverageWithOffset[] = []

    // Reduce amount of data sent over rpc by doing some early result filtering
    for (const entry of coverage.result as ScriptCoverageWithOffset[]) {
      if (filterResult(entry)) {
        entry.startOffset =
          options?.moduleExecutionInfo?.get(normalize(fileURLToPath(entry.url)))?.startOffset || 0

        result.push(entry)
      }
    }

    if (state.extendedContextCoverageDir && existsSync(state.extendedContextCoverageDir)) {
      const filenames = await readdir(state.extendedContextCoverageDir)
      const contents = await Promise.all(
        filenames
          .filter((filename) => filename.endsWith('.json'))
          .map(async (filename) => {
            const path = `${state.extendedContextCoverageDir}/${filename}`

            const content = await readFile(path, 'utf8')
            await rm(path)

            return content
          }),
      )

      for (const content of contents) {
        const json: { result: ScriptCoverageWithOffset[] } = JSON.parse(content)

        for (const entry of json.result) {
          if (filterResult(entry)) {
            entry.startOffset = 0
            entry.isExtendedContext = true

            result.push(entry)
          }
        }
      }
    }

    const coverageFilesDirectory = options?.coverageFilesDirectory
    assert(coverageFilesDirectory, 'coverageFilesDirectory is required')

    return await writeCoverageFile(coverageFilesDirectory, { result })
  },

  async stopCoverage({ isolate }) {
    if (isolate === false) {
      return
    }

    const state = getCoverageState()
    const session = state.session as inspector.Session

    if (!session) {
      throw new Error('V8 provider missing inspector session.')
    }

    await session.post('Profiler.stopPreciseCoverage')
    await session.post('Profiler.disable')
    session.disconnect()
    state.session = null
  },

  async getProvider(): Promise<V8CoverageProvider> {
    return loadProvider()
  },
}
export default mod

function filterResult(coverage: Profiler.ScriptCoverage): boolean {
  if (!coverage.url.startsWith('file://')) {
    return false
  }

  if (coverage.url.includes('/node_modules/')) {
    return false
  }

  if (coverage.url.includes('/@id/@vitest/')) {
    return false
  }

  if (coverage.url.includes('/@vite/client')) {
    return false
  }

  return true
}
