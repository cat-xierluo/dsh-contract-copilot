import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, stat, writeFile, mkdir } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { PluginConfig } from '../src/config.ts'
import { MAX_CONTRACT_BYTES, readReviewSource, ReviewSourceError } from '../src/review-source.ts'
import { documentXmlFor, writeContractDocx } from './docx-fixture.ts'

let root: string
let config: PluginConfig
let validBytes: Buffer

function upload(bytes: Uint8Array, name = '合同.docx', options: RequestInit = {}): Request {
  return new Request('http://localhost/upload', {
    method: 'POST',
    headers: {
      'content-type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'x-cc-file-name': encodeURIComponent(name),
    },
    body: new Uint8Array(bytes),
    ...options,
  })
}

async function absent(target: string): Promise<void> {
  await expect(stat(target)).rejects.toMatchObject({ code: 'ENOENT' })
}

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), 'contract-source-test-'))
  const fixture = path.join(root, 'fixture.docx')
  writeContractDocx(fixture, ['甲方：合成甲公司', '乙方：合成乙公司', '第一条 服务内容'])
  validBytes = await readFile(fixture)
  config = {
    skillRoot: root,
    pythonExecutable: 'python3',
    sessionsDir: path.join(root, 'sessions'),
    injectProgress: false,
    workbench: { enabled: true, analysisContractTextMaxChars: 40_000 },
  }
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

describe('review source upload', () => {
  it('preserves the original DOCX bytes and derives bounded text and parties', async () => {
    const result = await readReviewSource(upload(validBytes), config, path.join(root, 'one'))
    expect(result.contractName).toBe('合同')
    expect(await readFile(result.contractPath)).toEqual(validBytes)
    expect(result.preflight.sourceHash).toBe(createHash('sha256').update(validBytes).digest('hex'))
    expect(result.preflight.excerpt).toContain('第一条 服务内容')
    expect(result.preflight.partyA).toBe('合成甲公司')
    expect(result.preflight.partyB).toBe('合成乙公司')
    expect((await stat(result.contractPath)).mode & 0o777).toBe(0o600)
    expect((await stat(path.dirname(result.contractPath))).mode & 0o777).toBe(0o700)
  })

  it('does not treat an unconfirmed local profile as confirmed settings', async () => {
    await mkdir(path.join(root, 'config'))
    await writeFile(path.join(root, 'config/reviewer_profile.json'), JSON.stringify({
      author: '合成审查人', organization: '合成机构', confirmed: false,
    }))
    const result = await readReviewSource(upload(validBytes), config, path.join(root, 'two'))
    expect(result.preflight.settings).toEqual({})
  })

  it('uses only a confirmed reviewer profile for suggested identity', async () => {
    await mkdir(path.join(root, 'config'))
    await writeFile(path.join(root, 'config/reviewer_profile.json'), JSON.stringify({
      author: '合成审查人', organization: '合成机构', confirmed: true,
    }))
    const result = await readReviewSource(upload(validBytes), config, path.join(root, 'three'))
    expect(result.preflight.settings).toEqual({ reviewerAuthor: '合成审查人', reviewerOrganization: '合成机构' })
  })

  it('rejects unsupported methods, MIME and encoded path traversal', async () => {
    await expect(readReviewSource(new Request('http://localhost/upload', { method: 'HEAD' }), config, path.join(root, 'head')))
      .rejects.toMatchObject({ code: 'METHOD_NOT_ALLOWED' })
    await expect(readReviewSource(upload(validBytes, '合同.docx', { headers: {
      'content-type': 'text/plain', 'x-cc-file-name': encodeURIComponent('合同.docx'),
    } }), config, path.join(root, 'mime'))).rejects.toMatchObject({ code: 'INVALID_CONTENT_TYPE' })
    await expect(readReviewSource(upload(validBytes, '../合同.docx'), config, path.join(root, 'name')))
      .rejects.toMatchObject({ code: 'INVALID_FILENAME' })
    await absent(path.join(root, 'name'))
  })

  it('rejects oversized streamed bytes and removes partial data', async () => {
    const target = path.join(root, 'large')
    await expect(readReviewSource(upload(new Uint8Array(MAX_CONTRACT_BYTES + 1)), config, target))
      .rejects.toMatchObject({ code: 'FILE_TOO_LARGE' })
    await absent(target)
  })

  it('rejects a fake DOCX and cleans its temporary directory', async () => {
    const target = path.join(root, 'invalid')
    await expect(readReviewSource(upload(Buffer.from('not a zip')), config, target))
      .rejects.toBeInstanceOf(ReviewSourceError)
    await absent(target)
  })

  it('asks for a confirmed clean copy when current and deleted wording share a source', async () => {
    const file = path.join(root, 'tracked.docx')
    const xml = documentXmlFor(['货款为一元。']).replace('</w:p>',
      '<w:del w:id="1"><w:r><w:delText>旧货款为二元。</w:delText></w:r></w:del></w:p>')
    execFileSync('python3', ['-c', 'import sys,zipfile\nwith zipfile.ZipFile(sys.argv[1],"w") as z: z.writestr("word/document.xml",sys.argv[2])', file, xml])
    const target = path.join(root, 'blocked')
    await expect(readReviewSource(upload(await readFile(file)), config, target)).rejects.toMatchObject({ code: 'SOURCE_HAS_REVISIONS' })
    await absent(target)
  })

  it('rejects an oversized compressed XML before decompression', async () => {
    const archive = path.join(root, 'oversized.docx')
    execFileSync('python3', ['-c', [
      'import sys, zipfile',
      'with zipfile.ZipFile(sys.argv[1], "w", compression=zipfile.ZIP_DEFLATED) as z:',
      ' z.writestr("word/document.xml", b"x" * (8 * 1024 * 1024 + 1))',
    ].join('\n'), archive])
    const target = path.join(root, 'bomb')
    await expect(readReviewSource(upload(await readFile(archive)), config, target))
      .rejects.toMatchObject({ code: 'INVALID_DOCUMENT' })
    await absent(target)
  })

  it('rejects entity declarations in UTF-16 XML', async () => {
    const archive = path.join(root, 'entities.docx')
    execFileSync('python3', ['-c', [
      'import sys, zipfile',
      'xml = \'<?xml version="1.0" encoding="UTF-16"?><!DOCTYPE a [<!ENTITY x "text">]><a>&x;</a>\'',
      'with zipfile.ZipFile(sys.argv[1], "w") as z:',
      ' z.writestr("word/document.xml", xml.encode("utf-16"))',
    ].join('\n'), archive])
    const target = path.join(root, 'entities')
    await expect(readReviewSource(upload(await readFile(archive)), config, target))
      .rejects.toMatchObject({ code: 'INVALID_DOCUMENT' })
    await absent(target)
  })

  it('leaves an existing target directory untouched', async () => {
    const target = path.join(root, 'existing')
    await mkdir(target)
    await writeFile(path.join(target, 'keep'), 'existing data')
    await expect(readReviewSource(upload(validBytes), config, target))
      .rejects.toMatchObject({ code: 'UPLOAD_FAILED' })
    expect(await readFile(path.join(target, 'keep'), 'utf8')).toBe('existing data')
  })

  it('aborts an unfinished stream and removes partial data', async () => {
    const controller = new AbortController()
    const stream = new ReadableStream<Uint8Array>({
      start(controller) { controller.enqueue(new Uint8Array([1, 2, 3])) },
    })
    const request = new Request('http://localhost/upload', {
      method: 'POST',
      headers: { 'content-type': 'application/octet-stream', 'x-cc-file-name': 'contract.docx' },
      body: stream,
      signal: controller.signal,
      duplex: 'half',
    } as RequestInit & { duplex: 'half' })
    const target = path.join(root, 'aborted')
    const pending = readReviewSource(request, config, target)
    setTimeout(() => controller.abort(), 50)
    await expect(pending).rejects.toMatchObject({ code: 'UPLOAD_ABORTED' })
    await absent(target)
  })
})
