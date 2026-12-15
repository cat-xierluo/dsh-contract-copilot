import { describe, expect, it } from 'vitest'
import { matchClause, linkedCommentFindingAtClause, printedPage } from '../src/client/review-location.ts'
import { pageForLocation } from '../src/client/ReviewPages.tsx'
import { layoutCopy } from '../src/review-pages.ts'
import type { DocComment } from '../src/workbench-protocol.ts'
import JSZip from 'jszip'

describe('review locations', () => {
  const finding = { action: 'replace', target_text: '原始 验收', replacement_text: '书面验收' }
  const paragraph = { before: '一、原始 验收', after: '一、书面验收', marked: true }
  const comment: DocComment = {
    id: '1', anchorId: 'one', author: '合成审查人', text: '请确认验收口径',
    anchor: { status: 'exact', paragraphIndex: 0, quote: '原始 验收' },
  }
  const findingWithComment = { ...finding, id: 'R1', comment: comment.text }
  it('matches before/after readings and refuses unmarked, wrong or ambiguous clauses', () => {
    expect(matchClause([paragraph], finding, false)).toBe(0)
    expect(matchClause([paragraph, paragraph], finding, false)).toBe('ambiguous')
    expect(matchClause([{ ...paragraph, before: '原始 验收，原始 验收' }], finding, false)).toBe('ambiguous')
    expect(matchClause([{ ...paragraph, after: paragraph.before }], finding, false)).toBe('missing')
    expect(matchClause([{ ...paragraph, marked: false }], finding, false)).toBe('missing')
    expect(matchClause([{ ...paragraph, after: '已撤回' }], finding, false)).toBe('missing')
    expect(matchClause([{before: '原始 验收；书面验收', after: '原始 验收；书面验收。', marked: true}], finding, false)).toBe('missing')
    expect(matchClause([paragraph], finding, true)).toBe('documentLevel')
    expect(matchClause([paragraph], { action: 'report-only' }, false)).toBe('documentLevel')
  })
  it('links a body comment only through one matching tracked paragraph', () => {
    const row = findingWithComment
    const unrelated = { ...comment, id: '2', text: '另一条批注' }
    expect(linkedCommentFindingAtClause([row], comment, [comment, unrelated], paragraph)).toBe('R1')
    expect(linkedCommentFindingAtClause([row], unrelated, [unrelated], paragraph)).toBeUndefined()
    expect(linkedCommentFindingAtClause([row, { ...row, id: 'R2' }], comment, [comment], paragraph)).toBeUndefined()
    expect(linkedCommentFindingAtClause([row, { ...row, id: 'R2', target_text: '另一条款' }], comment, [comment], paragraph)).toBe('R1')
  })
  it('does not link repeated text, unrelated edits, or a missing marker', () => {
    const row = findingWithComment
    expect(linkedCommentFindingAtClause([row], comment, [comment], { ...paragraph, before: '原始 验收；原始 验收' })).toBeUndefined()
    expect(linkedCommentFindingAtClause([row], comment, [comment], { ...paragraph, after: '书面验收；另一处修改。' })).toBeUndefined()
    expect(linkedCommentFindingAtClause([row], comment, [comment], { ...paragraph, marked: false })).toBeUndefined()
    expect(linkedCommentFindingAtClause([{ ...row, action: 'report-only' }], comment, [comment], paragraph)).toBeUndefined()
  })
  it('refuses copied comment text and a paragraph that contains two replacements', () => {
    const copied = { ...comment, id: '2', anchorId: 'copy', text: ` ${comment.text} ` }
    expect(linkedCommentFindingAtClause([findingWithComment], copied, [comment, copied], paragraph)).toBeUndefined()
    const before = '甲验收；乙付款'
    const after = '甲书面验收；乙验收后付款'
    const twoEdits = { before, after, marked: true }
    const first = { ...findingWithComment, target_text: '甲验收', replacement_text: '甲书面验收' }
    const second = { ...findingWithComment, id: 'R2', target_text: '乙付款', replacement_text: '乙验收后付款' }
    expect(linkedCommentFindingAtClause([first, second], comment, [comment], twoEdits)).toBeUndefined()
  })
  it('requires the actual comment range when no matching tracked replacement identifies the clause', () => {
    const row = { ...findingWithComment, action: 'comment' }
    const otherRange = { ...comment, anchor: { ...comment.anchor, quote: '另一处内容' } } as DocComment
    expect(linkedCommentFindingAtClause([row], comment, [comment], paragraph)).toBe('R1')
    expect(linkedCommentFindingAtClause([row], otherRange, [otherRange], paragraph)).toBeUndefined()
  })
  it('requires the note to overlap the actual replacement even if the text is unique in the entire DOCX', () => {
    const row = findingWithComment
    const amended = { before: '原始 验收；另附说明', after: '书面验收；另附说明', marked: true }
    const outside: DocComment = { ...comment, anchor: { status: 'exact', paragraphIndex: 0, quote: '另附说明' } }
    const fallback: DocComment = { ...comment, anchor: { status: 'fallback', reason: 'range-missing', paragraphIndex: 0 } }
    const partial: DocComment = { ...comment, anchor: { status: 'exact', paragraphIndex: 0, quote: '原始' } }
    const after: DocComment = { ...comment, anchor: { status: 'exact', paragraphIndex: 0, quote: '书面' } }
    expect(linkedCommentFindingAtClause([row], outside, [outside], amended)).toBeUndefined()
    expect(linkedCommentFindingAtClause([row], fallback, [fallback], amended)).toBeUndefined()
    expect(linkedCommentFindingAtClause([row], partial, [partial], amended)).toBe('R1')
    expect(linkedCommentFindingAtClause([row], after, [after], amended)).toBe('R1')
  })
  it('allows line wraps but not duplicate printed clauses to select a PDF page', () => {
    const pages = [{ text: '第 4 条' }, { text: '付款条件需要\n书面验收' }]
    expect(printedPage(pages, '付款条件需要书面验收')).toBe(2)
    expect(printedPage([...pages, pages[1]], '付款条件需要书面验收')).toBeUndefined()
    expect(printedPage(pages, '付款')).toBeUndefined()
  })
  it('keeps the current printed page when a new target is ambiguous or missing', () => {
    expect(pageForLocation(3, undefined)).toBe(3)
    expect(pageForLocation(3, 1)).toBe(1)
  })
  it('only fixes XML declarations on the temporary rendering copy', async () => {
    const zip = new JSZip()
    const xml = '<?xml version="1.0" encoding="ascii"?><root>ascii</root>'
    zip.file('word/document.xml', xml)
    zip.file('_rels/.rels', xml)
    const original = await zip.generateAsync({ type: 'nodebuffer' })
    const copy = await JSZip.loadAsync(await layoutCopy(original))
    expect(await copy.file('_rels/.rels')?.async('string')).toBe(xml.replace('ascii','UTF-8'))
    expect(await (await JSZip.loadAsync(original)).file('_rels/.rels')?.async('string')).toBe(xml)
    zip.file('_rels/.rels','<Relationships><Relationship TargetMode="External" Type="image"/></Relationships>')
    await expect(layoutCopy(await zip.generateAsync({type:'nodebuffer'}))).rejects.toThrow()
  })
})
