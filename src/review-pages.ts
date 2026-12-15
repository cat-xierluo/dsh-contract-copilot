import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir, userInfo } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import JSZip from 'jszip'

const run = promisify(execFile)
const swift = fileURLToPath(new URL('../scripts/review-pages.swift', import.meta.url))
const word = fileURLToPath(new URL('../scripts/review-word.applescript', import.meta.url))
const office = '/Applications/LibreOffice.app/Contents/MacOS/soffice'
/**
 * Word 与 LibreOffice 都是单实例自动化，渲染必须串行。默认文档视图让每次打开
 * 稿件都排一次版，快速切案时后到请求排队等待，而不是直接以 busy 失败。
 */
let rendering: Promise<unknown> = Promise.resolve()
export class WordLayoutError extends Error {}

/** Only an ephemeral rendering copy is normalized. Do not extract document paths to disk. */
export async function layoutCopy(bytes: Buffer): Promise<Buffer> {
  const zip = await JSZip.loadAsync(bytes)
  const files = Object.values(zip.files)
  let total = 0
  if (files.length > 2400 || !zip.file('word/document.xml')) throw new Error('Unsupported package')
  for (const file of files) {
    if (file.dir) continue
    const size = (file as unknown as { _data: { uncompressedSize: number } })._data.uncompressedSize
    total += size
    if (!Number.isSafeInteger(size) || size < 0 || total > 80 * 1024 * 1024 ||
      /vbaProject|activeX|embeddings\//i.test(file.name)) throw new Error('Unsupported package')
    if (!/\.(xml|rels)$/i.test(file.name)) continue
    const data = await file.async('nodebuffer')
    const xml = data.toString('utf8')
    if (data.length !== size || xml.includes('\u0000') || xml.includes('\uFFFD') || /<!DOCTYPE|<!ENTITY|macroEnabled|DDEAUTO|INCLUDEPICTURE|INCLUDETEXT/i.test(xml)) throw new Error('Unsupported XML')
    if (file.name.endsWith('.rels')) {
      for (const rel of xml.match(/<[^>]*Relationship\b[^>]*>/gi) ?? []) {
        if (/TargetMode\s*=\s*['"]External['"]/i.test(rel) && !/\/hyperlink['"]/i.test(rel)) throw new Error('External content')
      }
    }
    let normalized = xml.replace(/^(<\?xml\b[^?]*?encoding\s*=\s*["'])(?:us-)?ascii(["'])/i, '$1UTF-8$2')
    // Some generated files list optional extension prefixes that were never declared.
    // Limit this repair to the root compatibility attribute, leaving all runs intact.
    if (/^word\/(?:document|comments\w*)\.xml$/i.test(file.name)) {
      normalized = normalized.replace(/<[\w]+:(?:document|comments\w*)\b[^>]*>/, root => {
        const defined = new Set(Array.from(root.matchAll(/\sxmlns:([\w.-]+)=/g), m => m[1]))
        return root.replace(/\smc:Ignorable="([^"]*)"/, (_, value: string) => {
          const kept = value.split(/\s+/).filter(key => defined.has(key))
          if (defined.has('w16du') && !kept.includes('w16du')) kept.push('w16du')
          return kept.length ? ' mc:Ignorable="' + kept.join(' ') + '"' : ''
        })
      })
    }
    if (normalized !== xml) zip.file(file.name, normalized)
  }
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
}

export async function renderPages(bytes: Buffer, engine: 'word' | 'writer', abort: AbortSignal): Promise<{image: string; text: string}[]> {
  if (process.platform !== 'darwin') throw new Error('Unavailable')
  const previous = rendering
  let release!: () => void
  rendering = new Promise<void>(resolve => { release = resolve })
  let root: string | undefined
  try {
    const aborted = new Promise<never>((_, reject) => {
      if (abort.aborted) reject(abort.reason)
      else abort.addEventListener('abort', () => reject(abort.reason), { once: true })
    })
    await Promise.race([previous.catch(() => undefined), aborted])
    const signal = AbortSignal.any([abort, AbortSignal.timeout(65_000)])
    const id = randomUUID()
    // Word can create its export in its own temporary area without requesting
    // a permanent folder grant for a new random working directory every time.
    const base = engine === 'word'
      ? join(userInfo().homedir, 'Library/Containers/com.microsoft.Word/Data/tmp') : tmpdir()
    root = await mkdtemp(join(base, 'contract-preview-'))
    const source = join(root, id + '.docx')
    const pdf = join(root, id + '.pdf')
    await writeFile(source, await layoutCopy(bytes), { mode: 0o600, flag: 'wx' })
    signal.throwIfAborted()
    if (engine === 'word') {
      // Once opened, let Word finish closing this unique copy even if the viewer leaves.
      try {
        await run('/usr/bin/osascript', [word, source, pdf, id + '.docx'], { timeout: 45_000, maxBuffer: 65536 })
      } catch (error) {
        const detail = error as { killed?: boolean; stderr?: string }
        const code = detail.killed ? 'timeout' : detail.stderr?.match(/\((-?\d+)\)\s*$/)?.[1] ?? 'unavailable'
        throw new WordLayoutError(code)
      }
    } else {
      const flag = { type: 'boolean', value: 'true' }
      const options = JSON.stringify({ ExportTrackedChanges: flag, ExportNotesInMargin: flag })
      await run(office, ['--headless', '--norestore', '--nodefault', '--nofirststartwizard',
        '-env:UserInstallation=' + pathToFileURL(join(root, 'profile')).href,
        '--convert-to', 'pdf:writer_pdf_Export:' + options, '--outdir', root, source],
      { cwd: root, signal, timeout: 35_000, maxBuffer: 65536 })
    }
    signal.throwIfAborted()
    const info = await stat(pdf)
    if (!info.isFile() || info.size < 20 || info.size > 48 * 1024 * 1024 ||
        (await readFile(pdf)).subarray(0, 5).toString() !== '%PDF-') throw new Error('Invalid preview')
    const result = await run('/usr/bin/swift', [swift, pdf], { signal, timeout: 35_000, maxBuffer: 26 * 1024 * 1024 })
    const pages = JSON.parse(result.stdout) as unknown
    if (!Array.isArray(pages) || !pages.length || pages.some(item => typeof item?.text !== 'string' || typeof item?.image !== 'string' || !item.image.startsWith('/9j/'))) throw new Error('Invalid pages')
    return pages
  } finally {
    release()
    if (root) await rm(root, { recursive: true, force: true })
  }
}
