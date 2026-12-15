import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { spawnSync } from 'node:child_process'
import { evaluateReceipt } from './verify-review-013-gate.mjs'

const pluginRoot = process.env.CC013_PLUGIN_ROOT ?? process.cwd()
const receiptFile = path.join(pluginRoot, 'docs/acceptance/2026-12-12-review-queue/012-f-final-421b38f9.json')
const reconnectFile = path.join(pluginRoot, 'docs/acceptance/2026-12-12-review-queue/012-f-reconnect-421b38f9.json')
const original = JSON.parse(readFileSync(receiptFile, 'utf8'))
const expected = { mode: 'normal', clientSha256: original.clientSha256, hostSha256: original.hostSha256 }

function makeFixture() {
  const root = mkdtempSync(path.join(os.tmpdir(), 'cc013-gate-'))
  const sessions = path.join(root, 'host-runtime', 'sessions')
  mkdirSync(sessions, { recursive: true })
  const artifacts = path.join(root, 'artifacts')
  mkdirSync(artifacts)
  const receipt = structuredClone(original)
  receipt.checks.docxRequests = []
  for (const [index, label] of ['first', 'second', 'followup'].entries()) {
    const sourceBytes = Buffer.from(label === 'second' ? 'second-source' : 'first-source')
    const sourceHash = createHash('sha256').update(sourceBytes).digest('hex')
    const contractPath = path.join(artifacts, `${label}-source.docx`)
    writeFileSync(contractPath, sourceBytes)
    const plan = Buffer.from(`approved-${label}`)
    const planPath = path.join(artifacts, `${label}-plan.json`)
    writeFileSync(planPath, plan)
    const record = { id: `synthetic-${index}`, state: 'delivered', contractPath, planPath,
      preflight: { sourceHash }, planReview: { status: 'approved', approvedPlanHash: createHash('sha256').update(plan).digest('hex') },
      intake: { partyRole: '甲方' }, reviewContext: {
        client: { id: 'client-1' }, contractType: 'sale',
        rules: label === 'second' ? [{ scope: 'client', contractType: 'sale', binding: { clientId: 'client-1', partyRole: '甲方' }, revision: 1, id: 'synthetic-rule' }] : [],
      },
      ...(label === 'followup' ? { roundSource: { sessionId: 'synthetic-0' } } : {}), outputs: { hashes: {} } }
    if (label === 'first') receipt.checks.sources.firstSha256 = sourceHash
    if (label === 'second') receipt.checks.sources.secondSha256 = sourceHash
    for (const kind of ['reviewed', 'report']) {
      const bytes = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from(`${label}-${kind}`)])
      const file = path.join(sessions, `${label}-${kind}.docx`)
      writeFileSync(file, bytes)
      record.outputs[`${kind}Docx`] = file
      record.outputs.hashes[kind] = createHash('sha256').update(bytes).digest('hex')
    }
    receipt.checks.docxRequests.push({
      url: `http://127.0.0.1:1234/api/contract-copilot.download?sessionId=${record.id}&kind=source`,
      status: 200,
      sha256: sourceHash,
      contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    })
    if (label === 'first') {
      receipt.checks.firstDelivery.reviewedHash = record.outputs.hashes.reviewed
      receipt.checks.firstDelivery.reportHash = record.outputs.hashes.report
    } else if (label === 'second') {
      receipt.checks.secondDeliveryHashes = { ...record.outputs.hashes }
    } else {
      receipt.checks.followupRoundDelivered = {
        reviewedHash: record.outputs.hashes.reviewed,
        reportHash: record.outputs.hashes.report,
      }
    }
    for (const kind of ['reviewed', 'report']) {
      receipt.checks.docxRequests.push({
        url: `http://127.0.0.1:1234/api/contract-copilot.download?sessionId=${record.id}&kind=${kind}`,
        status: 200,
        sha256: record.outputs.hashes[kind],
        contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      })
    }
    writeFileSync(path.join(sessions, `${record.id}.json`), JSON.stringify(record))
    if (label === 'second') {
      receipt.checks.materialSetup = { disabledBeforeTranscriptionCheck: true, screenshotStatus: 'unverified' }
      const findingEvidence = {
        sessionId: record.id, opened: true, ruleVisible: true, materialsVisible: true, statusesVisible: true,
        materialIds: ['M1', 'M2', 'M3'],
      }
      findingEvidence.ruleId = record.reviewContext?.rules?.[0]?.id ?? 'synthetic-rule'
      findingEvidence.citedRuleId = findingEvidence.ruleId
      findingEvidence.ruleRevision = record.reviewContext?.rules?.[0]?.revision ?? 1
      findingEvidence.citedRuleRevision = findingEvidence.ruleRevision
      receipt.checks.secondFindingEvidence = findingEvidence
    }
  }
  return { root, receipt }
}

test('original flow exposes existing evidence gaps instead of upgrading them to PASS', () => {
  const result = evaluateReceipt(original, expected)
  assert.equal(result.status, 'NOT_VERIFIED')
  assert.equal(result.failedChecks.length, 0)
  assert.ok(result.notVerified.includes('firstDelivery.reportDownload.networkNotCaptured'))
  assert.ok(result.notVerified.includes('artifactsRoot.notProvided'))
})

test('each required business fact independently fails closed', () => {
  const { root, receipt } = makeFixture()
  try {
    const result = evaluateReceipt(receipt, { ...expected, artifactsRoot: root })
    assert.deepEqual(result.failedChecks, [])
    assert.equal(result.status, 'PASS')
    const mutations = [
      ['secondChainDelivered', checks => { checks.secondChainDelivered = false }],
      ['secondDeliveryHashes', checks => { delete checks.secondDeliveryHashes }],
      ['followupRoundDelivered', checks => { checks.followupRoundDelivered = {} }],
      ['firstExperienceSaved', checks => { checks.firstExperienceSaved = false }],
      ['otherChainDelivered', checks => { checks.otherChainDelivered = false }],
      ['followupInnerOpenAfterSave', checks => { checks.followupInnerOpenAfterSave = false }],
      ['pageErrors', checks => { checks.pageErrors = ['synthetic page error'] }],
      ['wrong reviewed response', checks => { checks.docxRequests[3].sha256 = checks.firstDelivery.reviewedHash }],
      ['wrong record identity', checks => { checks.docxRequests[3].url = checks.docxRequests[3].url.replace('synthetic-1', 'synthetic-0') }],
      ['wrong report identity', checks => { checks.docxRequests[4].url = checks.docxRequests[4].url.replace('synthetic-1', 'synthetic-0') }],
      ['wrong report response', checks => { checks.docxRequests[4].sha256 = checks.firstDelivery.reportHash }],
      ['client identity', checks => { checks.servedClientSha256 = ['wrong'] }],
    ]
    for (const [label, mutate] of mutations) {
      const changed = structuredClone(receipt)
      mutate(changed.checks)
      assert.equal(evaluateReceipt(changed, { ...expected, artifactsRoot: root }).status, 'FAIL', label)
    }
    const changedHost = structuredClone(receipt)
    changedHost.hostSha256 = '0'.repeat(64)
    assert.equal(evaluateReceipt(changedHost, { ...expected, artifactsRoot: root }).status, 'FAIL')
    writeFileSync(path.join(root, 'host-runtime', 'sessions', 'first-report.docx'), 'tampered')
    assert.ok(evaluateReceipt(receipt, { ...expected, artifactsRoot: root }).failedChecks.includes('firstDelivery.report.bytes'))
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('missing page error observations are not silent success', () => {
  const receipt = JSON.parse(readFileSync(reconnectFile, 'utf8'))
  const result = evaluateReceipt(receipt, { ...expected, mode: 'reconnect' })
  assert.equal(result.status, 'NOT_VERIFIED')
  assert.ok(result.notVerified.includes('pageErrors.raw'))
  receipt.checks.pageErrors = ['error during reconnect']
  assert.equal(evaluateReceipt(receipt, { ...expected, mode: 'reconnect' }).status, 'FAIL')
})

test('CLI returns nonzero and machine-readable status on incomplete evidence and mismatches', () => {
  const script = path.join(import.meta.dirname, 'verify-review-013-gate.mjs')
  const args = ['--receipt', receiptFile, '--mode', 'normal', '--client-sha256', expected.clientSha256, '--host-sha256', expected.hostSha256]
  const missingArtifacts = spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' })
  assert.equal(missingArtifacts.status, 2)
  assert.equal(JSON.parse(missingArtifacts.stdout).status, 'NOT_VERIFIED')
  const mismatchArgs = [...args]
  mismatchArgs[mismatchArgs.indexOf('--client-sha256') + 1] = '0'.repeat(64)
  const mismatch = spawnSync(process.execPath, [script, ...mismatchArgs], { encoding: 'utf8' })
  assert.equal(mismatch.status, 1)
  assert.ok(JSON.parse(mismatch.stdout).failedChecks.includes('client.identity'))
})

test('run mode invokes the selected driver with the pinned root and checks its resulting summary', () => {
  const sandbox = mkdtempSync('/private/tmp/cc013-gate-run-')
  try {
    const candidate = path.join(sandbox, 'candidate')
    mkdirSync(path.join(candidate, 'lib'), { recursive: true })
    mkdirSync(path.join(candidate, 'scripts'), { recursive: true })
    const clientBytes = Buffer.from('client bytes')
    const hostBytes = Buffer.from('host bytes')
    writeFileSync(path.join(candidate, 'lib', 'client.js'), clientBytes)
    writeFileSync(path.join(candidate, 'lib', 'host-api.js'), hostBytes)
    const clientHash = createHash('sha256').update(clientBytes).digest('hex')
    const hostHash = createHash('sha256').update(hostBytes).digest('hex')
    const input = structuredClone(original)
    input.clientSha256 = input.checks.expectedClientSha256 = clientHash
    input.checks.servedClientSha256 = [clientHash]
    input.hostSha256 = hostHash
    const inputFile = path.join(sandbox, 'input.json')
    writeFileSync(inputFile, JSON.stringify(input))
    const driver = `import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
const args = process.argv.slice(2)
const output = args[args.indexOf('--output') + 1]
mkdirSync(output)
const receipt = JSON.parse(readFileSync(process.env.CC013_TEST_RECEIPT, 'utf8'))
if (process.env.CC013_TEST_INCOMPLETE === '1') {
  receipt.status = 'not_verified'
  receipt.evidenceGate = { status: 'NOT_VERIFIED', failedChecks: [], notVerified: ['missing-download'] }
  process.exitCode = 2
}
writeFileSync(path.join(output, 'summary.json'), JSON.stringify(receipt))
writeFileSync(path.join(output, 'invocation.json'), JSON.stringify({
  arguments: args, root: args[args.indexOf('--plugin-root') + 1],
}))
`
    writeFileSync(path.join(candidate, 'scripts', 'verify-review-013-flow.mjs'), driver)
    const output = path.join(sandbox, 'run')
    const result = spawnSync(process.execPath, [
      path.join(import.meta.dirname, 'verify-review-013-gate.mjs'),
      '--run', candidate, '--output', output, '--mode', 'normal',
      '--client-sha256', clientHash, '--host-sha256', hostHash,
    ], { encoding: 'utf8', env: { ...process.env, CC013_TEST_RECEIPT: inputFile, CC_F_PLUGIN_ROOT: '/wrong-root' } })
    assert.equal(result.status, 2)
    assert.equal(JSON.parse(result.stdout).status, 'NOT_VERIFIED')
    const invocation = JSON.parse(readFileSync(path.join(output, 'invocation.json')))
    assert.equal(invocation.root, candidate)
    assert.ok(invocation.arguments.includes('--mode'))
    assert.equal(invocation.arguments[invocation.arguments.indexOf('--mode') + 1], 'normal')
    assert.ok(invocation.arguments.includes('--client-sha256'))
    assert.ok(invocation.arguments.includes('--host-sha256'))
    const incomplete = spawnSync(process.execPath, [
      path.join(import.meta.dirname, 'verify-review-013-gate.mjs'),
      '--run', candidate, '--output', path.join(sandbox, 'incomplete'), '--mode', 'normal',
      '--client-sha256', clientHash, '--host-sha256', hostHash,
    ], { encoding: 'utf8', env: { ...process.env, CC013_TEST_RECEIPT: inputFile, CC013_TEST_INCOMPLETE: '1' } })
    assert.equal(incomplete.status, 2)
    assert.deepEqual(JSON.parse(incomplete.stdout).notVerified, ['missing-download'])
  } finally { rmSync(sandbox, { recursive: true, force: true }) }
})
