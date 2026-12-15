#!/usr/bin/env node
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, realpathSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const digest = bytes => createHash('sha256').update(bytes).digest('hex')
const hashPattern = /^[a-f0-9]{64}$/
const object = value => value && typeof value === 'object' && !Array.isArray(value) ? value : {}
const equal = (actual, expected) => actual === expected

function readInside(root, value) {
  if (typeof value !== 'string' || !path.isAbsolute(value)) throw new Error('invalid artifact path')
  const base = realpathSync(root)
  const resolved = realpathSync(value)
  const relative = path.relative(base, resolved)
  if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new Error('artifact outside isolated directory')
  }
  return readFileSync(resolved)
}

export function evaluateReceipt(receipt, { mode, clientSha256, hostSha256, artifactsRoot } = {}) {
  const failures = []
  const unverified = []
  const checks = object(receipt?.checks)
  const flag = (name, valid) => { if (!valid) failures.push(name) }
  const missing = name => unverified.push(name)
  const checkHash = value => typeof value === 'string' && hashPattern.test(value)
  const checkTrue = name => flag(name, checks[name] === true)
  const checkPair = (label, value, keys) => {
    const pair = object(value)
    for (const key of keys) flag(`${label}.${key}`, checkHash(pair[key]))
  }
  if (!['normal', 'retry', 'reconnect'].includes(mode)) throw new Error('mode must be normal, retry or reconnect')
  if (!checkHash(clientSha256) || !checkHash(hostSha256)) throw new Error('expected client and host SHA-256 are required')
  flag('receipt.status', receipt?.status === 'passed')
  flag('receipt.failedChecks', Array.isArray(receipt?.failedChecks) && receipt.failedChecks.length === 0)
  flag('client.identity', receipt?.clientSha256 === clientSha256
    && checks.expectedClientSha256 === clientSha256
    && Array.isArray(checks.servedClientSha256)
    && checks.servedClientSha256.length === 1 && checks.servedClientSha256[0] === clientSha256)
  flag('host-api.identity', receipt?.hostSha256 === hostSha256)
  if (!Array.isArray(checks.pageErrors)) missing('pageErrors.raw')
  else flag('pageErrors.raw', checks.pageErrors.length === 0)
  if (!Array.isArray(receipt?.pageErrors)) missing('pageErrors.summary')
  else flag('pageErrors.summary', receipt.pageErrors.length === 0)
  if ('failure' in checks) failures.push('checks.failure')
  checkTrue('emptyState')
  const draft = object(checks.firstChainDraft)
  for (const name of ['comments', 'inserts', 'deletes']) {
    flag(`firstChainDraft.${name}`, Number.isInteger(draft[name]) && draft[name] > 0)
  }
  const omission = object(checks.omissionGate)
  flag('omissionGate', omission.disabledBefore === true && omission.enabledAfter === true)
  const first = object(checks.firstDelivery)
  checkPair('firstDelivery', first, ['reviewedHash', 'reportHash'])
  flag('firstDelivery.experienceCandidate', first.experienceCandidate === true)
  let pairs = [{ label: 'firstDelivery', reviewed: first.reviewedHash, report: first.reportHash }]
  if (mode !== 'reconnect') {
    for (const name of ['firstExperienceSaved', 'secondRuleFrozen', 'secondChainDelivered',
      'otherScopeNoRecommendation', 'sideSwitchNoRecommendation', 'otherChainDelivered',
      'followupRoundOpened', 'followupInnerOpenAfterSave', 'followupReturnOriginalFocused']) checkTrue(name)
    flag('followupDisclosureCollapsedAfterSave', checks.followupDisclosureCollapsedAfterSave === false)
    const knowledge = object(checks.knowledgeFirst)
    flag('knowledgeFirst', knowledge.visible === true && knowledge.focusRestored === true && knowledge.overflow === false)
    const recommendation = object(checks.secondRecommendation)
    flag('secondRecommendation', recommendation.visible === true && recommendation.defaultSelected === false && recommendation.sourceVisible === true)
    const clientSwitch = object(checks.clientSwitch)
    flag('clientSwitch', clientSwitch.notice === true && clientSwitch.ruleCleared === true)
    const parent = object(checks.parentPreserved)
    flag('parentPreserved', parent.reviewed === true && parent.report === true)
    const names = object(checks.sameNameRecords)
    flag('sameNameRecords', names.count === 2 && names.uniqueShortIds === true)
    const second = object(checks.secondDeliveryHashes)
    const followup = object(checks.followupRoundDelivered)
    checkPair('secondDeliveryHashes', second, ['reviewed', 'report'])
    checkPair('followupRoundDelivered', followup, ['reviewedHash', 'reportHash'])
    pairs.push({ label: 'secondDelivery', reviewed: second.reviewed, report: second.report })
    pairs.push({ label: 'followupDelivery', reviewed: followup.reviewedHash, report: followup.reportHash })
  } else {
    const reconnect = object(checks.reconnect)
    for (const name of ['offlineIndicatorVisible', 'offlineIndicatorsCleared', 'sameSession',
      'sameDocumentLabel', 'reviewedHashUnchanged', 'reportHashUnchanged']) {
      flag(`reconnect.${name}`, reconnect[name] === true)
    }
  }
  if (mode === 'retry') {
    const retry = object(checks.retryDelivery)
    flag('retry.approvedHash', checkHash(retry.approvedHashBefore) && equal(retry.approvedHashBefore, retry.approvedHashAfter))
    flag('retry.decisions', retry.decisionsUnchanged === true)
    flag('retry.analysisCount', retry.analysisCountBefore === 1 && retry.analysisCountAfter === 1)
    flag('retry.finalPair', retry.finalPairVisible === true)
  }

  const requests = checks.docxRequests
  if (!Array.isArray(requests)) missing('download.network')
  else {
    for (const pair of pairs) {
      const matching = requests.filter(entry => {
        try {
          const request = new URL(entry.url)
          return request.pathname === '/api/contract-copilot.download'
            && request.searchParams.get('kind') === 'reviewed'
            && request.searchParams.get('sessionId')
            && entry.status === 200 && entry.sha256 === pair.reviewed
            && entry.contentType?.startsWith('application/vnd.openxmlformats-officedocument.wordprocessingml.document')
        } catch { return false }
      })
      if (!matching.length) failures.push(`${pair.label}.reviewedDownload`)
    }
    for (const pair of pairs) {
      const reportRequests = requests.filter(entry => {
        try {
          const request = new URL(entry.url)
          return request.pathname === '/api/contract-copilot.download'
            && request.searchParams.get('kind') === 'report'
        } catch { return false }
      })
      if (!reportRequests.length) {
        missing(`${pair.label}.reportDownload.networkNotCaptured`)
      } else {
        flag(`${pair.label}.reportDownload`, reportRequests.some(entry => {
          const request = new URL(entry.url)
          return request.searchParams.get('sessionId') && entry.status === 200 && entry.sha256 === pair.report
            && entry.contentType?.startsWith('application/vnd.openxmlformats-officedocument.wordprocessingml.document')
        }))
      }
    }
  }
  if (!artifactsRoot) missing('artifactsRoot.notProvided')
  else {
    try {
      const base = realpathSync(artifactsRoot)
      const sessions = path.join(base, 'host-runtime', 'sessions')
      const records = readdirSync(sessions).filter(name => name.endsWith('.json'))
        .map(name => JSON.parse(readInside(base, path.join(sessions, name)).toString('utf8')))
      const ids = new Set()
      const matchedRecords = {}
      for (const pair of pairs) {
        const matches = records.filter(record => record.state === 'delivered'
          && record.outputs?.hashes?.reviewed === pair.reviewed
          && record.outputs?.hashes?.report === pair.report)
        if (matches.length !== 1) {
          failures.push(`${pair.label}.uniqueRecord`)
          continue
        }
        const record = matches[0]
        matchedRecords[pair.label] = record
        flag(`${pair.label}.recordId`, typeof record.id === 'string' && record.id.length > 0 && !ids.has(record.id))
        ids.add(record.id)
        const expectedSource = pair.label === 'secondDelivery' ? checks.sources?.secondSha256 : checks.sources?.firstSha256
        flag(`${pair.label}.sourceIdentity`, checkHash(expectedSource) && record.preflight?.sourceHash === expectedSource)
        try {
          flag(`${pair.label}.sourceBytes`, digest(readInside(base, record.contractPath)) === expectedSource)
        } catch { failures.push(`${pair.label}.sourceUnreadable`) }
        try {
          flag(`${pair.label}.approvedPlan`, record.planReview?.status === 'approved'
            && checkHash(record.planReview?.approvedPlanHash)
            && digest(readInside(base, record.planPath)) === record.planReview.approvedPlanHash)
        } catch { failures.push(`${pair.label}.planUnreadable`) }
        flag(`${pair.label}.sourceDownload`, Array.isArray(requests) && requests.some(entry => {
          try {
            const request = new URL(entry.url)
            return request.pathname === '/api/contract-copilot.download'
              && request.searchParams.get('kind') === 'source'
              && request.searchParams.get('sessionId') === record.id
              && entry.status === 200 && entry.sha256 === expectedSource
          } catch { return false }
        }))
        const matchedDownload = Array.isArray(requests) && requests.some(entry => {
          try {
            const request = new URL(entry.url)
            return request.searchParams.get('kind') === 'reviewed'
              && request.searchParams.get('sessionId') === record.id && entry.status === 200 && entry.sha256 === pair.reviewed
          } catch { return false }
        })
        flag(`${pair.label}.sameSessionDownload`, matchedDownload)
        const reportRequests = Array.isArray(requests) ? requests.filter(entry => {
          try { return new URL(entry.url).searchParams.get('kind') === 'report' } catch { return false }
        }) : []
        if (reportRequests.length) {
          flag(`${pair.label}.sameSessionReport`, reportRequests.some(entry => {
            try {
              const request = new URL(entry.url)
              return request.searchParams.get('sessionId') === record.id && entry.status === 200 && entry.sha256 === pair.report
            } catch { return false }
          }))
        }
        for (const [kind, expected] of [['reviewed', pair.reviewed], ['report', pair.report]]) {
          try {
            const bytes = readInside(base, record.outputs?.[`${kind}Docx`])
            flag(`${pair.label}.${kind}.bytes`, bytes.length > 4 && bytes.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04])) && digest(bytes) === expected)
          } catch { failures.push(`${pair.label}.${kind}.unreadable`) }
        }
      }
      if (mode !== 'reconnect' && matchedRecords.firstDelivery && matchedRecords.followupDelivery) {
        flag('followup.parentIdentity', matchedRecords.followupDelivery.roundSource?.sessionId === matchedRecords.firstDelivery.id)
      }
      if (mode !== 'reconnect' && matchedRecords.firstDelivery && matchedRecords.secondDelivery) {
        const firstRecord = matchedRecords.firstDelivery
        const secondRecord = matchedRecords.secondDelivery
        const firstClient = firstRecord.reviewContext?.client?.id
        const secondContext = secondRecord.reviewContext
        const role = secondRecord.intake?.partyRole
        const rules = Array.isArray(secondContext?.rules) ? secondContext.rules : []
        flag('secondDelivery.frozenScope', typeof firstClient === 'string' && firstClient.length > 0
          && secondContext?.client?.id === firstClient && role === firstRecord.intake?.partyRole
          && rules.some(rule => rule.scope === 'client' && rule.binding?.clientId === firstClient
            && rule.binding?.partyRole === role && rule.contractType === secondContext.contractType
            && Number.isInteger(rule.revision) && rule.revision > 0))
        const findingEvidence = object(checks.secondFindingEvidence)
        const frozenRule = secondContext.rules?.find(rule => typeof rule.id === 'string' && rule.id.length > 0)
        if (findingEvidence.opened !== undefined) {
          const materialSetup = object(checks.materialSetup)
          flag('second.materialSetup', materialSetup.disabledBeforeTranscriptionCheck === true && materialSetup.screenshotStatus === 'unverified')
          flag('second.findingEvidence', findingEvidence.opened === true && findingEvidence.ruleVisible === true
            && findingEvidence.materialsVisible === true && findingEvidence.statusesVisible === true
            && findingEvidence.ruleId === findingEvidence.citedRuleId && findingEvidence.ruleRevision === findingEvidence.citedRuleRevision
            && findingEvidence.ruleRevision === 1 && Array.isArray(findingEvidence.materialIds)
            && findingEvidence.materialIds.length === 3)
          flag('secondDelivery.findingEvidenceIdentity', typeof findingEvidence.ruleId === 'string'
            && findingEvidence.ruleId.length > 0 && frozenRule?.id === findingEvidence.ruleId
            && frozenRule?.revision === findingEvidence.ruleRevision)
        } else missing('secondFindingEvidence.legacyReceipt')
      }
    } catch { missing('artifactsRoot.unreadable') }
  }
  return {
    status: failures.length ? 'FAIL' : unverified.length ? 'NOT_VERIFIED' : 'PASS',
    failedChecks: failures,
    notVerified: unverified,
    scope: 'Synthetic review workflow and artifact identity',
  }
}

function parseArgs(args) {
  const parsed = {}
  for (let index = 0; index < args.length; index++) {
    const key = args[index]
    if (!key.startsWith('--') || index + 1 >= args.length || args[index + 1].startsWith('--')) throw new Error(`missing value for ${key}`)
    if (key in parsed) throw new Error(`duplicate argument ${key}`)
    parsed[key] = args[++index]
  }
  return parsed
}

export function main(args) {
  try {
    const options = parseArgs(args)
    const allowed = ['--receipt', '--run', '--output', '--mode', '--client-sha256', '--host-sha256', '--artifacts']
    for (const key of Object.keys(options)) if (!allowed.includes(key)) throw new Error(`unknown argument ${key}`)
    if (Boolean(options['--receipt']) === Boolean(options['--run'])) throw new Error('provide exactly one of --receipt and --run')
    const mode = options['--mode']
    const clientSha256 = options['--client-sha256']
    const hostSha256 = options['--host-sha256']
    if (!['normal', 'retry', 'reconnect'].includes(mode) || !hashPattern.test(clientSha256 ?? '') || !hashPattern.test(hostSha256 ?? '')) {
      throw new Error('explicit --mode, --client-sha256 and --host-sha256 are required')
    }
    let receiptPath = options['--receipt']
    let artifactsRoot = options['--artifacts']
    if (options['--run']) {
      const root = path.resolve(options['--run'])
      const output = options['--output']
      if (!output || !path.isAbsolute(output) || existsSync(output) || !output.startsWith('/private/tmp/')) throw new Error('--output must be a new absolute directory under /private/tmp')
      for (const [file, expected] of [['lib/client.js', clientSha256], ['lib/host-api.js', hostSha256]]) {
        if (digest(readFileSync(path.join(root, file))) !== expected) throw new Error(`candidate hash mismatch: ${file}`)
      }
      const driver = path.join(root, 'scripts/verify-review-013-flow.mjs')
      const driverArgs = [driver, '--plugin-root', root, '--output', output, '--mode', mode,
        '--client-sha256', clientSha256, '--host-sha256', hostSha256]
      const result = spawnSync(process.execPath, driverArgs, { cwd: root, env: { ...process.env }, encoding: 'utf8', timeout: 600_000, maxBuffer: 4 * 1024 * 1024 })
      if (result.error || ![0, 2].includes(result.status)) throw new Error(`013-F Node driver failed: ${result.error?.message ?? result.status}`)
      for (const [file, expected] of [['lib/client.js', clientSha256], ['lib/host-api.js', hostSha256]]) {
        if (digest(readFileSync(path.join(root, file))) !== expected) throw new Error(`candidate changed during run: ${file}`)
      }
      receiptPath = path.join(output, 'summary.json')
      artifactsRoot = output
      if (result.status === 2) {
        const summary = JSON.parse(readFileSync(receiptPath, 'utf8'))
        const gate = summary.evidenceGate
        if (summary.status !== 'not_verified' || summary.clientSha256 !== clientSha256 || summary.hostSha256 !== hostSha256
          || gate?.status !== 'NOT_VERIFIED' || !Array.isArray(gate.failedChecks) || gate.failedChecks.length !== 0
          || !Array.isArray(gate.notVerified) || gate.notVerified.length === 0) throw new Error('Invalid incomplete-evidence receipt')
        console.log(JSON.stringify(gate, null, 2))
        return 2
      }
    }
    const receipt = JSON.parse(readFileSync(receiptPath, 'utf8'))
    const result = evaluateReceipt(receipt, { mode, clientSha256, hostSha256, artifactsRoot })
    console.log(JSON.stringify(result, null, 2))
    return result.status === 'PASS' ? 0 : result.status === 'FAIL' ? 1 : 2
  } catch (error) {
    console.error(JSON.stringify({ status: 'FAIL', error: error.message }))
    return 1
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exit(main(process.argv.slice(2)))
