import test from 'node:test'
import assert from 'node:assert/strict'
import { checkSelection, checkLocation, checkSearch, checkPageJump, checkDisabledChoices, checkRecovery, checkModules, evaluateE1, requiredChecks } from './verify-review-015-e1.mjs'

const selection = { text: '乙方负责软件交付', anchorInBody: true, focusInBody: true,
  anchorInComment: false, focusInComment: false }
const risk = { id: 'R002', text: '尾款在书面验收通过、收到合规发票后' }
const location = { selected: 'R002', decisionFinding: 'R002', documentVariant: 'draft',
  hits: [{ text: '尾款在书面验收通过、收到合规发票后支付', paper: true, visible: true, hit: true, inComment: false }] }

test('exact paper selection rejects comment and partial text', () => {
  assert.equal(checkSelection(selection), true)
  assert.equal(checkSelection({ ...selection, anchorInComment: true }), false)
  assert.equal(checkSelection({ ...selection, text: '乙方负责软件' }), false)
  assert.equal(checkSelection({ ...selection, focusInBody: false }), false)
  assert.equal(checkSelection({ text: selection.text }), null)
})

test('location rejects old offscreen and mismatched flash evidence', () => {
  assert.equal(checkLocation(location, risk), true)
  assert.equal(checkLocation({ ...location, hits: [] }, risk), false)
  assert.equal(checkLocation({ ...location, hits: [{ ...location.hits[0], visible: false }] }, risk), false)
  assert.equal(checkLocation({ ...location, hits: [{ ...location.hits[0], hit: false }] }, risk), false)
  assert.equal(checkLocation({ ...location, hits: [{ ...location.hits[0], inComment: true }] }, risk), false)
  assert.equal(checkLocation({ ...location, decisionFinding: 'R003' }, risk), false)
  assert.equal(checkLocation({ ...location, documentVariant: 'source' }, risk), false)
  assert.equal(checkLocation({ ...location, hits: [...location.hits, location.hits[0]] }, risk), false)
  assert.equal(checkLocation({ ...location, mode: 'flow',
    hits: [{ ...location.hits[0], clauseId: 'R002', highlighted: true }] }, risk), true)
  assert.equal(checkLocation({ ...location, mode: 'flow',
    hits: [{ ...location.hits[0], clauseId: 'R001', highlighted: true }] }, risk), false)
  assert.equal(checkLocation({ ...location, mode: 'flow',
    hits: [{ ...location.hits[0], clauseId: 'R002', highlighted: false }] }, risk), false)
})

test('search requires plugin interaction and two distinct pages', () => {
  const sample = { query: '附件记录', usedPluginSearch: true, results: ['附件记录 1', '附件记录 2'], pagesVisited: [0, 1] }
  assert.equal(checkSearch(sample), true)
  assert.equal(checkSearch({ ...sample, usedPluginSearch: false }), false)
  assert.equal(checkSearch({ ...sample, pagesVisited: [0, 0] }), false)
  assert.equal(checkSearch({ ...sample, results: ['无关', '附件记录'] }), false)
})

test('unrelated comments require all four choices disabled and the draft untouched', () => {
  const sample = { before: 'R003', after: 'R003', buttons: Array.from({ length: 4 }, () => ({ disabled: true })), draftKept: true }
  assert.equal(checkDisabledChoices(sample), true)
  assert.equal(checkDisabledChoices({ ...sample, after: 'R001' }), false)
  assert.equal(checkDisabledChoices({ ...sample, buttons: sample.buttons.slice(0, 3) }), false)
  assert.equal(checkDisabledChoices({ ...sample, buttons: [...sample.buttons.slice(0, 3), { disabled: false }] }), false)
  assert.equal(checkDisabledChoices({ ...sample, draftKept: false }), false)
  assert.equal(checkDisabledChoices({ ...sample, draftKept: undefined }), null)
})

test('a page jump must land the requested page at the top of the viewport', () => {
  assert.equal(checkPageJump({ requested: 2, topPage: '1' }), true)
  assert.equal(checkPageJump({ requested: 2, topPage: '0' }), false)
  assert.equal(checkPageJump({ requested: 2, topPage: '3' }), false)
  assert.equal(checkPageJump(null), null)
  assert.ok(requiredChecks.includes('pageJump'))
})

test('recovery requires injected request and both retry and continuous reading', () => {
  const sample = { hits: 2, failureShown: true, retryAvailable: true, flowAvailable: true,
    retried: true, secondFailure: true, continuous: true }
  assert.equal(checkRecovery(sample), true)
  assert.equal(checkRecovery({ ...sample, hits: 0 }), null)
  assert.equal(checkRecovery({ ...sample, retried: false }), false)
  assert.equal(checkRecovery({ ...sample, continuous: false }), false)
})

test('every actually parsed engine module must match its disk source', () => {
  const modules = [{ name: 'index.js', sha256: 'a', expectedSha256: 'a' },
    { name: 'chunks/font.js', sha256: 'b', expectedSha256: 'b' }]
  assert.equal(checkModules(modules), true)
  assert.equal(checkModules([modules[1]]), null)
  assert.equal(checkModules([...modules, { name: 'other.js', error: 'unavailable' }]), null)
  assert.equal(checkModules([modules[0], { ...modules[1], sha256: 'changed' }]), false)
})

test('verdict preserves first observed failure and never passes missing checks', () => {
  const checks = Object.fromEntries(requiredChecks.map(name => [name, true]))
  assert.equal(evaluateE1({ checks }).verdict, 'PASS')
  const failed = evaluateE1({ checks: { ...checks, wideR002: false }, events: [{ check: 'wideR002', status: false }] })
  assert.equal(failed.verdict, 'FAIL')
  assert.equal(failed.firstFailure.check, 'wideR002')
  assert.equal(evaluateE1({ checks: {} }).verdict, 'NOT_VERIFIED')
  assert.equal(evaluateE1({ checks, driverError: 'launcher failed' }).verdict, 'DRIVER_ERROR')
})
