import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { listReviewRules, saveReviewRule, snapshotReviewContext } from '../src/review-context.ts'
import { MAX_CONTEXT_CHARS, reviewContextChars } from '../src/review-context-types.ts'

let directory: string
const rule = {
  scope: 'client', scopeName: ' ACME ', contractType: 'service', title: 'Payment',
  preferred: '30 days', fallback: '45 days', escalation: 'consult', source: 'policy', active: true,
}
const material = { kind: 'chat', status: 'confirmed', origin: 'paste', source: 'meeting', text: 'Payment discussion' }
const context = { contractType: 'service', industry: 'Retail', materials: [material], rules: [] }

beforeEach(() => { directory = mkdtempSync(path.join(os.tmpdir(), 'review-context-')) })
afterEach(() => { rmSync(directory, { recursive: true, force: true }) })

describe('review context', () => {
  it('stores private rules, snapshots only explicitly selected matching revisions and preserves prior snapshots', () => {
    const saved = saveReviewRule(directory, { rule })
    expect(statSync(path.join(directory, '.review-context')).mode & 0o777).toBe(0o700)
    expect(statSync(path.join(directory, '.review-context', 'rules.json')).mode & 0o777).toBe(0o600)
    expect(existsSync(path.join(directory, '.review-context', 'rules.lock'))).toBe(false)
    expect(listReviewRules(directory)).toEqual([saved])
    const snapshot = snapshotReviewContext(directory, { ...context, rules: [{ id: saved.id, revision: saved.revision }] }, 'acme')
    expect(snapshot.materials[0].id).toBe('M1')
    expect(snapshot.rules).toEqual([saved])
    const updated = saveReviewRule(directory, { rule: { ...rule, preferred: '60 days' }, previous: { id: saved.id, revision: 1 } })
    expect(updated.revision).toBe(2)
    expect(snapshot.rules[0].preferred).toBe('30 days')
    expect(() => snapshotReviewContext(directory, { ...context, rules: [{ id: saved.id, revision: 1 }] }, 'ACME')).toThrowError(expect.objectContaining({ code: 'REVIEW_CONTEXT_RULE_STALE' }))
    expect(() => saveReviewRule(directory, { rule, previous: { id: saved.id, revision: 1 } })).toThrowError(expect.objectContaining({ code: 'REVIEW_CONTEXT_RULE_STALE' }))
  })

  it('requires active exact contract and explicit normalized client or industry scope', () => {
    const client = saveReviewRule(directory, { rule })
    const industry = saveReviewRule(directory, { rule: { ...rule, scope: 'industry', scopeName: 'Ｒｅｔａｉｌ' } })
    const select = (item: typeof client) => [{ id: item.id, revision: item.revision }]
    expect(snapshotReviewContext(directory, { ...context, rules: select(industry) }, '').rules).toEqual([industry])
    expect(() => snapshotReviewContext(directory, { ...context, rules: select(client) }, '')).toThrowError(expect.objectContaining({ code: 'REVIEW_CONTEXT_RULE_MISMATCH' }))
    expect(() => snapshotReviewContext(directory, { ...context, contractType: 'sale', rules: select(industry) }, 'ACME')).toThrowError(expect.objectContaining({ code: 'REVIEW_CONTEXT_RULE_MISMATCH' }))
    const disabled = saveReviewRule(directory, { rule: { ...rule, active: false }, previous: select(client)[0] })
    expect(() => snapshotReviewContext(directory, { ...context, rules: select(disabled) }, 'ACME')).toThrowError(expect.objectContaining({ code: 'REVIEW_CONTEXT_RULE_MISMATCH' }))
    expect(() => snapshotReviewContext(directory, { ...context, rules: [{ ...select(client)[0], title: 'forged' }] }, 'ACME')).toThrowError()
  })

  it('rejects invalid, unconfirmed, missing and excessive input without truncation', () => {
    expect(() => snapshotReviewContext(directory, { ...context, materials: [{ ...material, origin: 'screenshot' }] }, 'ACME')).toThrowError(expect.objectContaining({ code: 'REVIEW_CONTEXT_SCREENSHOT_UNCONFIRMED' }))
    expect(() => snapshotReviewContext(directory, { ...context, materials: [{ ...material, text: '' }] }, 'ACME')).toThrowError()
    expect(() => snapshotReviewContext(directory, { ...context, materials: [{ ...material, kind: 'unknown' }] }, 'ACME')).toThrowError()
    expect(() => snapshotReviewContext(directory, { ...context, materials: Array(4).fill({ ...material, text: 'x'.repeat(4000) }) }, 'ACME')).toThrowError(expect.objectContaining({ code: 'REVIEW_CONTEXT_CONTEXT_LIMIT' }))
    expect(() => snapshotReviewContext(directory, { ...context, materials: [{ ...material, text: 'x'.repeat(4001) }] }, 'ACME')).toThrowError()
    expect(() => snapshotReviewContext(directory, { ...context, rules: [{ id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', revision: 1 }] }, 'ACME')).toThrowError(expect.objectContaining({ code: 'REVIEW_CONTEXT_RULE_STALE' }))
    const long = saveReviewRule(directory, { rule: { ...rule, preferred: 'x'.repeat(4000), fallback: 'x'.repeat(4000), escalation: 'x'.repeat(4000) } })
    expect(() => snapshotReviewContext(directory, { ...context, rules: [{ id: long.id, revision: 1 }] }, 'ACME')).toThrowError(expect.objectContaining({ code: 'REVIEW_CONTEXT_CONTEXT_LIMIT' }))
  })

  it('does not overwrite a corrupt store or reveal its contents in errors', () => {
    saveReviewRule(directory, { rule })
    const file = path.join(directory, '.review-context', 'rules.json')
    writeFileSync(file, 'private invalid json')
    expect(() => saveReviewRule(directory, { rule })).toThrowError(expect.objectContaining({ code: 'REVIEW_CONTEXT_STORE_INVALID' }))
    expect(readFileSync(file, 'utf8')).toBe('private invalid json')
  })

  it('fails promptly on an existing lock without changing rules or removing the lock', () => {
    const saved = saveReviewRule(directory, { rule })
    const lock = path.join(directory, '.review-context', 'rules.lock')
    writeFileSync(lock, '', { mode: 0o600, flag: 'wx' })
    expect(() => saveReviewRule(directory, { rule, previous: { id: saved.id, revision: saved.revision } })).toThrowError(expect.objectContaining({ code: 'REVIEW_CONTEXT_STORE_LOCKED', message: expect.stringContaining('残留锁') }))
    expect(listReviewRules(directory)).toEqual([saved])
    expect(existsSync(lock)).toBe(true)
  })

  it('counts raw length on both sides so whitespace-heavy material cannot pass the form and fail on submit', () => {
    // The browser preview and the Host share reviewContextChars; neither trims.
    const padding = ' '.repeat(MAX_CONTEXT_CHARS)
    expect(reviewContextChars({ industry: '', materials: [{ ...material, text: padding }], rules: [] })).toBe(padding.length + material.source.length)
    expect(() => snapshotReviewContext(directory, {
      ...context,
      materials: [
        { ...material, text: ' '.repeat(3_997) + 'a' },
        { ...material, text: ' '.repeat(3_997) + 'b' },
        { ...material, text: ' '.repeat(3_997) + 'c' },
      ],
    }, 'ACME')).toThrowError(expect.objectContaining({ code: 'REVIEW_CONTEXT_CONTEXT_LIMIT' }))
    // 3 × 3,998 text + 3 × 7 source + 6 industry = 12,021 > 12,000, while every field is within its own limit.
    // The same inputs stay within every per-field limit, so only the shared total rule can refuse them.
    expect(snapshotReviewContext(directory, {
      ...context, materials: [{ ...material, text: ' '.repeat(3_997) + 'a' }],
    }, 'ACME').materials).toHaveLength(1)
  })
})
