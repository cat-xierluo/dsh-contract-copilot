import React, { useEffect, useRef, useState } from 'react'
import { WORKBENCH_PAGES_PATH, type DocumentView } from '../workbench-protocol.ts'
import type { ContractCopilotClient } from './api.ts'
import { printedPage } from './review-location.ts'
import { browserLocale, createTranslator } from './locale.ts'

const t = createTranslator(browserLocale())
type Engine = 'writer' | 'word'
type Page = { image: string; text: string }
const engines = { writer: 'LibreOffice', word: 'Microsoft Word' }

/**
 * 同一稿件版本的页图只向本机排版引擎请求一次。切回文档页、从知识库返回、
 * 在文档／复核之间切换都会重新挂载本组件，缓存让这些往返不必再次等待 Word。
 * 最多保留四份，避免长时间开多个案件后累积页图内存。
 */
const pageCache = new Map<string, { engine: Engine; pages: Page[] }>()
const PAGE_CACHE_LIMIT = 4
function cachedPages(key: string, engine: Engine): Page[] | undefined {
  const hit = pageCache.get(key)
  if (hit === undefined || hit.engine !== engine) return undefined
  pageCache.delete(key)
  pageCache.set(key, hit)
  return hit.pages
}
function rememberPages(key: string, engine: Engine, pages: Page[]): void {
  pageCache.delete(key)
  pageCache.set(key, { engine, pages })
  while (pageCache.size > PAGE_CACHE_LIMIT) {
    const oldest = pageCache.keys().next().value
    if (oldest === undefined) break
    pageCache.delete(oldest)
  }
}

/** An unresolvable new target must not send the reader back to page one. */
export function pageForLocation(current: number, target: number | undefined): number {
  return target ?? current
}

/**
 * Word 版式阅读：本机 Word（或 LibreOffice 兜底）把当前稿件排成页面，
 * 这里按纸面连续纵向呈现，保留 Word 自己的分页、修订标记与版式。
 * 批注、依据与决定仍由工作台右栏承担；点风险项按原文定位跳到对应页。
 */
export function ReviewPages(props: {
  client: ContractCopilotClient
  sessionId: string
  version: string
  variant: NonNullable<DocumentView['variant']>
  draftId?: string
  location?: { key: string; quote?: string }
  /** 切回连续阅读（可选文字、页内查找）。 */
  onFlow?: () => void
  /** 仅在从条款单独打开核页时显示返回审阅。 */
  onClose?: () => void
}): React.JSX.Element {
  const [engine, setEngine] = useState<Engine>('word')
  const [images, setImages] = useState<Page[]>([])
  const [error, setError] = useState(false)
  const [actual, setActual] = useState(false)
  const [reason, setReason] = useState<string>()
  const [page, setPage] = useState(1)
  const [copied, setCopied] = useState(false)
  const scroller = useRef<HTMLDivElement>(null)
  const active = useRef<AbortController>()
  const copiedTimer = useRef<ReturnType<typeof setTimeout>>()
  const jumped = useRef<string>()
  const kind = props.variant === 'draft' ? 'draft-reviewed' : props.variant
  const link = props.client.downloadUrl(props.sessionId, kind, props.draftId)
  const cacheKey = `${props.sessionId}|${kind}|${props.draftId ?? ''}|${props.version}`

  const request = (target: Engine): void => {
    active.current?.abort()
    const controller = new AbortController()
    active.current = controller
    setEngine(target)
    setError(false)
    setReason(undefined)
    setCopied(false)
    jumped.current = undefined
    const hit = cachedPages(cacheKey, target)
    if (hit !== undefined) {
      setImages(hit)
      setPage(1)
      return
    }
    setImages([])
    setPage(1)
    const url = new URL(link)
    url.pathname = WORKBENCH_PAGES_PATH
    url.searchParams.set('engine', target)
    url.searchParams.set('version', props.version)
    void fetch(url, { method: 'POST', headers: { 'x-contract-preview': '1' }, signal: controller.signal })
      .then(async result => {
        if (!result.ok) {
          const { code } = await result.json()
          if (!controller.signal.aborted && code) setReason(String(code))
          throw new Error()
        }
        const body = await result.json()
        if (body.engine !== target || !body.pages?.length) throw new Error()
        rememberPages(cacheKey, target, body.pages)
        if (!controller.signal.aborted) setImages(body.pages)
      }).catch(() => { if (!controller.signal.aborted) setError(true) })
  }
  useEffect(() => {
    const timer = setTimeout(() => request('word'), 0)
    return () => {
      clearTimeout(timer)
      active.current?.abort()
      if (copiedTimer.current !== undefined) clearTimeout(copiedTimer.current)
    }
  }, [link])

  const jump = (target: number): void => {
    const root = scroller.current
    const node = root?.querySelector<HTMLElement>(`[data-layout-page="${target}"]`)
    if (!root || !node) return
    setPage(target)
    const delta = node.getBoundingClientRect().top - root.getBoundingClientRect().top
    root.scrollTo({ top: root.scrollTop + delta - 12, behavior: 'smooth' })
  }
  const targetPage = printedPage(images, props.location?.quote)
  useEffect(() => {
    if (!images.length || targetPage === undefined) return
    const key = `${props.location?.key}:${targetPage}`
    if (jumped.current === key) return
    jumped.current = key
    jump(targetPage)
  }, [props.location?.key, targetPage, images])
  const track = (): void => {
    const root = scroller.current
    if (!root) return
    const top = root.getBoundingClientRect().top
    let current = 1
    root.querySelectorAll<HTMLElement>('[data-layout-page]').forEach(node => {
      if (node.getBoundingClientRect().top - top <= 48) current = Number(node.dataset.layoutPage)
    })
    setPage(current)
  }
  const copy = async (): Promise<void> => {
    const text = images[page - 1]?.text ?? ''
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      if (copiedTimer.current !== undefined) clearTimeout(copiedTimer.current)
      copiedTimer.current = setTimeout(() => setCopied(false), 1500)
    } catch { setCopied(false) }
  }

  const loading = images.length === 0 && !error
  return <div className="ccp-layout-pages">
    <div className="ccp-page-tools">
      {props.onClose ? <button type="button" className="ccp-sub" onClick={props.onClose}>{t('pages.back')}</button> : null}
      <strong>{engines[engine]}</strong>
      {engine === 'writer'
        ? <button type="button" className="ccp-sub" disabled={loading} title={t('pages.open')} onClick={() => request('word')}>{t('pages.useWord')}</button>
        : <button type="button" className="ccp-sub" disabled={loading} onClick={() => request('writer')}>{t('pages.useWriter')}</button>}
      {images.length > 0 ? <>
        <span className="ccp-dim">{t('pages.of', { page, total: images.length })}</span>
        <select value={page} aria-label={t('pages.page')} onChange={e => jump(Number(e.target.value))}>
          {images.map((_, i) => <option value={i + 1} key={i}>{i + 1} / {images.length}</option>)}
        </select>
        <button type="button" className="ccp-sub" aria-pressed={actual} onClick={() => setActual(value => !value)}>
          {actual ? t('pages.fit') : t('pages.zoom')}
        </button>
        <button type="button" className="ccp-sub" onClick={() => { void copy() }}>
          {copied ? t('pages.copied') : t('pages.copyPage')}
        </button>
      </> : null}
      {props.onFlow ? <button type="button" className="ccp-sub" onClick={props.onFlow}>{t('pages.flow')}</button> : null}
      <a href={link} download>{t('doc.downloadWord')}</a>
    </div>
    {loading && <p role="status">{t('pages.loading')}</p>}
    {error && <div role="alert"><p>{engine === 'word'
      ? t('pages.checkWord')
      : t('pages.checkWriter')}</p>
      {reason && <p>{reason === '-1743' ? (t('pages.denied')) : reason === 'timeout' ? (t('pages.timeout')) : 'Word · ' + reason}</p>}
      <p>{t('pages.limit')}</p>
      <button type="button" className="ccp-sub" onClick={() => request(engine)}>{t('pages.retry')}</button>
      {props.onFlow ? <button type="button" className="ccp-sub" onClick={props.onFlow}>{t('pages.flow')}</button> : null}
    </div>}
    {images.length > 0 ? <div className="ccp-pages-scroll" ref={scroller} onScroll={track}>
      {images.map((item, i) => <img
        key={i}
        data-layout-page={i + 1}
        alt={`${t('pages.page')} ${i + 1}`}
        loading={i > 1 ? 'lazy' : 'eager'}
        style={{ width: actual ? '1100px' : '100%', maxWidth: actual ? 'none' : '920px' }}
        src={'data:image/jpeg;base64,' + item.image}
      />)}
    </div> : null}
  </div>
}
