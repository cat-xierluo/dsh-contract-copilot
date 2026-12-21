import React, { useLayoutEffect, useRef } from 'react'
import type { DocComment } from '../workbench-protocol.ts'
import { browserLocale, createTranslator } from './locale.ts'

const t = createTranslator(browserLocale())

type Props = {
  comments: readonly DocComment[]
  current?: string
  linked?: string
  related?: string
  pending: boolean
  reveal: number
  reviewLabel: string
  onSelect: (comment: DocComment) => void
  onClose: () => void
  onRead?: () => void
  onReview?: () => void
}

/** Temporarily occupy the review pane. The sheet keeps its width and position. */
export function ReviewComments({ comments, current, related, linked, pending, reveal, reviewLabel, onSelect, onClose, onRead, onReview }: Props): React.JSX.Element {
  const list = useRef<HTMLDivElement>(null)
  const lastReveal = useRef(0)
  // A clause can highlight its matching note without selecting it for review.
  // Keep the counter and arrows in document order from either entry point.
  const active = comments.findIndex(item => item.id === (current ?? related))
  const step = (direction: number) => {
    const next = active < 0 ? direction > 0 ? 0 : comments.length - 1 : (active + direction + comments.length) % comments.length
    if (comments[next]) onSelect(comments[next])
  }
  useLayoutEffect(() => {
    const node = list.current
    if (!node || !node.clientHeight) return
    const button = node.querySelector<HTMLButtonElement>('[aria-pressed="true"], [aria-current="location"]')
    const target = button ?? node.querySelector<HTMLButtonElement>('button')
    if (!target) return
    if (button) {
      const rect = button.getBoundingClientRect()
      const bounds = node.getBoundingClientRect()
      if (rect.top < bounds.top || rect.bottom > bounds.bottom) node.scrollTop += rect.top - bounds.top - 6
    }
    if (reveal && reveal !== lastReveal.current) target.focus({ preventScroll: true })
    lastReveal.current = reveal
  }, [current, related, reveal])
  const name = t('comments.open', { count: comments.length })
  return <section data-review-comments="" data-comment-relation={linked ? 'current' : 'reading'}
    className="ccp-notes" aria-label={name}
    onKeyDown={event => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        event.preventDefault()
        onClose()
      }
    }}>
    <div className="ccp-notes-head">
      <strong>{t('engine.comment')} <span>{active < 0 ? comments.length : String(active + 1) + ' / ' + comments.length}</span></strong>
      <div>
        <button type="button" aria-label={t('comments.previous')} title={t('comments.previous')} onClick={() => step(-1)}>↑</button>
        <button type="button" aria-label={t('comments.next')} title={t('comments.next')} onClick={() => step(1)}>↓</button>
        <button type="button" aria-label={t('comments.collapse')} title={t('comments.close')} onClick={onClose}>×</button>
      </div>
    </div>
    <div className="ccp-notes-list" ref={list}>
      {comments.map((item, i) => {
        const selected = item.id === current
        const author = item.author?.split('｜')[0]?.trim() || t('engine.comment')
        return <article key={item.id} aria-label={selected ? t('comments.selected') : undefined}>
          <button type="button" data-cc-comment-entry={item.id} data-selected={selected}
            data-review-comment-card={item.id}
            className="ccp-comment-entry" aria-pressed={selected} aria-current={current === undefined && related === item.id ? 'location' : undefined}
            onClick={() => onSelect(item)}>
            <span className="ccp-note-byline"><b>{i + 1}</b><strong title={item.author}>{author}</strong></span>
            {selected && item.date && <time dateTime={item.date}>{item.date.slice(0,10)}</time>}
            <span className="ccp-note-text">{item.text}</span>
            {selected && <span className="ccp-note-result">{pending ? t('comments.pending')
              : linked ? t('comments.match') + ' · ' + linked : t('comments.notLinked')}</span>}
          </button>
        </article>
      })}
    </div>
    <div className="ccp-notes-footer">
      {onRead && current !== undefined && active >= 0 && <button type="button" className="ccp-sub" onClick={onRead}>{t('comments.locate')} <span aria-hidden="true">↗</span></button>}
      {onReview && <button className="ccp-primary" type="button" onClick={onReview}>{reviewLabel} <span aria-hidden="true">→</span></button>}
    </div>
  </section>
}
