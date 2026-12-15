#!/usr/bin/env node
import test from 'node:test'
import assert from 'node:assert/strict'
import { evaluateEngineReceipt, ENGINE_CHECKS } from './verify-review-015-engine.mjs'

const artifact = 'a'.repeat(64)
const valid = () => ({
  checks: Object.fromEntries(ENGINE_CHECKS.map(name => [name, true])),
  pageErrors: [], failedRequests: [],
  screenshots: ['wide.png', 'focus.png'],
  expectedArtifacts: { client: artifact, engine: artifact, wasm: artifact, document: artifact },
  observedArtifacts: { client: artifact, engine: artifact, wasm: artifact, document: artifact },
})

test('all required checks and matching artifact digests pass', () => {
  const result = evaluateEngineReceipt(valid())
  assert.equal(result.status, 'PASS')
  assert.deepEqual(result.failedChecks, [])
  assert.deepEqual(result.missingEvidence, [])
})

test('a false functional check cannot pass', () => {
  const receipt = valid()
  receipt.checks.selectedFromPaperBody = false
  receipt.checks.commentsInGutter = false
  const result = evaluateEngineReceipt(receipt)
  assert.equal(result.status, 'FAIL')
  assert.equal(result.firstFailure.kind, 'FAIL')
  assert.ok(result.failedChecks.includes('selectedFromPaperBody'))
  assert.ok(result.failedChecks.includes('commentsInGutter'))
})

test('missing required evidence is NOT_VERIFIED', () => {
  const receipt = valid()
  delete receipt.checks.copiedSelection
  delete receipt.observedArtifacts.wasm
  receipt.expectedArtifacts.wasm = ''
  const result = evaluateEngineReceipt(receipt)
  assert.equal(result.status, 'NOT_VERIFIED')
  assert.equal(result.firstFailure.kind, 'NOT_VERIFIED')
  assert.ok(result.missingEvidence.includes('copiedSelection'))
  assert.ok(result.missingEvidence.includes('expectedArtifacts.wasm'))
})

test('driver failure overrides evidence and reports DRIVER_ERROR', () => {
  const receipt = valid()
  receipt.driverError = 'Desktop launcher stopped'
  const result = evaluateEngineReceipt(receipt)
  assert.equal(result.status, 'DRIVER_ERROR')
  assert.equal(result.firstFailure.kind, 'DRIVER_ERROR')
})

test('an absent or trimmed artifact set cannot pass', () => {
  const receipt = valid()
  receipt.expectedArtifacts = {}
  let result = evaluateEngineReceipt(receipt)
  assert.equal(result.status, 'NOT_VERIFIED')
  assert.ok(result.missingEvidence.includes('expectedArtifacts.client'))
  receipt.expectedArtifacts = { client: artifact }
  result = evaluateEngineReceipt(receipt)
  assert.equal(result.status, 'NOT_VERIFIED')
  assert.ok(result.missingEvidence.includes('expectedArtifacts.wasm'))
  assert.ok(result.missingEvidence.includes('expectedArtifacts.document'))
})

test('page errors and failed requests block PASS', () => {
  const receipt = valid()
  receipt.pageErrors = ['TypeError: failed to render']
  receipt.failedRequests = [{ url: 'dsh-app://app/api/contract-copilot.engine/index.js', status: 404 }]
  const result = evaluateEngineReceipt(receipt)
  assert.equal(result.status, 'FAIL')
  assert.ok(result.failedChecks.includes('pageErrors'))
  assert.ok(result.failedChecks.includes('failedRequests'))
})
