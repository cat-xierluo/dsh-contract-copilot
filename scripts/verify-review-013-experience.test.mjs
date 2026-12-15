import test from 'node:test'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

test('CC-DSH-013-E verification entry is executable', async () => {
  const { spawnSync } = await import('node:child_process')
  const cwd = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
  const result = spawnSync(process.execPath, ['scripts/verify-review-013-experience.mjs'], {
    cwd,
    encoding: 'utf8',
    timeout: 600_000,
    maxBuffer: 4 * 1024 * 1024,
  })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(result.stdout + result.stderr)
})
