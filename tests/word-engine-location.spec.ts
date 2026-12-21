import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { initWasm, parseDocxForViewer, resolveDocxCommentLinks } from '@extend-ai/react-docx/vanilla'
import type { DocComment } from '../src/workbench-protocol.ts'
import { extractDocxParts, parseCommentsXml, renderDocumentWithAnchors } from '../src/docx-view.ts'
import { indexEngineParagraphs } from '../src/client/word-engine-anchors.ts'
import { compactCommentMarks, resolveEngineLocation, finalDocumentFindings } from '../src/client/review-location.ts'

describe('engine comment location', () => {
  it('does not claim a final change when the approved record suppressed the proposed replacement', () => {
    const before = '签收后十日付款'
    const note = '须先书面确认交付。'
    const original = { id: 'R002', action: 'replace', target_text: before, replacement_text: '验收后十日付款', comment: note }
    const approved = { findingId: 'R002', disposition: 'comment-only', decidedAt: '2026-12-21', decidedBy: 'workbench-user' } as const
    const scope = finalDocumentFindings([original], { R002: approved })
    expect(scope[0]).toMatchObject({ action: 'comment', replacement_text: undefined })
    expect(original.replacement_text).toBe('验收后十日付款')
    for (const disposition of ['omit', 'report-only'] as const) {
      expect(finalDocumentFindings([original], { R002: { ...approved, disposition } })).toEqual([])
    }
    expect(finalDocumentFindings([original], { R002: { ...approved, findingId: 'R003' } })).toEqual([])
    const paragraphs = [{ before, after: before, marked: true, blockId: 'p' }]
    const links = [{ id: 1, targets: [{ blockId: 'p' }] }]
    const comment: DocComment = { id: '1', author: '示例审查人', text: note, anchorId: 'cc-test',
      anchor: { status: 'exact', paragraphIndex: 0, quote: before } }
    const target = { kind: 'change', finding: scope[0], documentLevel: false, id: 'R002' } as const
    const resolve = (comments: DocComment[]) => resolveEngineLocation(paragraphs, links, target, { comments, findings: scope })
    expect(resolve([comment])).toHaveProperty('paragraph.blockId', 'p')
    expect(resolve([])).toEqual({ status: 'missing' })
    expect(resolve([{ ...comment, text: '其他人的意见' }])).toEqual({ status: 'missing' })
    expect(resolve([comment, { ...comment, id: '2' }])).toEqual({ status: 'ambiguous' })
  })

  it('uses the Word anchor when the Host could only mark a fallback range, and never guesses without one', async () => {
    const wasm = await readFile(join(dirname(createRequire(import.meta.url).resolve('@extend-ai/react-docx/vanilla')), 'docx_wasm_bg.wasm'))
    await initWasm(wasm)
    const bytes = await readFile(new URL('./fixtures/contract-review-012/reviewed.docx', import.meta.url))
    const parsed = await parseDocxForViewer(bytes, { loadEmbeddedFonts: false })
    try {
      const parts = extractDocxParts(bytes, 'python3')
      const host = [...renderDocumentWithAnchors(parts.documentXml, parseCommentsXml(parts.commentsXml)).comments]
      const paragraphs = indexEngineParagraphs(parsed.model)
      const links = resolveDocxCommentLinks(parsed.model)
      const plan = JSON.parse(await readFile(new URL('./fixtures/contract-review-012/plan.json', import.meta.url), 'utf8'))
      const comment0 = host.find(comment => String(comment.id) === '0')!

      const exact = resolveEngineLocation(paragraphs, links, { kind: 'comment', comment: comment0 }, { comments: host, findings: plan.findings })
      expect('paragraph' in exact).toBe(true)
      if (!("paragraph" in exact)) throw new Error('expected the exact note to resolve')
      expect(exact.linkedFinding).toBe('R001')

      // Skill-generated notes often have no commentRangeStart/End: the Host can only say
      // "range-missing", but the engine still knows the paragraph Word attached the note to.
      const fallback: DocComment = { ...comment0, anchor: { status: 'fallback', reason: 'range-missing', paragraphIndex: 5 } }
      const located = resolveEngineLocation(paragraphs, links, { kind: 'comment', comment: fallback }, { comments: host, findings: plan.findings })
      expect('paragraph' in located).toBe(true)
      if (!("paragraph" in located)) throw new Error('expected the fallback note to resolve')
      expect(located.paragraph.blockId).toBe(exact.paragraph.blockId)
      // Without an exact quote the note opens for reading only; no risk is selected for it.
      expect(located.linkedFinding).toBeUndefined()

      // No engine link and no exact quote: never guess a paragraph.
      const orphan = resolveEngineLocation(paragraphs, links,
        { kind: 'comment', comment: { ...fallback, id: '999' } }, { comments: host })
      expect(orphan).toEqual({ status: 'missing' })
      // An exact quote without an engine link keeps the 013 quote fallback (reading only).
      const quoted = resolveEngineLocation(paragraphs, links, { kind: 'comment', comment: { ...comment0, id: '998' } }, { comments: host, findings: plan.findings })
      expect('paragraph' in quoted).toBe(true)

      // One note anchored to two paragraphs is not a single destination.
      const two = resolveEngineLocation(paragraphs,
        [{ id: '7', targets: [{ blockId: paragraphs[5].blockId }, { blockId: paragraphs[28].blockId }] }],
        { kind: 'comment', comment: { ...comment0, id: '7' } }, { comments: host })
      expect(two).toEqual({ status: 'ambiguous' })
    } finally {
      parsed.dispose()
    }
  })

  it('adds compact marks only for notes the engine anchors to one paragraph', () => {
    const links = [
      { id: 0, targets: [{ blockId: 'a' }] },
      { id: 1, targets: [{ blockId: 'a' }, { blockId: 'b' }] },
      { id: 2, targets: [{ blockId: '' }] },
      { id: 3, targets: [{ blockId: 'b' }] },
      { id: 3, targets: [{ blockId: 'c' }] },
    ]
    const comments = [{ id: '0' }, { id: '1' }, { id: '2' }, { id: '3' }, { id: '4' }]
    // One note per block; a two-block note, an empty anchor, a duplicated id and an unlinked note get none.
    expect([...compactCommentMarks(links, comments)]).toEqual([['a', ['0']]])
  })
})
