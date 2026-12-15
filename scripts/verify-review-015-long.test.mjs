import test from 'node:test'
import assert from 'node:assert/strict'
import {
  checkStructure, checkCrossPage, checkDenseMarks, checkBoundary, checkStages,
  checkKeyboard, checkPerf, evaluateLong, requiredChecks,
} from './verify-review-015-long.mjs'

const meta = { footnotes: ['脚注一：交付批次以书面排期为准。'] }
const structure = {
  pages: 20, tracked: { insertion: 4, deletion: 4 }, commentsListed: 12, bodyChars: 12000,
  tables: { distinct: 3, cells: 173 },
  footnotes: ['1 脚注一：交付批次以书面排期为准。'],
}
const risks = [
  { id: 'R001', page: '3', hits: 1, visible: true, hit: true, inComment: false, inTable: false },
  { id: 'R002', page: '5', hits: 1, visible: true, hit: true, inComment: false, inTable: false },
  { id: 'R003', page: '9', hits: 1, visible: true, hit: true, inComment: false, inTable: false },
  { id: 'R004', page: '17', hits: 1, visible: true, hit: true, inComment: false, inTable: true },
]

test('structure requires a real long document with revisions, tables and footnotes', () => {
  assert.equal(checkStructure(structure, meta), true)
  assert.equal(checkStructure({ ...structure, pages: 6 }, meta), false)
  assert.equal(checkStructure({ ...structure, tracked: { insertion: 4 } }, meta), false)
  assert.equal(checkStructure({ ...structure, tables: { distinct: 2, cells: 40 } }, meta), false)
  assert.equal(checkStructure({ ...structure, footnotes: [] }, meta), false)
  assert.equal(checkStructure({ ...structure, commentsListed: 6 }, meta), false)
  assert.equal(checkStructure({ ...structure, bodyChars: 900 }, meta), false)
  assert.equal(checkStructure(null, meta), null)
})

test('cross-page location needs one visible paper hit per risk on three or more pages', () => {
  assert.equal(checkCrossPage({ risks, scrollAfterLast: 8400 }), true)
  assert.equal(checkCrossPage({ risks: risks.map(risk => ({ ...risk, page: '1' })), scrollAfterLast: 0 }), false)
  assert.equal(checkCrossPage({ risks: risks.map((risk, index) => index === 3 ? { ...risk, inTable: false } : risk), scrollAfterLast: 10 }), false)
  assert.equal(checkCrossPage({ risks: risks.map((risk, index) => index === 1 ? { ...risk, visible: false } : risk), scrollAfterLast: 10 }), false)
  assert.equal(checkCrossPage({ risks: risks.slice(0, 3), scrollAfterLast: 10 }), null)
})

test('dense marks reject overlap and any comment that is only reachable by guessing', () => {
  const sample = {
    entries: 12, unreachable: [], overlaps: [],
    marks: [0, 1, 2, 3].map(id => ({ id: String(id), visible: true, hit: true })),
  }
  assert.equal(checkDenseMarks(sample), true)
  assert.equal(checkDenseMarks({ ...sample, overlaps: [['0', '1']] }), false)
  assert.equal(checkDenseMarks({ ...sample, unreachable: ['7'] }), false)
  assert.equal(checkDenseMarks({ ...sample, marks: sample.marks.map(mark => ({ ...mark, hit: false })) }), false)
  assert.equal(checkDenseMarks({ ...sample, entries: 9 }), false)
  assert.equal(checkDenseMarks({ available: false, entries: 0, marks: [] }), null)
})

test('boundary checks require readable revisions at the exact reading width', () => {
  const sample = { readerWidth: 600, hits: 1, visible: true, hit: true, font: { insert: 14, delete: 14 } }
  assert.equal(checkBoundary(sample, 600), true)
  assert.equal(checkBoundary({ ...sample, readerWidth: 590 }, 600), false)
  assert.equal(checkBoundary({ ...sample, font: { insert: 8, delete: 8 } }, 600), false)
  assert.equal(checkBoundary({ ...sample, font: { insert: 14, delete: null } }, 600), false)
  assert.equal(checkBoundary({ ...sample, hit: false }, 600), false)
  assert.equal(checkBoundary({ ...sample, font: null }, 600), null)
})

test('stages require the original at intake, the draft at partial and the final at delivery', () => {
  const stages = [
    { id: 'long-intake', label: '合同原件', tracked: 0 },
    { id: 'long-partial', label: '待复核修订稿', partialNotice: true },
    { id: 'long-delivered', label: '正式审查稿', sourceLabel: '合同原件', returnedLabel: '正式审查稿' },
  ]
  assert.equal(checkStages({ stages }), true)
  assert.equal(checkStages({ stages: stages.map((stage, index) => index === 0 ? { ...stage, label: '待复核修订稿' } : stage) }), false)
  assert.equal(checkStages({ stages: stages.map((stage, index) => index === 1 ? { ...stage, partialNotice: false } : stage) }), false)
  assert.equal(checkStages({ stages: stages.map((stage, index) => index === 2 ? { ...stage, returnedLabel: '合同原件' } : stage) }), false)
  assert.equal(checkStages({ stages: stages.slice(0, 2) }), null)
})

test('keyboard needs the revealed comment to take focus, not only to exist', () => {
  assert.equal(checkKeyboard({ commentVisible: true, focusInComments: true }), true)
  assert.equal(checkKeyboard({ commentVisible: true, focusInComments: false }), false)
  assert.equal(checkKeyboard({ commentVisible: false, focusInComments: false }), false)
  assert.equal(checkKeyboard({ commentVisible: true }), null)
})

test('perf fails on a stalled cold open or locate, and never passes without timing', () => {
  assert.equal(checkPerf({ coldOpenMs: 4000, locateMs: [600, 900] }), true)
  assert.equal(checkPerf({ coldOpenMs: 40000, locateMs: [600] }), false)
  assert.equal(checkPerf({ coldOpenMs: 4000, locateMs: [12000] }), false)
  assert.equal(checkPerf({ coldOpenMs: 4000, locateMs: [] }), false)
  assert.equal(checkPerf({ coldOpenMs: 4000 }), null)
})

test('a run cannot pass while any required check is missing', () => {
  const checks = Object.fromEntries(requiredChecks.map(key => [key, true]))
  assert.equal(evaluateLong({ checks }).verdict, 'PASS')
  assert.equal(evaluateLong({ checks: { ...checks, denseMarks: null } }).verdict, 'NOT_VERIFIED')
  assert.equal(evaluateLong({ checks: { ...checks, denseMarks: false } }).verdict, 'FAIL')
  assert.equal(evaluateLong({ checks, driverError: 'boom' }).verdict, 'DRIVER_ERROR')
})
