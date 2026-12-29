import type { TestSpecification } from 'vitest/node'
import { isBrowser, isNativeRunner, runVitest, test } from '../utils'

const pools = ['vmForks', 'vmThreads']

for (const pool of pools) {
  test(`v8 coverage starts once per worker in ${pool}`, async ({ skip }) => {
    skip(isBrowser() || isNativeRunner(), 'only relevant for vm pools')

    await runVitest({
      include: ['fixtures/test/vm-coverage-start-*.test.ts'],
      setupFiles: ['fixtures/setup.vm-coverage-start.ts'],
      sequence: { sequencer: Sorter },
      pool,
      fileParallelism: false,
      coverage: {
        reporter: 'json',
      },
    })
  })
}

class Sorter {
  sort(files: TestSpecification[]) {
    return files.sort((a, b) => {
      return a.moduleId.localeCompare(b.moduleId, undefined, { numeric: true })
    })
  }

  shard(files: TestSpecification[]) {
    return files
  }
}
