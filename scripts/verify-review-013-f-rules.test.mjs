#!/usr/bin/env node
import test from 'node:test'
import assert from 'node:assert/strict'
import { evaluateRuleEvidence } from './verify-review-013-f-rules.mjs'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { createHash } from 'node:crypto'

const artifactRoot = mkdtempSync(path.join(tmpdir(), 'cc013-f-gate-'))
const reviewedBytes = 'c'.repeat(64)
writeFileSync(path.join(artifactRoot, 'approved-review-before.docx'), reviewedBytes)

const ruleId = 'c7d75703-8ed7-49c0-976d-b8a078454892'
const valid = {
  status: 'failed', failedChecks: [], pageErrors: [],
  clientSha256: 'a'.repeat(64), hostSha256: 'b'.repeat(64),
  checks: {
    expectedClientSha256: 'a'.repeat(64), servedClientSha256: ['a'.repeat(64)],
    prompt: { dataOpen: 1, dataClose: 1, contractOpen: 1, contractClose: 1,
      email: true, chat: true, screenshot: true, theirProposal: true, unverified: true, ocrConfirmation: true,
      ruleId: true, ruleRevision: true, rulePreferred: true, internalMarker: false },
    submission: { id: ruleId, revision: 1, materialIds: ['M1', 'M2', 'M3'] },
    references: { rules: [`${ruleId}:1`], materialIds: ['M1', 'M2', 'M3'] },
    pageEvidence: { summary: '查看审查依据 · 1', ruleTitle: true, rulePreferred: true,
      materialText: true, internalMarker: false, privateMarker: false },
    rejected: { stale: true, wrongClient: true, noPlan: true, noDispatch: true },
    artifacts: {
      beforeApproval: { reviewed: createHash('sha256').update(reviewedBytes).digest('hex'), report: 'd'.repeat(64), reviewedContainsInternal: false, reportContainsInternal: false },
      afterApproval: { reviewed: 'c'.repeat(64), report: 'd'.repeat(64), reviewedContainsInternal: false, reportContainsInternal: false },
    },
  },
}

test('rule evidence gate accepts the structured receipt with one honest NOT_VERIFIED', () => {
  const result = evaluateRuleEvidence(valid, { clientSha256: 'a'.repeat(64), hostSha256: 'b'.repeat(64), artifactsRoot: artifactRoot })
  assert.equal(result.status, 'NOT_VERIFIED')
  assert.deepEqual(result.failedChecks, [])
  assert.deepEqual(result.notVerified, ['page.clickedEvidence'])
})

test('each material fact independently fails the gate', () => {
  const mutations = [
    ['rule reference', receipt => { receipt.checks.references.rules = [`${ruleId}:2`] }],
    ['material reference', receipt => { receipt.checks.references.materialIds = [] }],
    ['stale rejection', receipt => { receipt.checks.rejected.stale = false }],
    ['wrong client rejection', receipt => { receipt.checks.rejected.wrongClient = false }],
    ['no plan', receipt => { receipt.checks.rejected.noPlan = false }],
    ['unconfirmed screenshot', receipt => { receipt.checks.prompt.ocrConfirmation = false }],
    ['rule identity', receipt => { receipt.checks.prompt.ruleId = false }],
    ['internal marker', receipt => { receipt.checks.pageEvidence.internalMarker = true }],
    ['client identity', receipt => { receipt.clientSha256 = '0'.repeat(64) }],
  ]
  for (const [name, mutate] of mutations) {
    const receipt = structuredClone(valid)
    mutate(receipt)
    const result = evaluateRuleEvidence(receipt, { clientSha256: 'a'.repeat(64), hostSha256: 'b'.repeat(64), artifactsRoot: artifactRoot })
    assert.equal(result.status, 'FAIL', name)
    assert.ok(result.failedChecks.length > 0, name)
  }
})
