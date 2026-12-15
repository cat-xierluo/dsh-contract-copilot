/** Bundle the Word engine into one self-contained ESM module under lib/word-engine.
 *
 * The published package resolves bare specifiers (react, fast-png, its own
 * /internal entry), so it cannot be imported from the page directly. esbuild
 * inlines those and emits the WASM binary next to the bundle. Code splitting
 * stays off on purpose: the package caches its WASM init promise inside the
 * module graph, so a retry must be able to import the whole graph under a new
 * URL instead of reusing a cached chunk that already holds a rejection.
 * Only files in this directory are served by the Host.
 */
import { createHash } from 'node:crypto'
import { cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as esbuild from 'esbuild'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..')
const out = join(root, 'lib', 'word-engine')
const entry = fileURLToPath(import.meta.resolve('@extend-ai/react-docx/vanilla'))
const packageFile = fileURLToPath(import.meta.resolve('@extend-ai/react-docx/package.json'))
const dist = dirname(entry)

await rm(out, { recursive: true, force: true })
await mkdir(out, { recursive: true })
await esbuild.build({
  entryPoints: { index: entry },
  outdir: out,
  outbase: dist,
  bundle: true,
  format: 'esm',
  splitting: false,
  target: 'es2022',
  platform: 'browser',
  minify: false,
  legalComments: 'none',
  loader: { '.wasm': 'file', '.ttf': 'file', '.otf': 'file' },
  logLevel: 'warning',
})

await cp(join(dist, 'docx_wasm_bg.wasm'), join(out, 'docx_wasm_bg.wasm'))
await cp(join(dist, 'docx-import-worker.js'), join(out, 'docx-import-worker.js'))
await cp(join(dist, 'Office-Font-Licenses.txt'), join(out, 'Office-Font-Licenses.txt'))
await cp(join(dist, 'OfficeArt-NOTICES.txt'), join(out, 'OfficeArt-NOTICES.txt'))

const files = []
for (const name of await readdir(out, { recursive: true })) {
  const path = join(out, name)
  const stat = await readFile(path).catch(() => undefined)
  if (!stat) continue
  files.push({ name, bytes: stat.length, sha256: createHash('sha256').update(stat).digest('hex') })
}
const pkg = JSON.parse(await readFile(packageFile, 'utf8'))
await writeFile(join(out, 'manifest.json'), JSON.stringify({
  package: pkg.name, version: pkg.version, license: pkg.license,
  files: Object.fromEntries(files.map(file => [file.name, { bytes: file.bytes, sha256: file.sha256 }])),
}, null, 2) + '\n')
console.log(JSON.stringify({ files: files.length, bytes: files.reduce((sum, file) => sum + file.bytes, 0), out: relative(root, out) }))
