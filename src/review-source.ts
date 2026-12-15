import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, open, rename, rm } from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import type { PluginConfig } from './config.ts'
import type { ReviewPreflight } from './session-types.ts'
import { readReviewerProfile } from './skill-config.ts'
import { MAX_CONTRACT_BYTES } from './workbench-protocol.ts'

export { MAX_CONTRACT_BYTES } from './workbench-protocol.ts'

const UPLOAD_TIMEOUT_MS = 15_000
const INSPECTION_TIMEOUT_MS = 10_000
const EXCERPT_CHARS = 4_000
const execFileAsync = promisify(execFile)

export class ReviewSourceError extends Error {
  constructor(readonly code: string, message: string) {
    super(message)
    this.name = 'ReviewSourceError'
  }
}

const INSPECT_DOCX = `
import json, re, sys, zipfile
import xml.etree.ElementTree as ET

MAX_ENTRY = 8 * 1024 * 1024
MAX_TOTAL = 32 * 1024 * 1024
MAX_ENTRIES = 512
W = '{http://schemas.openxmlformats.org/wordprocessingml/2006/main}'
with zipfile.ZipFile(sys.argv[1]) as archive:
    entries = archive.infolist()
    if len(entries) > MAX_ENTRIES or sum(e.file_size for e in entries) > MAX_TOTAL:
        raise ValueError('archive too large')
    names = [entry.filename for entry in entries]
    if len(names) != len(set(names)) or 'word/document.xml' not in names:
        raise ValueError('invalid document parts')
    for entry in entries:
        if entry.flag_bits & 1 or entry.file_size > MAX_ENTRY:
            raise ValueError('invalid archive entry')
        if entry.filename.startswith(('/', '\\\\')) or '..' in re.split(r'[/\\\\]', entry.filename):
            raise ValueError('invalid archive path')
    document = archive.read('word/document.xml')
    if document.startswith((b'\\xff\\xfe', b'\\xfe\\xff')):
        document_text = document.decode('utf-16')
    else:
        document_text = document.decode('utf-8-sig')
    if '<!DOCTYPE' in document_text.upper() or '<!ENTITY' in document_text.upper():
        raise ValueError('invalid document XML')
    root = ET.fromstring(document_text)
    if root.tag != W + 'document' or root.find(W + 'body') is None:
        raise ValueError('invalid document root')
    revision_tags = {W + tag for tag in ('ins', 'del', 'delText', 'moveFrom', 'moveTo', 'cellIns', 'cellDel')}
    if any(node.tag in revision_tags for node in root.iter()):
        print('{"requiresCleanCopy":true}')
        sys.exit(0)
    paragraphs = []
    remaining = 4000
    for paragraph in root.iter(W + 'p'):
        text = ''.join(node.text or '' for node in paragraph.iter(W + 't')).strip()
        if text:
            paragraphs.append(text[:remaining])
            remaining -= min(len(text), remaining)
        if remaining <= 0:
            break
    print(json.dumps({'excerpt': '\\n'.join(paragraphs)[:4000]}, ensure_ascii=False))
`

function sourceName(request: Request): string {
  const encoded = request.headers.get('x-cc-file-name')
  if (!encoded || encoded.length > 768) throw new ReviewSourceError('INVALID_FILENAME', '请选择有效的 Word 文件。')
  let name: string
  try {
    name = decodeURIComponent(encoded)
  } catch {
    throw new ReviewSourceError('INVALID_FILENAME', '文件名编码无效。')
  }
  if (name.length > 200 || Buffer.byteLength(name, 'utf8') > 255 || name !== name.trim() || name === '.' || name === '..'
    || /[/\\<>:"|?*\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(name) || !/\.docx$/iu.test(name)
    || path.basename(name) !== name || path.win32.basename(name) !== name) {
    throw new ReviewSourceError('INVALID_FILENAME', '请选择名称有效的 .docx 文件。')
  }
  return name
}

function partyFrom(excerpt: string, party: '甲方' | '乙方'): string | undefined {
  const matches = [...excerpt.matchAll(new RegExp(`(?:^|\\n)[^\\S\\r\\n]*${party}[^\\S\\r\\n]*[:：][^\\S\\r\\n]*([^\\r\\n]+)`, 'gu'))]
  if (matches.length !== 1) return undefined
  const value = matches[0]?.[1]?.trim()
  return value && value.length <= 100 && !/^[（(【\[]/.test(value) && !/[甲乙]方\s*[:：]/u.test(value) ? value : undefined
}

function reviewerSettings(config: PluginConfig): Record<string, string> {
  try {
    const profile = readReviewerProfile(config.skillRoot)
    if (profile.confirmed !== true) return {}
    return Object.fromEntries([
      ['reviewerAuthor', profile.author],
      ['reviewerOrganization', profile.organization],
      ['reviewerDepartment', profile.department],
    ].filter((entry): entry is [string, string] => typeof entry[1] === 'string' && entry[1].trim() !== '')
      .map(([key, value]) => [key, value.trim()]))
  } catch {
    return {}
  }
}

export async function readReviewSource(
  request: Request,
  config: PluginConfig,
  targetDirectory: string,
): Promise<{ contractName: string; contractPath: string; preflight: ReviewPreflight }> {
  if (request.method !== 'POST') throw new ReviewSourceError('METHOD_NOT_ALLOWED', '请选择文件并重新上传。')
  const mime = request.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase()
  if (mime !== 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    && mime !== 'application/octet-stream') {
    throw new ReviewSourceError('INVALID_CONTENT_TYPE', '仅支持上传 Word .docx 文件。')
  }
  const name = sourceName(request)
  if (!path.isAbsolute(targetDirectory)) throw new ReviewSourceError('INVALID_TARGET', '无法保存合同副本。')
  const declared = request.headers.get('content-length')
  if (declared !== null && (!/^\d+$/.test(declared) || Number(declared) > MAX_CONTRACT_BYTES)) {
    throw new ReviewSourceError('FILE_TOO_LARGE', '合同文件不能超过 8 MiB。')
  }
  if (!request.body) throw new ReviewSourceError('INVALID_DOCUMENT', '合同文件为空。')

  let createdDirectory = false
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined
  let timedOut = false
  const timeout = new AbortController()
  const timer = setTimeout(() => { timedOut = true; timeout.abort() }, UPLOAD_TIMEOUT_MS)
  const onAbort = () => timeout.abort()
  request.signal.addEventListener('abort', onAbort, { once: true })
  try {
    if (request.signal.aborted) throw new ReviewSourceError('UPLOAD_ABORTED', '文件上传已取消。')
    await mkdir(targetDirectory, { mode: 0o700 })
    createdDirectory = true
    const temporary = path.join(targetDirectory, '.upload')
    const contractPath = path.join(targetDirectory, name)
    const file = await open(temporary, 'wx', 0o600)
    const hash = createHash('sha256')
    let total = 0
    try {
      if (timeout.signal.aborted) throw new ReviewSourceError(timedOut ? 'UPLOAD_TIMEOUT' : 'UPLOAD_ABORTED', '文件上传已中断。')
      reader = request.body.getReader()
      const aborted = new Promise<never>((_, reject) => {
        timeout.signal.addEventListener('abort', () => reject(new ReviewSourceError(
          timedOut ? 'UPLOAD_TIMEOUT' : 'UPLOAD_ABORTED',
          timedOut ? '文件上传超时，请重试。' : '文件上传已取消。',
        )), { once: true })
      })
      while (true) {
        const result = await Promise.race([reader.read(), aborted])
        if (result.done) break
        total += result.value.byteLength
        if (total > MAX_CONTRACT_BYTES) throw new ReviewSourceError('FILE_TOO_LARGE', '合同文件不能超过 8 MiB。')
        hash.update(result.value)
        await file.writeFile(result.value)
      }
      if (total === 0 || (declared !== null && Number(declared) !== total)) {
        throw new ReviewSourceError('INVALID_DOCUMENT', '合同文件为空或上传不完整。')
      }
      await file.sync()
    } finally {
      await file.close()
    }
    if (timeout.signal.aborted) throw new ReviewSourceError(timedOut ? 'UPLOAD_TIMEOUT' : 'UPLOAD_ABORTED', '文件上传已中断。')
    let excerpt: string
    try {
      const result = await execFileAsync(config.pythonExecutable || 'python3', ['-I', '-c', INSPECT_DOCX, temporary], {
        timeout: INSPECTION_TIMEOUT_MS,
        maxBuffer: 64 * 1024,
        signal: timeout.signal,
      })
      const parsed: unknown = JSON.parse(result.stdout)
      if (parsed && typeof parsed === 'object' && (parsed as { requiresCleanCopy?: unknown }).requiresCleanCopy === true) {
        throw new ReviewSourceError('SOURCE_HAS_REVISIONS', '合同含未处理的修订。请先在 Word 确认采用的条文并另存副本，再选择该副本。')
      }
      if (!parsed || typeof parsed !== 'object' || typeof (parsed as { excerpt?: unknown }).excerpt !== 'string') {
        throw new Error('invalid inspection result')
      }
      excerpt = (parsed as { excerpt: string }).excerpt.slice(0, EXCERPT_CHARS)
      if (!excerpt.trim()) throw new Error('empty document')
    } catch (error) {
      if (error instanceof ReviewSourceError) throw error
      if (timeout.signal.aborted) throw new ReviewSourceError(timedOut ? 'UPLOAD_TIMEOUT' : 'UPLOAD_ABORTED', '文件上传已中断。')
      throw new ReviewSourceError('INVALID_DOCUMENT', '无法读取该 Word 文件，请检查文件内容。')
    }
    if (timeout.signal.aborted) throw new ReviewSourceError(timedOut ? 'UPLOAD_TIMEOUT' : 'UPLOAD_ABORTED', '文件上传已中断。')
    await rename(temporary, contractPath)
    const partyA = partyFrom(excerpt, '甲方')
    const partyB = partyFrom(excerpt, '乙方')
    return {
      contractName: name.slice(0, -5),
      contractPath,
      preflight: {
        sourceHash: hash.digest('hex'),
        excerpt,
        ...(partyA ? { partyA } : {}),
        ...(partyB ? { partyB } : {}),
        settings: reviewerSettings(config),
      },
    }
  } catch (error) {
    if (reader) void reader.cancel().catch(() => {})
    if (createdDirectory) await rm(targetDirectory, { recursive: true, force: true })
    if (error instanceof ReviewSourceError) throw error
    throw new ReviewSourceError('UPLOAD_FAILED', '合同副本保存失败，请重试。')
  } finally {
    clearTimeout(timer)
    request.signal.removeEventListener('abort', onAbort)
  }
}
