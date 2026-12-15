import type { DocxVanillaViewerOptions, DocxViewer } from '@extend-ai/react-docx/vanilla'
import { WORKBENCH_ENGINE_PATH } from '../workbench-protocol.ts'

type EngineModule = typeof import('@extend-ai/react-docx/vanilla')
export type WordEngine = Pick<EngineModule, 'createDocxViewer' | 'resolveDocxCommentLinks'>
export type WordEngineController = NonNullable<ReturnType<DocxViewer['getController']>>
export type WordEngineViewer = DocxViewer
export type WordEngineOptions = DocxVanillaViewerOptions & { revisionDisplay?: 'inline' | 'balloons' }

/** The three effects a load performs, injectable so retry identity can be tested without a browser. */
export type WordEngineLoader = {
  entry: (failures: number) => URL
  wasm: () => URL
  importModule: (url: URL) => Promise<unknown>
  fetchWasm: (url: URL, signal: AbortSignal) => Promise<Response>
  compile: (response: Response) => Promise<WebAssembly.Module>
}

const browserLoader: WordEngineLoader = {
  entry: failures => {
    const entry = new URL('index.js', new URL(WORKBENCH_ENGINE_PATH, window.location.href))
    if (failures) entry.searchParams.set('attempt', String(failures))
    return entry
  },
  wasm: () => new URL('docx_wasm_bg.wasm', new URL(WORKBENCH_ENGINE_PATH, window.location.href)),
  importModule: url => import(url.href),
  fetchWasm: (url, signal) => fetch(url, { signal }),
  compile: response => WebAssembly.compileStreaming(response),
}

let pending: Promise<WordEngine> | undefined
let failedImports = 0
let loader: WordEngineLoader = browserLoader

/** Test seam: fresh state plus a fake loader so module identity can be observed. */
export function resetWordEngineForTests(next?: WordEngineLoader): void {
  pending = undefined
  failedImports = 0
  loader = next ?? browserLoader
}

export function loadWordEngine(): Promise<WordEngine> {
  pending ??= (async () => {
    // Every failed attempt must import a fresh module record: the package keeps one
    // initPromise per module instance, and a rejected one is cached forever.
    let engine: EngineModule
    try {
      engine = await loader.importModule(loader.entry(failedImports)) as EngineModule
    } catch (error) {
      failedImports += 1
      throw error
    }
    const wasm = await loader.fetchWasm(loader.wasm(), AbortSignal.timeout(30000))
    if (!wasm.ok) throw new Error(`WASM ${wasm.status}`)
    const module = await loader.compile(wasm)
    try {
      await engine.initWasm(module)
    } catch (error) {
      failedImports += 1
      throw error
    }
    return engine
  })().catch((error: unknown) => {
    pending = undefined
    throw error
  })
  return pending
}
