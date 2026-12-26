import { defineConfig } from 'vitest/config'

// One worker: gentle on the computer, and plenty fast for these tests.
export default defineConfig({
  test: { include: ['tests/unit/**/*.test.js'], maxWorkers: 1, fileParallelism: false }
})
