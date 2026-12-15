import { afterEach, describe, expect, it } from 'vitest'
import { loadWordEngine, resetWordEngineForTests, type WordEngineLoader } from '../src/client/word-engine.ts'

type FakeModule = { tag: string; initWasm: (module: WebAssembly.Module) => Promise<void> }

function harness(options: { importFails?: number; initFails?: number; wasmStatus?: number } = {}) {
  const imported: string[] = []
  const modules: FakeModule[] = []
  let importFailures = options.importFails ?? 0
  let initFailures = options.initFails ?? 0
  let wasmStatus = options.wasmStatus ?? 200
  const loader: WordEngineLoader = {
    entry: failures => new URL(`http://engine.test/index.js${failures ? `?attempt=${failures}` : ''}`),
    wasm: () => new URL('http://engine.test/docx_wasm_bg.wasm'),
    importModule: async url => {
      imported.push(url.href)
      if (importFailures > 0) {
        importFailures -= 1
        throw new TypeError('Failed to fetch dynamically imported module')
      }
      const module: FakeModule = {
        tag: url.href,
        initWasm: async () => {
          if (initFailures > 0) {
            initFailures -= 1
            throw new Error('CompileError: bad WASM')
          }
        },
      }
      modules.push(module)
      return module
    },
    fetchWasm: async () => ({ ok: wasmStatus < 400, status: wasmStatus } as unknown as Response),
    compile: async () => ({}) as unknown as WebAssembly.Module,
  }
  resetWordEngineForTests(loader)
  return { imported, modules, setWasmStatus: (status: number) => { wasmStatus = status } }
}

afterEach(() => resetWordEngineForTests())

describe('Word engine loader retry identity', () => {
  it('imports a fresh module record after initWasm rejects', async () => {
    const run = harness({ initFails: 1 })
    await expect(loadWordEngine()).rejects.toThrow('CompileError')
    const second = await loadWordEngine() as unknown as FakeModule
    expect(run.imported).toEqual(['http://engine.test/index.js', 'http://engine.test/index.js?attempt=1'])
    expect(second).toBe(run.modules[1])
    expect(second).not.toBe(run.modules[0])
  })

  it('imports a fresh module record after a failed dynamic import', async () => {
    const run = harness({ importFails: 1 })
    await expect(loadWordEngine()).rejects.toThrow('dynamically imported module')
    await loadWordEngine()
    expect(run.imported).toEqual(['http://engine.test/index.js', 'http://engine.test/index.js?attempt=1'])
  })

  it('keeps the module record when only the WASM fetch failed', async () => {
    const run = harness({ wasmStatus: 404 })
    await expect(loadWordEngine()).rejects.toThrow('WASM 404')
    run.setWasmStatus(200)
    await loadWordEngine()
    expect(run.imported).toEqual(['http://engine.test/index.js', 'http://engine.test/index.js'])
  })

  it('shares one successful load between callers and caches it', async () => {
    const run = harness()
    const [first, second] = await Promise.all([loadWordEngine(), loadWordEngine()])
    expect(first).toBe(second)
    await loadWordEngine()
    expect(run.imported).toEqual(['http://engine.test/index.js'])
  })
})
