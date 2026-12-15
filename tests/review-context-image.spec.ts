import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { recognizeReviewContextImage } from '../src/review-context-image.ts'
import { MAX_CONTEXT_IMAGE_BYTES } from '../src/review-context-types.ts'

const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10]

function upload(bytes: Uint8Array, type = 'image/png', headers: Record<string, string> = {}): Request {
  return new Request('http://localhost/ocr', {
    method: 'POST', headers: { 'content-type': type, ...headers }, body: new Uint8Array(bytes),
  })
}

describe('review context image validation', () => {
  it('rejects unsupported types and mismatched image headers', async () => {
    await expect(recognizeReviewContextImage(upload(new Uint8Array([1]), 'image/gif')))
      .rejects.toMatchObject({ code: 'contract-copilot/invalid-image', status: 400 })
    await expect(recognizeReviewContextImage(upload(new Uint8Array([0xff, 0xd8, 0xff])))
    ).rejects.toMatchObject({ code: 'contract-copilot/invalid-image', status: 400 })
  })

  it('enforces the limit on the actual stream without a content-length header', async () => {
    await expect(recognizeReviewContextImage(upload(new Uint8Array(MAX_CONTEXT_IMAGE_BYTES + 1))))
      .rejects.toMatchObject({ code: 'contract-copilot/image-too-large', status: 413 })
  })

  it('fully drains an oversize chunked body so the bridge can still deliver the error', async () => {
    // Without content-length the limit is only found mid-stream, which is where the
    // official HTTP bridge used to destroy the socket before our 413 could be sent.
    const chunk = new Uint8Array(256 * 1024).fill(1)
    let sent = 0
    const total = MAX_CONTEXT_IMAGE_BYTES + 3 * chunk.length
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (sent >= total) { controller.close(); return }
        sent += chunk.length
        controller.enqueue(chunk)
      },
    })
    const request = new Request('http://localhost/ocr', {
      method: 'POST', headers: { 'content-type': 'image/png' }, body, duplex: 'half',
    } as RequestInit)
    await expect(recognizeReviewContextImage(request)).rejects.toMatchObject({ code: 'contract-copilot/image-too-large', status: 413 })
    expect(sent).toBe(total)
  })

  it('rejects an oversize upload that declares its length without waiting for its body', async () => {
    // Browsers always send content-length, so this is the common oversize path. The body
    // may stall forever; the answer must still arrive promptly.
    const body = new ReadableStream<Uint8Array>({ pull() {} })
    const request = new Request('http://localhost/ocr', {
      method: 'POST', headers: { 'content-type': 'image/png', 'content-length': String(MAX_CONTEXT_IMAGE_BYTES + 1) },
      body, duplex: 'half',
    } as RequestInit)
    const started = Date.now()
    await expect(recognizeReviewContextImage(request)).rejects.toMatchObject({ code: 'contract-copilot/image-too-large', status: 413 })
    expect(Date.now() - started).toBeLessThan(10_000)
  })

  it('stops draining an oversize body as soon as the client cancels', async () => {
    const controller = new AbortController()
    // Declares an oversize length and then keeps the body open without sending anything.
    const body = new ReadableStream<Uint8Array>({ pull() {} })
    const request = new Request('http://localhost/ocr', {
      method: 'POST', headers: { 'content-type': 'image/png', 'content-length': String(MAX_CONTEXT_IMAGE_BYTES + 1) },
      body, signal: controller.signal, duplex: 'half',
    } as RequestInit)
    const started = Date.now()
    const pending = recognizeReviewContextImage(request).catch((error: unknown) => error)
    setTimeout(() => controller.abort(), 300)
    await expect(pending).resolves.toMatchObject({ code: 'contract-copilot/image-too-large', status: 413 })
    expect(Date.now() - started).toBeLessThan(2_500)
  })

  it('does not hold a recognition slot while draining a refused upload', async () => {
    const controller = new AbortController()
    const body = new ReadableStream<Uint8Array>({ pull() {} })
    const refusing = recognizeReviewContextImage(new Request('http://localhost/ocr', {
      method: 'POST', headers: { 'content-type': 'image/png', 'content-length': String(MAX_CONTEXT_IMAGE_BYTES + 1) },
      body, signal: controller.signal, duplex: 'half',
    } as RequestInit)).catch((error: unknown) => error)
    await new Promise((resolve) => setTimeout(resolve, 50))
    // Both slots stay free: two more requests are admitted (and answered) while the first is still draining.
    const second = recognizeReviewContextImage(upload(new Uint8Array([1]))).catch((error: unknown) => error)
    const third = recognizeReviewContextImage(upload(new Uint8Array([1]))).catch((error: unknown) => error)
    await expect(second).resolves.toMatchObject({ code: 'contract-copilot/invalid-image' })
    await expect(third).resolves.toMatchObject({ code: 'contract-copilot/invalid-image' })
    controller.abort()
    await refusing
  })

  it('caps how many refused bodies are drained at once and cancels the rest', async () => {
    const oversize = (controller: AbortController) => recognizeReviewContextImage(new Request('http://localhost/ocr', {
      method: 'POST', headers: { 'content-type': 'image/png', 'content-length': String(MAX_CONTEXT_IMAGE_BYTES + 1) },
      body: new ReadableStream<Uint8Array>({ pull() {} }), signal: controller.signal, duplex: 'half',
    } as RequestInit)).catch((error: unknown) => error)
    // Four stalled oversize uploads fill every drain slot; none holds a recognition slot.
    const controllers = Array.from({ length: 4 }, () => new AbortController())
    const draining = controllers.map((controller) => oversize(controller))
    await new Promise((resolve) => setTimeout(resolve, 50))
    let cancelled = false
    const fifth = recognizeReviewContextImage(new Request('http://localhost/ocr', {
      method: 'POST', headers: { 'content-type': 'image/png', 'content-length': String(MAX_CONTEXT_IMAGE_BYTES + 1) },
      body: new ReadableStream<Uint8Array>({ pull() {}, cancel() { cancelled = true } }), duplex: 'half',
    } as RequestInit)).catch((error: unknown) => error)
    // The fifth is refused without waiting for a drain slot: its stream is cancelled and it answers at once.
    await expect(fifth).resolves.toMatchObject({ code: 'contract-copilot/image-too-large', status: 413 })
    expect(cancelled).toBe(true)
    for (const controller of controllers) controller.abort()
    await Promise.all(draining)
  })

  it('stops waiting when the request is aborted', async () => {
    const controller = new AbortController()
    const body = new ReadableStream<Uint8Array>({ pull() {} })
    const request = new Request('http://localhost/ocr', {
      method: 'POST', headers: { 'content-type': 'image/png' }, body,
      signal: controller.signal, duplex: 'half',
    } as RequestInit)
    const result = recognizeReviewContextImage(request)
    controller.abort()
    await expect(result).rejects.toMatchObject({ code: 'contract-copilot/upload-aborted' })
  })

  it('rejects a third simultaneous request and releases slots after cancellation', async () => {
    const controllers = [new AbortController(), new AbortController()]
    const running = controllers.map((controller) => {
      const body = new ReadableStream<Uint8Array>({ pull() {} })
      return recognizeReviewContextImage(new Request('http://localhost/ocr', {
        method: 'POST', headers: { 'content-type': 'image/png' }, body,
        signal: controller.signal, duplex: 'half',
      } as RequestInit)).catch((error: unknown) => error)
    })
    await expect(recognizeReviewContextImage(upload(new Uint8Array([1]))))
      .rejects.toMatchObject({ code: 'contract-copilot/ocr-busy', status: 429 })
    controllers[0].abort()
    await running[0]
    await expect(recognizeReviewContextImage(upload(new Uint8Array([1]))))
      .rejects.toMatchObject({ code: 'contract-copilot/invalid-image' })
    controllers[1].abort()
    await running[1]
  })
})

/** The screenshot is recognized from memory; no file under TMPDIR may contain its bytes at any moment. */
describe.skipIf(process.platform !== 'darwin')('screenshot bytes never reach the disk', () => {
  /**
   * Some sandboxes deny the caches Vision needs; the helper then exits 3 without
   * recognising anything. Probe once so such an environment skips with a reason
   * instead of reporting a product failure.
   */
  let visionUnavailable: string | undefined
  beforeAll(async () => {
    const probeDir = mkdtempSync(path.join(tmpdir(), 'cc-ocr-probe-'))
    vi.stubEnv('TMPDIR', probeDir)
    try {
      const probe = readFileSync(new URL('./fixtures/context-ocr-privacy.png', import.meta.url))
      const text = await recognizeReviewContextImage(upload(probe))
      if (!text.includes('付款')) visionUnavailable = 'Vision returned no text for the synthetic screenshot'
    } catch (error) {
      visionUnavailable = `Vision could not run here: ${error instanceof Error ? error.message : String(error)}`
    } finally {
      vi.unstubAllEnvs()
      rmSync(probeDir, { recursive: true, force: true })
    }
  })
  const needVision = (context: { skip: (note?: string) => void }): void => {
    if (visionUnavailable) context.skip(visionUnavailable)
  }

  let scratch: string
  /** A byte string that no compiler cache or module file would plausibly contain. */
  const markerText = 'CcOcrPrivacyMarker-5f1d9a7e-never-write-me'
  const marker = Buffer.from(markerText)
  function entriesUnder(directory: string): { file: string; isFile: boolean }[] {
    let entries
    try {
      entries = readdirSync(directory, { withFileTypes: true })
    } catch (error) {
      // Swift can remove a compiler directory between listing its parent and visiting it.
      if (directory !== scratch && (error as NodeJS.ErrnoException).code === 'ENOENT') return []
      throw error
    }
    return entries.flatMap((entry) => {
      const file = path.join(directory, entry.name)
      const item = { file, isFile: entry.isFile() }
      return entry.isDirectory() ? [item, ...entriesUnder(file)] : [item]
    })
  }

  const leaked = (): string[] => entriesUnder(scratch).filter(({ file, isFile }) => {
    if (!isFile) return false
    try {
      return readFileSync(file).includes(marker)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
      throw error
    }
  }).map(({ file }) => file)
  let watcher: ReturnType<typeof setInterval> | undefined
  let duringRun: string[][] = []
  const watch = (): void => {
    // Sampling the whole tree every few ms competes with Swift's first compile; a coarse sample still spans the run.
    watcher = setInterval(() => { duringRun.push(leaked()) }, 100)
  }
  const unwatch = (): void => { if (watcher) clearInterval(watcher); watcher = undefined }

  beforeEach(() => {
    scratch = mkdtempSync(path.join(tmpdir(), 'cc-ocr-privacy-'))
    duringRun = []
    vi.stubEnv('TMPDIR', scratch)
  })
  afterEach(() => {
    unwatch()
    vi.unstubAllEnvs()
    rmSync(scratch, { recursive: true, force: true })
  })

  /** PNG signature plus our marker; the helper rejects it in memory as undecodable. */
  function taggedPng(): Uint8Array {
    const bytes = Buffer.alloc(4096, 0x5a)
    Buffer.from(PNG_SIGNATURE).copy(bytes)
    marker.copy(bytes, 64)
    return bytes
  }

  function realScreenshot(): Uint8Array {
    return new Uint8Array(readFileSync(new URL('./fixtures/context-ocr-privacy.png', import.meta.url)))
  }

  it('leaves no uploaded image behind while a rejected image is processed or afterwards', { timeout: 60_000 }, async (context) => {
    needVision(context)
    watch()
    await expect(recognizeReviewContextImage(upload(taggedPng()))).rejects.toMatchObject({ code: 'contract-copilot/invalid-image' })
    unwatch()
    expect(duringRun.flat()).toEqual([])
    expect(readdirSync(scratch)).toEqual([])
  })

  it('cancels a recognition that is already running and leaves no uploaded image behind', { timeout: 60_000 }, async (context) => {
    needVision(context)
    // The body is complete, so the request is past the measuring read. The helper's compiler cache
    // directory inside the request scratch space is the observable sign that the process has started.
    const controller = new AbortController()
    const request = new Request('http://localhost/ocr', {
      method: 'POST', headers: { 'content-type': 'image/png' }, body: new Blob([realScreenshot()]), signal: controller.signal,
    })
    // Watch from before the request is issued, so the helper's own start-up is sampled too.
    watch()
    const pending = recognizeReviewContextImage(request).catch((error: unknown) => error)
    const started = Date.now()
    let helperStarted = false
    while (Date.now() - started < 45_000 && !helperStarted) {
      helperStarted = entriesUnder(scratch).some(({ file }) => /cache/u.test(path.basename(file)))
      if (!helperStarted) await new Promise((resolve) => setTimeout(resolve, 20))
    }
    expect(helperStarted).toBe(true)
    controller.abort()
    const outcome = await pending
    unwatch()
    expect(outcome).toMatchObject({ code: 'contract-copilot/upload-aborted' })
    expect(duringRun.flat()).toEqual([])
    expect(readdirSync(scratch)).toEqual([])
    // The cancelled helper's process group is gone and its slot is free: the same screenshot is recognised afterwards.
    expect(await recognizeReviewContextImage(upload(realScreenshot()))).toContain('付款')
    expect(readdirSync(scratch)).toEqual([])
  })

  it('drains the body of a request it refuses as busy, so the bridge can still deliver 429', async () => {
    // The official HTTP bridge drops the connection when a streaming handler returns with an
    // unread body; the browser would see "fetch failed" instead of the busy explanation.
    const chunk = new Uint8Array(256 * 1024).fill(1)
    let sent = 0
    const total = 3 * chunk.length
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (sent >= total) { controller.close(); return }
        sent += chunk.length
        controller.enqueue(chunk)
      },
    })
    // Two cancellable requests hold both slots; they are released at the end so nothing leaks into later cases.
    const holders = [new AbortController(), new AbortController()]
    const held = holders.map((controller) => recognizeReviewContextImage(new Request('http://localhost/ocr', {
      method: 'POST', headers: { 'content-type': 'image/png' }, body: new ReadableStream<Uint8Array>({ pull() {} }),
      signal: controller.signal, duplex: 'half',
    } as RequestInit)).catch((error: unknown) => error))
    try {
      await expect(recognizeReviewContextImage(new Request('http://localhost/ocr', {
        method: 'POST', headers: { 'content-type': 'image/png' }, body, duplex: 'half',
      } as RequestInit))).rejects.toMatchObject({ code: 'contract-copilot/ocr-busy', status: 429 })
      expect(sent).toBe(total)
    } finally {
      for (const controller of holders) controller.abort()
      await Promise.all(held)
    }
  })

  it('holds each slot for the whole recognition, so at most two helpers run at once', { timeout: 90_000 }, async (context) => {
    needVision(context)
    const screenshot = realScreenshot()
    // Two requests whose bodies are complete: both are past the measuring read and inside the helper.
    const running = [recognizeReviewContextImage(upload(screenshot)), recognizeReviewContextImage(upload(screenshot))]
    await new Promise((resolve) => setTimeout(resolve, 1_500))
    await expect(recognizeReviewContextImage(upload(screenshot))).rejects.toMatchObject({ code: 'contract-copilot/ocr-busy', status: 429 })
    // Both finish successfully and free their slots; a following request is admitted again.
    expect(await Promise.all(running)).toEqual([expect.stringContaining('付款'), expect.stringContaining('付款')])
    await expect(recognizeReviewContextImage(upload(screenshot))).resolves.toContain('付款')
  })

  it('recognizes a real screenshot from memory and leaves no copy of it behind during or after', { timeout: 60_000 }, async (context) => {
    needVision(context)
    watch()
    const screenshot = realScreenshot()
    expect(screenshot.byteLength).toBeGreaterThan(marker.length)
    const text = await recognizeReviewContextImage(upload(screenshot))
    unwatch()
    expect(text).toContain('付款')
    expect(duringRun.length).toBeGreaterThan(0)
    expect(duringRun.flat()).toEqual([])
    expect(leaked()).toEqual([])
    expect(readdirSync(scratch)).toEqual([])
  })
})
