import { execFile, spawn } from 'node:child_process'
import { constants } from 'node:fs'
import { access, mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { MAX_CONTEXT_IMAGE_BYTES, MAX_MATERIAL_CHARS } from './review-context-types.ts'

const UPLOAD_TIMEOUT_MS = 15_000
const OCR_TIMEOUT_MS = 60_000
const OUTPUT_CAP_BYTES = 64 * 1024
/**
 * An oversize upload is refused, not measured. The recognition slot is released
 * before draining so slow clients cannot block other screenshots. The body is
 * still discarded under one short deadline: the official HTTP bridge destroys
 * the socket when a streaming handler returns with an unread request body, and
 * the browser would never see the 413 explanation.
 */
const DRAIN_MAX_BYTES = 64 * 1024 * 1024
const DRAIN_TIMEOUT_MS = 3_000
const HELPER = fileURLToPath(new URL('../scripts/context-ocr.swift', import.meta.url))
const execFileAsync = promisify(execFile)
let activeRecognitions = 0

type ByteReader = ReadableStreamDefaultReader<Uint8Array>

export class ReviewContextImageError extends Error {
  readonly code: string
  constructor(code: string, message: string, readonly status = 400) {
    super(message)
    this.name = 'ReviewContextImageError'
    this.code = `contract-copilot/${code.toLowerCase().replaceAll('_', '-')}`
  }
}

function failure(code: string): ReviewContextImageError {
  switch (code) {
    case 'IMAGE_TOO_LARGE': return new ReviewContextImageError(code, '截图不能超过 5 MiB。', 413)
    case 'UPLOAD_TIMEOUT': return new ReviewContextImageError(code, '截图上传超时，请重试。', 408)
    case 'UPLOAD_ABORTED': return new ReviewContextImageError(code, '截图上传已取消。', 400)
    case 'INVALID_IMAGE': return new ReviewContextImageError(code, '截图无效或尺寸过大，请使用有效的 PNG 或 JPEG 图片。')
    case 'TEXT_TOO_LONG': return new ReviewContextImageError(code, '识别文字超过 4000 字，请裁剪截图或手动输入。')
    case 'OCR_TIMEOUT': return new ReviewContextImageError(code, '截图识别超时，请重试或手动输入。', 504)
    case 'OCR_UNAVAILABLE': return new ReviewContextImageError(code, '本机截图识别不可用，请检查 Xcode 或命令行工具，或手动输入。', 503)
    case 'OCR_BUSY': return new ReviewContextImageError(code, '截图识别繁忙，请稍后重试或手动输入。', 429)
    default: return new ReviewContextImageError('OCR_FAILED', '截图识别失败，请重试或手动输入。', 422)
  }
}

/**
 * Discard the rest of an already-refused body so the bridge can deliver our
 * error. Drains have their own small concurrency cap: they do not hold a
 * recognition slot, and without a cap a client could park many slow streams.
 * Past the cap the stream is cancelled outright and the client sees a dropped
 * connection instead of the explanation.
 */
const MAX_CONCURRENT_DRAINS = 4
let activeDrains = 0

async function drain(request: Request, reader?: ByteReader): Promise<void> {
  let active: ByteReader | undefined
  try { active = reader ?? request.body?.getReader() } catch { return }
  if (!active) return
  if (activeDrains >= MAX_CONCURRENT_DRAINS) { void active.cancel().catch(() => {}); return }
  activeDrains += 1
  let stop: () => void = () => {}
  const halted = new Promise<undefined>((resolve) => { stop = () => resolve(undefined) })
  const abort = () => stop()
  const timer = setTimeout(stop, DRAIN_TIMEOUT_MS)
  request.signal.addEventListener('abort', abort, { once: true })
  if (request.signal.aborted) stop()
  try {
    let drained = 0
    while (drained < DRAIN_MAX_BYTES) {
      const chunk = await Promise.race([active.read(), halted])
      if (chunk === undefined || chunk.done) break
      drained += chunk.value.byteLength
    }
  } catch {
    // The stream failed or was torn down; there is nothing left to explain.
  } finally {
    clearTimeout(timer)
    request.signal.removeEventListener('abort', abort)
    activeDrains -= 1
    void active.cancel().catch(() => {})
  }
}

/** Read the request body up to the limit; the first byte past it refuses the upload. */
async function readImage(request: Request, refused: (reader?: ByteReader) => Promise<never>): Promise<{ bytes: Buffer; type: string }> {
  const mime = request.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase()
  const type = mime === 'image/png' ? 'public.png' : mime === 'image/jpeg' ? 'public.jpeg' : null
  if (!type || !request.body) throw failure('INVALID_IMAGE')
  const length = request.headers.get('content-length')
  if (length !== null && (!/^\d+$/u.test(length) || Number(length) > MAX_CONTEXT_IMAGE_BYTES)) await refused()
  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  let rejectStop: (error: ReviewContextImageError) => void = () => {}
  const stopped = new Promise<never>((_, reject) => { rejectStop = reject })
  const abort = () => rejectStop(failure('UPLOAD_ABORTED'))
  const timer = setTimeout(() => rejectStop(failure('UPLOAD_TIMEOUT')), UPLOAD_TIMEOUT_MS)
  request.signal.addEventListener('abort', abort, { once: true })
  try {
    if (request.signal.aborted) throw failure('UPLOAD_ABORTED')
    while (true) {
      const result = await Promise.race([reader.read(), stopped])
      if (result.done) break
      size += result.value.byteLength
      if (size > MAX_CONTEXT_IMAGE_BYTES) {
        // Hand the live reader over: cancelling it here would tear the body down before the 413 can be sent.
        await refused(reader)
      }
      chunks.push(result.value)
    }
  } catch (error) {
    void reader.cancel().catch(() => {})
    if (error instanceof ReviewContextImageError) throw error
    throw failure('UPLOAD_ABORTED')
  } finally {
    clearTimeout(timer)
    request.signal.removeEventListener('abort', abort)
  }
  if (size === 0) throw failure('INVALID_IMAGE')
  const bytes = Buffer.concat(chunks, size)
  const png = bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
  const jpeg = bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
  if ((type === 'public.png' && !png) || (type === 'public.jpeg' && !jpeg)) throw failure('INVALID_IMAGE')
  return { bytes, type }
}

async function findToolchain(signal: AbortSignal): Promise<{ swift: string; developer: string; sdk: string }> {
  try {
    const { stdout } = await execFileAsync('/usr/bin/xcode-select', ['-p'], {
      timeout: 2_000, maxBuffer: 4096, signal,
    })
    const developer = stdout.trim()
    if (!path.isAbsolute(developer)) throw new Error('Invalid developer directory')
    const xcodeSwift = path.join(developer, 'Toolchains/XcodeDefault.xctoolchain/usr/bin/swift')
    const cltSwift = path.join(developer, 'usr/bin/swift')
    const xcodeSdk = path.join(developer, 'Platforms/MacOSX.platform/Developer/SDKs/MacOSX.sdk')
    const cltSdk = path.join(developer, 'SDKs/MacOSX.sdk')
    for (const [swift, sdk] of [[xcodeSwift, xcodeSdk], [cltSwift, cltSdk]]) {
      try {
        await Promise.all([access(swift, constants.X_OK), access(sdk)])
        return { swift, developer, sdk }
      } catch {
        continue
      }
    }
  } catch {
    if (signal.aborted) throw failure('UPLOAD_ABORTED')
    throw failure('OCR_UNAVAILABLE')
  }
  throw failure('OCR_UNAVAILABLE')
}

/**
 * Recognize text from in-memory image bytes. The screenshot is piped to the
 * helper on stdin and is never written to disk; the scratch directory only
 * holds compiler caches and is removed afterwards.
 */
function runOcr(bytes: Buffer, type: string, scratch: string, toolchain: { swift: string; developer: string; sdk: string }, signal: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) { reject(failure('UPLOAD_ABORTED')); return }
    const cache = path.join(scratch, 'cache')
    const child = spawn(toolchain.swift, ['-module-cache-path', cache, HELPER, type], {
      stdio: ['pipe', 'pipe', 'ignore'], detached: true,
      env: {
        ...process.env, DEVELOPER_DIR: toolchain.developer, SDKROOT: toolchain.sdk,
        TMPDIR: scratch, CLANG_MODULE_CACHE_PATH: cache, SWIFT_MODULECACHE_PATH: cache,
      },
    })
    const output: Buffer[] = []
    let size = 0
    let reason: ReviewContextImageError | undefined
    let stdinError: Error | undefined
    const stop = (error: ReviewContextImageError) => {
      reason ??= error
      try {
        if (child.pid) process.kill(-child.pid, 'SIGKILL')
      } catch {
        child.kill('SIGKILL')
      }
    }
    const abort = () => stop(failure('UPLOAD_ABORTED'))
    const timer = setTimeout(() => stop(failure('OCR_TIMEOUT')), OCR_TIMEOUT_MS)
    signal.addEventListener('abort', abort, { once: true })
    if (signal.aborted) abort()
    // EPIPE and other write failures are expected when the helper exits early; they are classified on 'close'.
    child.stdin.on('error', (error) => { stdinError = error })
    child.stdout.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > OUTPUT_CAP_BYTES) stop(failure('TEXT_TOO_LONG'))
      else output.push(chunk)
    })
    child.on('error', () => { reason ??= failure('OCR_UNAVAILABLE') })
    child.on('close', (code) => {
      clearTimeout(timer)
      signal.removeEventListener('abort', abort)
      if (reason) { reject(reason); return }
      if (code === 2) { reject(failure('INVALID_IMAGE')); return }
      if (code === 3) { reject(failure('OCR_FAILED')); return }
      if (code !== 0) { reject(stdinError ? failure('INVALID_IMAGE') : failure('OCR_UNAVAILABLE')); return }
      const text = Buffer.concat(output).toString('utf8').trim()
      if (text.length > MAX_MATERIAL_CHARS) { reject(failure('TEXT_TOO_LONG')); return }
      if (!text) { reject(failure('OCR_FAILED')); return }
      resolve(text)
    })
    child.stdin.end(bytes)
  })
}

export async function recognizeReviewContextImage(request: Request): Promise<string> {
  if (activeRecognitions >= 2) {
    // Same bridge rule as an oversize upload: a streaming handler must not return
    // with an unread body, or the browser sees a dropped connection instead of 429.
    await drain(request)
    throw failure('OCR_BUSY')
  }
  activeRecognitions += 1
  let held = true
  const releaseSlot = (): void => { if (held) { held = false; activeRecognitions -= 1 } }
  // An oversize upload frees its slot first, then drains; it never blocks recognition for other requests.
  const refused = async (reader?: ByteReader): Promise<never> => {
    releaseSlot()
    await drain(request, reader)
    throw failure('IMAGE_TOO_LARGE')
  }
  try {
    const { bytes, type } = await readImage(request, refused)
    if (process.platform !== 'darwin') throw failure('OCR_UNAVAILABLE')
    const toolchain = await findToolchain(request.signal)
    const scratch = await mkdtemp(path.join(os.tmpdir(), 'dsh-context-ocr-'))
    try {
      return await runOcr(bytes, type, scratch, toolchain, request.signal)
    } finally {
      await rm(scratch, { recursive: true, force: true })
    }
  } finally {
    releaseSlot()
  }
}
