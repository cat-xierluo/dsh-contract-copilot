import { findingText } from './decision-model.ts'
import type { FindingDecision } from '../session-types.ts'
import type { DocComment } from '../workbench-protocol.ts'

/** Reconstruct the two readings of a tracked paragraph without Word's comment popovers. */
export type ClauseText = { before: string; after: string; common?: string; marked: boolean }
export type ClauseMatch = number | 'missing' | 'ambiguous' | 'documentLevel'
const normalize = (value: string): string => value.normalize('NFC').replace(/\s+/gu, ' ').trim()

export function clauseText(paragraph: HTMLElement): ClauseText {
  const copy = paragraph.cloneNode(true) as HTMLElement
  const marked = !!copy.querySelector('ins,del,.cc-comment,.docx-comment-ref,.docx_commentreference')
  copy.querySelectorAll('.docx-comment-popover,.docx-comment-ref,.docx_commentreference,.cc-comment').forEach(node => node.remove())
  const prior = copy.cloneNode(true) as HTMLElement
  prior.querySelectorAll('ins').forEach(node => node.remove())
  copy.querySelectorAll('del').forEach(node => node.remove())
  const common = prior.cloneNode(true) as HTMLElement
  common.querySelectorAll('del').forEach(node => node.remove())
  return { before: normalize(prior.textContent ?? ''), after: normalize(copy.textContent ?? ''), common: normalize(common.textContent ?? ''), marked }
}

export type EngineTarget =
  | { readonly kind: 'change'; readonly finding: Record<string, unknown>; readonly documentLevel: boolean; readonly id: string }
  | { readonly kind: 'quote'; readonly quote: string }
  | { readonly kind: 'comment'; readonly comment: DocComment }

export function matchEngineParagraph(paragraphs: readonly ClauseText[], target: Exclude<EngineTarget, { kind: 'comment' }>): ClauseMatch {
  if (target.kind === 'change') {
    return matchClause(paragraphs, target.finding, target.documentLevel)
  }
  return matchQuote(paragraphs, target.quote, false)
}

export function matchQuote(paragraphs: readonly ClauseText[], quote: string, includeRevised: boolean): ClauseMatch {
  const needle = normalize(quote)
  if (!needle) return 'missing'
  const count = (text: string): number => {
    let total = 0
    // Overlapping starts count too: “同意同意” inside “同意同意同意” is not one anchor.
    for (let at = text.indexOf(needle); at >= 0; at = text.indexOf(needle, at + 1)) total += 1
    return total
  }
  let index = -1
  for (const [position, paragraph] of paragraphs.entries()) {
    const before = count(paragraph.before)
    const after = includeRevised ? count(paragraph.after) : 0
    if (before === 0 && after === 0) continue
    if (index >= 0 || before > 1 || after > 1) return 'ambiguous'
    // Unchanged text sits in both readings at one logical place. Text touching a
    // revision must belong to exactly one side; a quote present before and after
    // but outside the common text was moved and cannot anchor a single clause.
    const common = paragraph.common === undefined ? 1 : count(paragraph.common)
    if (common === 0 && before + after !== 1) return 'ambiguous'
    index = position
  }
  return index >= 0 ? index : 'missing'
}

/** Never infer an anchor from a risk number, a paragraph ordinal or the first duplicate. */
export function matchClause(paragraphs: readonly ClauseText[], finding: Record<string, unknown>, documentLevel: boolean): ClauseMatch {
  const original = normalize(findingText(finding, 'target_text') ?? findingText(finding, 'search') ?? '')
  if (documentLevel || finding.action === 'report-only') return 'documentLevel'
  if (!original) return 'missing'
  const replacement = normalize(findingText(finding, 'replacement_text') ?? '')
  let index = -1
  for (const [i, p] of paragraphs.entries()) {
    const at = p.before.indexOf(original)
    if (at < 0) continue
    if (index >= 0 || p.before.indexOf(original, at + 1) >= 0) return 'ambiguous'
    index = i
  }
  const target = paragraphs[index]
  if (!target?.marked) return 'missing'
  if (finding.action === 'replace' || finding.action === 'delete') {
    const expected = finding.action === 'delete' ? '' : replacement
    if (finding.action === 'replace' && !expected) return 'missing'
    // A change elsewhere in the paragraph cannot prove the requested substitution.
    const reconstructed = normalize(target.before.replace(original, () => expected))
    if (target.before === target.after || target.after !== reconstructed) return 'missing'
  }
  return index
}

function quoteOverlaps(text: string, quote: string, target: string, start: number): boolean {
  const at = text.indexOf(quote)
  return !!target && start >= 0 && text.startsWith(target, start)
    && at >= 0 && text.indexOf(quote, at + 1) < 0
    && at < start + target.length && at + quote.length > start
}

/** A unique note must cover text from the matched change, not merely inhabit its paragraph. */
export function linkedCommentFindingAtClause(
  findings: readonly Record<string, unknown>[],
  comment: DocComment,
  comments: readonly DocComment[],
  paragraph: ClauseText,
): string | undefined {
  const text = normalize(comment.text)
  if (!text || comment.anchor.status !== 'exact' || comments.filter(item => normalize(item.text) === text).length !== 1) return undefined
  const quote = normalize(comment.anchor.quote)
  if (!quote) return undefined
  const matches = findings.filter(row => {
    if (normalize(findingText(row, 'comment') ?? '') !== text || matchClause([paragraph], row, false) !== 0) return false
    const original = normalize(findingText(row, 'target_text') ?? findingText(row, 'search') ?? '')
    const start = paragraph.before.indexOf(original)
    if (row.action === 'replace' || row.action === 'delete') {
      const replacement = row.action === 'replace' ? normalize(findingText(row, 'replacement_text') ?? '') : ''
      return quoteOverlaps(paragraph.before, quote, original, start) || quoteOverlaps(paragraph.after, quote, replacement, start)
    }
    return quote.includes(original) && quoteOverlaps(paragraph.before, quote, original, start)
  })
  if (matches.length !== 1 || typeof matches[0].id !== 'string') return undefined
  return matches[0].id.trim()
}

export type LocateResult =
  | { status: 'found'; linkedFinding?: string; linkedCommentId?: string }
  | { status: 'missing' | 'ambiguous' | 'documentLevel' }

export type EngineCommentLink = { readonly id: number | string; readonly targets: ReadonlyArray<{ readonly blockId?: string }> }
export type EngineScope = { comments: readonly DocComment[]; findings?: readonly Record<string, unknown>[] }

/** Only decisions represented in the final Word contract can be linked from
 * that contract. A comment-only decision must never claim the proposed edit. */
export function finalDocumentFindings(findings: readonly Record<string, unknown>[],
  decisions: Readonly<Record<string, FindingDecision>>): Record<string, unknown>[] {
  return findings.flatMap(finding => {
    const id = findingText(finding, 'id')
    if (!id || !Object.hasOwn(decisions, id) || decisions[id].findingId !== id || finding.action === 'report-only') return []
    switch (decisions[id].disposition) {
      case 'accept': return [finding]
      case 'comment-only': return [{ ...finding, action: 'comment', replacement_text: undefined }]
      default: return []
    }
  })
}

/** Resolve a navigation target against the engine's document model.
 *
 *  For a comment, the engine reads the note's own anchor from the same DOCX bytes, so
 *  that is where Word attaches it even when the Host could not rebuild a text range
 *  (Skill-generated notes often lack commentRangeStart/End). A risk is linked only on
 *  an exact quote that matches the very paragraph the engine anchored; otherwise the
 *  note opens for reading and the decision target stays under the reviewer's control. */
export function resolveEngineLocation(paragraphs: readonly (ClauseText & { blockId: string })[], links: readonly EngineCommentLink[],
  target: EngineTarget, scope: EngineScope): { paragraph: ClauseText & { blockId: string }; linkedFinding?: string; linkedCommentId?: string } | Exclude<LocateResult, { status: 'found' }> {
  if (target.kind !== 'comment') {
    const match = matchEngineParagraph(paragraphs, target)
    if (typeof match !== 'number') return { status: match }
    const paragraph = paragraphs[match]
    if (!paragraph.blockId) return { status: 'missing' }
    if (target.kind === 'change') {
      const commentOnly = target.finding.action === 'comment'
      const own = scope.comments.filter(comment =>
        normalize(comment.text) === normalize(findingText(target.finding, 'comment') ?? ''))
      if (own.length === 1) {
        const note = resolveEngineLocation(paragraphs, links, { kind: 'comment', comment: own[0] }, scope)
        if ('paragraph' in note && note.paragraph === paragraph && note.linkedFinding === target.id) {
          return { paragraph, linkedCommentId: own[0].id }
        }
      }
      if (commentOnly) return { status: own.length > 1 ? 'ambiguous' : 'missing' }
    }
    return { paragraph }
  }
  const { comment } = target
  const own = links.filter(note => String(note.id) === comment.id)
  const blocks = new Set(own.flatMap(note => note.targets.map(anchor => anchor.blockId)))
  if (own.length > 1 || blocks.size > 1) return { status: 'ambiguous' }
  const paragraph = blocks.size === 1 ? paragraphs.find(item => item.blockId && blocks.has(item.blockId)) : undefined
  if (paragraph) {
    const linkedFinding = comment.anchor.status === 'exact' && matchQuote([paragraph], comment.anchor.quote, true) === 0
      ? scope.findings && linkedCommentFindingAtClause(scope.findings, comment, scope.comments, paragraph) : undefined
    const finding = scope.findings?.find(item => item.id === linkedFinding)
    const match = finding && matchEngineParagraph(paragraphs, { kind: 'change', finding, documentLevel: false, id: String(linkedFinding) })
    return { paragraph, linkedFinding: typeof match === 'number' && paragraphs[match] === paragraph ? linkedFinding : undefined }
  }
  if (comment.anchor.status !== 'exact') return { status: 'missing' }
  const match = matchQuote(paragraphs, comment.anchor.quote, true)
  if (typeof match !== 'number') return { status: match }
  const fallback = paragraphs[match]
  return fallback.blockId && blocks.size === 0 ? { paragraph: fallback } : { status: 'missing' }
}

/** Comments the engine anchors to exactly one paragraph. The body gets a compact mark
 *  at that paragraph wherever the engine rendered none of its own: point comments (no
 *  commentRangeStart/End) in every layout, and every note when the engine's comment layer
 *  is off in a narrow reading area. Notes with no anchor or several anchors get no mark. */
export function compactCommentMarks(links: readonly EngineCommentLink[], comments: readonly Pick<DocComment, 'id'>[]): Map<string, string[]> {
  const result = new Map<string, string[]>()
  for (const comment of comments) {
    const own = links.filter(note => String(note.id) === comment.id)
    const blocks = new Set(own.flatMap(note => note.targets.map(anchor => anchor.blockId)).filter((id): id is string => Boolean(id)))
    if (own.length !== 1 || blocks.size !== 1) continue
    const blockId = [...blocks][0]
    result.set(blockId, [...(result.get(blockId) ?? []), comment.id])
  }
  return result
}
