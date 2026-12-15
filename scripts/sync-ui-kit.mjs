import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'

const upstream = new URL('../../../packages/dsh-ui-kit/lib/', import.meta.url)
const snapshot = new URL('../vendor/dsh-ui-kit/', import.meta.url)
const manifestPath = new URL('manifest.json', snapshot)
const files = [
  'Splitter.d.mts', 'Splitter.mjs', 'splitterLogic.mjs',
  'narrowPane.d.mts', 'narrowPane.mjs',
  'pluginPage.d.mts', 'pluginPage.mjs',
  'documentReader.d.mts', 'documentReader.mjs',
]
const digest = bytes => createHash('sha256').update(bytes).digest('hex')
const refresh = process.argv.includes('--refresh')
const upstreamAvailable = existsSync(new URL('../package.json', upstream))

if (refresh) {
  if (!upstreamAvailable) throw new Error('Refresh the UI kit snapshot from the DSH plugins repository.')
  mkdirSync(snapshot, { recursive: true })
  const manifest = {}
  for (const file of files) {
    const bytes = readFileSync(new URL(file, upstream))
    writeFileSync(new URL(file, snapshot), bytes)
    manifest[file] = digest(bytes)
  }
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n')
} else {
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  for (const file of files) {
    const stored = digest(readFileSync(new URL(file, snapshot)))
    if (stored !== manifest[file] || (upstreamAvailable && stored !== digest(readFileSync(new URL(file, upstream))))) {
      throw new Error(`UI kit snapshot mismatch for ${file}. Run pnpm run sync:ui-kit from the source repository.`)
    }
  }
}
