import { describe, expect, it } from 'vitest'
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  validEngineAssetName,
  wordEngineAssetResponse,
  wordEngineAssets,
  wordEngineRoutePath,
} from '../src/word-engine-assets.ts'

const assets = wordEngineAssets()

function asset(name: string) {
  const found = assets.find(item => item.name === name)
  if (found === undefined) throw new Error(`missing engine asset ${name}`)
  return found
}

describe('word engine exact routes', () => {
  it('keeps the module graph in one file so a retry can replace every module record', () => {
    // The package caches its WASM init promise inside the module graph; a shared
    // chunk would survive a retry and keep the rejected promise alive.
    expect(assets.some(item => item.name.startsWith('chunks/'))).toBe(false)
    const entry = readFileSync(new URL('../lib/word-engine/index.js', import.meta.url), 'utf8')
    expect(entry).not.toMatch(/\bfrom\s*["']\.\.?\/[^"']+\.js["']/u)
    expect(entry).not.toMatch(/\bimport\(\s*["']\.\.?\/[^"']+\.js["']/u)
  })

  it('publishes exactly the build manifest, with a MIME type for every file', () => {
    const manifest = JSON.parse(readFileSync(new URL('../lib/word-engine/manifest.json', import.meta.url), 'utf8')) as {
      files: Record<string, { bytes: number, sha256: string }>
    }
    expect(assets.map(item => item.name).sort()).toEqual(Object.keys(manifest.files).sort())
    expect(assets.length).toBeGreaterThan(0)
    for (const item of assets) {
      expect(existsSync(item.file), item.name).toBe(true)
      expect(item.mime, item.name).toMatch(/^(text\/javascript|application\/wasm|application\/json|text\/plain)/)
      const bytes = readFileSync(item.file)
      expect(bytes.length, item.name).toBe(manifest.files[item.name].bytes)
      expect(createHash('sha256').update(bytes).digest('hex'), item.name).toBe(manifest.files[item.name].sha256)
    }
  })

  it('serves the module with a JavaScript content type and an ETag', async () => {
    const response = await wordEngineAssetResponse(asset('index.js'), new Request('http://127.0.0.1/api/contract-copilot.engine/index.js'))
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('text/javascript; charset=utf-8')
    expect(response.headers.get('cache-control')).toBe('private, no-cache')
    expect(response.headers.get('etag')).toMatch(/^"[0-9a-f]{32}"$/)
    const text = await response.text()
    expect(text).toContain('docx')
    expect(text.length).toBeGreaterThan(1000)
  })

  it('serves the WASM binary as application/wasm', async () => {
    const response = await wordEngineAssetResponse(asset('docx_wasm_bg.wasm'), new Request('http://127.0.0.1/api/contract-copilot.engine/docx_wasm_bg.wasm'))
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('application/wasm')
    expect(response.headers.get('content-length')).toBe('15349254')
    await expect(response.arrayBuffer()).resolves.toBeInstanceOf(ArrayBuffer)
  })

  it('answers 304 when the ETag matches and leaves HEAD without a body', async () => {
    const first = await wordEngineAssetResponse(asset('index.js'), new Request('http://127.0.0.1/x'))
    const etag = first.headers.get('etag')!
    const second = await wordEngineAssetResponse(asset('index.js'), new Request('http://127.0.0.1/x', { headers: { 'if-none-match': etag } }))
    expect(second.status).toBe(304)
    expect(second.body).toBeNull()
    const head = await wordEngineAssetResponse(asset('index.js'), new Request('http://127.0.0.1/x', { method: 'HEAD' }))
    expect(head.status).toBe(200)
    expect(head.body).toBeNull()
  })

  it('rejects methods other than GET and HEAD', async () => {
    const response = await wordEngineAssetResponse(asset('index.js'), new Request('http://127.0.0.1/x', { method: 'POST' }))
    expect(response.status).toBe(405)
    expect(response.headers.get('allow')).toBe('GET, HEAD')
  })

  it('never turns a manifest name into a route that escapes the engine directory', () => {
    for (const name of ['../package.json', '/etc/passwd', 'a/../../package.json', '', 'a//b', 'a\\b', '.', 'a?b.js', 'a#b.js', 'a%20b.js', 'a b.js', 'a:b.js', '汉字.js']) {
      expect(validEngineAssetName(name), JSON.stringify(name)).toBe(false)
    }
    for (const name of ['index.js', 'chunks/chunk-ABC123.js', 'docx_wasm_bg.wasm', 'Office-Font-Licenses.txt']) {
      expect(validEngineAssetName(name), name).toBe(true)
    }
  })

  it('disables engine routes for malformed or unsafe manifests without throwing', () => {
    const root = mkdtempSync(join(tmpdir(), 'word-engine-assets-'))
    const good = { package: 'engine', version: '1', license: 'MIT', files: { 'index.js': { bytes: 1, sha256: 'a'.repeat(64) } } }
    try {
      for (const manifest of [null, [], {}, { ...good, files: null }, { ...good, files: [] },
        { ...good, files: 'index.js' }, { ...good, files: { 'bad?.js': { bytes: 1, sha256: 'a'.repeat(64) } } },
        { ...good, files: { 'index.js': null } }, { ...good, files: { 'index.js': { bytes: -1, sha256: 'a'.repeat(64) } } },
        { ...good, files: { 'index.js': { bytes: 1, sha256: 'bad' } } }]) {
        writeFileSync(join(root, 'manifest.json'), JSON.stringify(manifest))
        expect(wordEngineAssets(root)).toEqual([])
      }
      writeFileSync(join(root, 'manifest.json'), '{')
      expect(wordEngineAssets(root)).toEqual([])
      writeFileSync(join(root, 'manifest.json'), JSON.stringify(good))
      expect(wordEngineAssets(root).map(item => item.name)).toEqual(['index.js'])
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('returns an error for a missing file without throwing', async () => {
    const response = await wordEngineAssetResponse({ name: 'missing.js', file: join(tmpdir(), 'missing-word-engine-asset'), mime: 'text/javascript' }, new Request('http://127.0.0.1/x'))
    expect(response.status).toBe(500)
  })

  it('maps every asset onto one exact /api route', () => {
    for (const item of assets) {
      expect(wordEngineRoutePath(item)).toMatch(/^\/api\/contract-copilot\.engine\/[^\s]+$/)
      expect(wordEngineRoutePath(item).endsWith('/'), item.name).toBe(false)
    }
  })
})
