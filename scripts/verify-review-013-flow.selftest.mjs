import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import { test } from 'node:test'
import {
  applyEvidenceGate, captureDownload, createSecondContract, finalizePageErrors, parseArguments, validateArtifactUrl,
} from './verify-review-013-flow.mjs'

const root = process.env.CC013_PLUGIN_ROOT ?? process.cwd()
const JSZip = createRequire(path.join(root, 'package.json'))('jszip')
const origin = 'http://127.0.0.1:12345/'
const hash = bytes => createHash('sha256').update(bytes).digest('hex')

test('arguments require a pinned candidate, isolated new output and explicit mode', () => {
  const args = ['--plugin-root', root, '--output', '/private/tmp/cc013-flow-new-output',
    '--mode', 'normal', '--client-sha256', 'a'.repeat(64), '--host-sha256', 'b'.repeat(64)]
  assert.equal(parseArguments(args)['--mode'], 'normal')
  for (const mode of ['retry', 'reconnect']) assert.equal(parseArguments(args.map(value => value === 'normal' ? mode : value))['--mode'], mode)
  assert.throws(() => parseArguments(args.filter(value => value !== '--host-sha256' && value !== 'b'.repeat(64))))
  assert.throws(() => parseArguments([...args, '--mode', 'retry']))
  assert.throws(() => parseArguments(args.map(value => value === 'normal' ? 'unsupported' : value)))
  assert.throws(() => parseArguments(args.map(value => value === '/private/tmp/cc013-flow-new-output' ? '/private/tmp/../outside' : value)))
})

test('document download must be same origin, same session, correct kind and exact draft version', () => {
  const good = '/api/contract-copilot.download?sessionId=case-1&kind=draft-reviewed&draftId=draft-1'
  assert.equal(validateArtifactUrl(good, origin, 'draft-reviewed', 'case-1').searchParams.get('draftId'), 'draft-1')
  assert.throws(() => validateArtifactUrl(good, origin, 'draft-reviewed', 'case-2'))
  assert.throws(() => validateArtifactUrl(good.replace('draft-reviewed', 'draft-report'), origin, 'draft-reviewed', 'case-1'))
  assert.throws(() => validateArtifactUrl(good.replace('&draftId=draft-1', ''), origin, 'draft-reviewed', 'case-1'))
  assert.throws(() => validateArtifactUrl(`${good}&sessionId=case-2`, origin, 'draft-reviewed', 'case-1'))
  assert.throws(() => validateArtifactUrl(`http://127.0.0.1:9999${good}`, origin, 'draft-reviewed', 'case-1'))
})

test('API downloads capture the actual URL, status, MIME, length and exact response bytes', async () => {
  const fixture = await readFile(path.join(root, 'tests/fixtures/contract-review-012/reviewed.docx'))
  const target = new URL('/api/contract-copilot.download?sessionId=case-1&kind=reviewed', origin).toString()
  const calls = []
  const context = { request: { get: async (url, options) => {
    calls.push({ url, options })
    return { url: () => url, status: () => 200, ok: () => true,
      headers: () => ({ 'content-type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }),
      body: async () => fixture }
  } } }
  const requests = []
  const entry = await captureDownload(context, target, origin, 'reviewed', 'case-1', requests)
  assert.equal(entry.sha256, hash(fixture))
  assert.equal(entry.byteLength, fixture.length)
  assert.equal(entry.url, target)
  assert.equal(requests.length, 1)
  assert.equal(calls[0].options.maxRedirects, 0)
  const redirectContext = { request: { get: async () => ({ url: () => target.replace('case-1', 'case-2') }) } }
  await assert.rejects(captureDownload(redirectContext, target, origin, 'reviewed', 'case-1', []))
  const brokenContext = { request: { get: async url => ({
    url: () => url, status: () => 200, ok: () => true,
    headers: () => ({ 'content-type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }),
    body: async () => Buffer.from('not a DOCX'),
  }) } }
  await assert.rejects(captureDownload(brokenContext, target, origin, 'reviewed', 'case-1', []))
})

test('second source is a real DOCX variant, keeping the three target clauses', async () => {
  const first = await readFile(path.join(root, 'tests/fixtures/contract-review-012/source.docx'))
  const second = await createSecondContract(JSZip, first)
  assert.notEqual(hash(first), hash(second))
  const xml = await (await JSZip.loadAsync(second)).file('word/document.xml').async('string')
  for (const text of ['第二单变体', '第 9 条 售后', '软件交付后五个工作日内', '合同签署后三十日内支付全款', '永久保密']) {
    assert.ok(xml.includes(text), text)
  }
  await assert.rejects(createSecondContract(JSZip, Buffer.from('not a DOCX')))
})

test('raw page errors are always copied, including the reconnect early-exit path', async () => {
  const checks = {}
  const errors = await finalizePageErrors({ evaluate: async () => ['promise rejection'] }, ['page exception'], checks)
  assert.deepEqual(errors, ['page exception', 'promise rejection'])
  assert.deepEqual(checks.pageErrors, errors)
  const unavailable = {}
  await finalizePageErrors({ evaluate: async () => { throw new Error('page closed') } }, [], unavailable)
  assert.match(unavailable.pageErrors[0], /monitor unavailable/)
  const noPage = {}
  await finalizePageErrors(undefined, [], noPage)
  assert.match(noPage.pageErrors[0], /monitor unavailable/)
})

test('an incomplete or failed evidence gate prevents a passed summary', () => {
  const result = status => ({ status, failedChecks: status === 'FAIL' ? ['wrong-version'] : [], notVerified: status === 'NOT_VERIFIED' ? ['missing-capture'] : [] })
  for (const status of ['PASS', 'FAIL', 'NOT_VERIFIED']) {
    const summary = { status: 'passed', failedChecks: [], pageErrors: [], notVerified: [] }
    applyEvidenceGate(summary, () => result(status), {})
    assert.equal(summary.status, status === 'PASS' ? 'passed' : status === 'FAIL' ? 'failed' : 'not_verified')
    if (status === 'FAIL') assert.deepEqual(summary.failedChecks, ['wrong-version'])
    if (status === 'NOT_VERIFIED') assert.deepEqual(summary.notVerified, ['missing-capture'])
  }
})
