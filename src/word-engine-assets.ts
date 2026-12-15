/** Same-origin static assets for the lazily loaded Word engine.
 *
 * The official connection carrier only accepts exact Fetch routes, so every
 * published engine file is registered as its own route. The build manifest is
 * the single source of truth: a request never carries a filesystem path, and a
 * file that is not in the manifest has no route at all.
 */
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { WORKBENCH_ENGINE_PATH } from './workbench-protocol.ts'

const ROOT_CANDIDATES = [
  fileURLToPath(new URL('./word-engine/', import.meta.url)),
  fileURLToPath(new URL('../lib/word-engine/', import.meta.url)),
]

const MIME: Record<string, string> = {
  '.js': 'text/javascript; charset=utf-8',
  '.wasm': 'application/wasm',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
}

export interface WordEngineAsset {
  readonly name: string
  readonly file: string
  readonly mime: string
}

export class WordEngineAssetError extends Error {
  constructor(message: string, readonly status = 404) {
    super(message)
  }
}

function engineRoot(): string | undefined {
  for (const candidate of ROOT_CANDIDATES) {
    try {
      readFileSync(path.join(candidate, 'manifest.json'))
      return candidate
    } catch {}
  }
  return undefined
}

/** Validate one manifest entry name before it becomes a route segment. */
export function validEngineAssetName(name: string): boolean {
  return name.split('/').every(part => part !== '.' && part !== '..' && /^[A-Za-z0-9_$.-]+$/.test(part))
}

/** Read the build manifest and resolve every published file. */
export function wordEngineAssets(root = engineRoot()): WordEngineAsset[] {
  if (root === undefined) return []
  try {
    const manifest: unknown = JSON.parse(readFileSync(path.join(root, 'manifest.json'), 'utf8'))
    if (!isRecord(manifest) || typeof manifest.package !== 'string' || !manifest.package
      || typeof manifest.version !== 'string' || !manifest.version
      || typeof manifest.license !== 'string' || !manifest.license || !isRecord(manifest.files)) return []
    const assets: WordEngineAsset[] = []
    for (const [name, entry] of Object.entries(manifest.files)) {
      const mime = MIME[path.extname(name)]
      if (!validEngineAssetName(name) || mime === undefined || !isRecord(entry)
        || !Number.isSafeInteger(entry.bytes) || (entry.bytes as number) < 0
        || typeof entry.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(entry.sha256)) return []
      assets.push({ name, file: path.join(root, name), mime })
    }
    return assets.sort((a, b) => a.name.localeCompare(b.name))
  } catch {
    return []
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Serve one fixed, manifest-listed engine file. */
export async function wordEngineAssetResponse(asset: WordEngineAsset, request: Request): Promise<Response> {
  const headers = { 'cache-control': 'private, no-cache' }
  try {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return new Response(null, { status: 405, headers: { ...headers, allow: 'GET, HEAD' } })
    }
    const bytes = readFileSync(asset.file)
    const etag = `"${createHash('sha256').update(bytes).digest('hex').slice(0, 32)}"`
    if (request.headers.get('if-none-match') === etag) {
      return new Response(null, { status: 304, headers: { ...headers, etag } })
    }
    return new Response(request.method === 'HEAD' ? null : new Uint8Array(bytes), {
      headers: { ...headers, 'content-type': asset.mime, 'content-length': String(bytes.byteLength), etag },
    })
  } catch {
    return new Response('engine asset is unavailable', { status: 500, headers })
  }
}

/** Exact route path for one published engine file. */
export function wordEngineRoutePath(asset: WordEngineAsset): string {
  return `${WORKBENCH_ENGINE_PATH}${asset.name}`
}
