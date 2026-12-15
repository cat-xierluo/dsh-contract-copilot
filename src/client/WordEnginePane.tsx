import React, { useEffect, useRef, useState } from 'react'
import type { DocxCommentCardRenderProps } from '@extend-ai/react-docx/vanilla'
import type { DocComment } from '../workbench-protocol.ts'
import { compactCommentMarks, resolveEngineLocation, type EngineTarget, type LocateResult } from './review-location.ts'
import { indexEngineParagraphs, type EngineParagraph } from './word-engine-anchors.ts'
import { browserLocale, createTranslator } from './locale.ts'
import { loadWordEngine, type WordEngine, type WordEngineController, type WordEngineOptions, type WordEngineViewer } from './word-engine.ts'

const t = createTranslator(browserLocale())
// The medium two-column layout has about 600px after the record drawer closes.
// Keep the native comment margin there; narrower panes use the review panel.
export const GUTTER_MIN_WIDTH = 600
const MAX_PREVIEW_BYTES = 16 * 1024 * 1024
const pageSelector = '[data-docx-page-wrapper][data-docx-page-index]'
const bodySelector = '[data-docx-page-body]'
// A table cell paragraph is a paragraph host too, but the engine marks it with
// data-docx-table-cell-paragraph-host instead of data-docx-paragraph-host.
const paragraphSelector = `${bodySelector} [data-docx-paragraph-host][data-docx-source-id], `
  + `${bodySelector} [data-docx-table-cell-paragraph-host][data-docx-source-id]`
const nativeCommentSelector = '[data-docx-comment-id]'
const MARK_SIZE = 20
const MARK_GAP = 3
const enginePaneWidth = (root: HTMLElement): number => root.getBoundingClientRect().width

type Navigation = { key: string; target: EngineTarget }
type Loaded = {
  engine: WordEngine
  model: WordEngineController['model']
  paragraphs: EngineParagraph[]
}
type Request = { key: string; page?: number; block?: string; hint?: number }
type CommentMarks = { blockId: string; ids: string[]; top: number; left: number }
type MarkBox = { top: number; left: number; width: number }

export function WordEnginePane(props: {
  url: string
  visible: boolean
  fitWidth: boolean
  location?: Navigation
  onLocateResult: (location: Navigation, result: LocateResult) => void
  onSelectComment: (id: string) => void
  comments: readonly DocComment[]
  findings?: readonly Record<string, unknown>[]
  scrollRef: React.MutableRefObject<HTMLDivElement | null>
  savedScrollTop?: number
  onScrollPosition: (top: number) => void
  onGutterChange: (shown: boolean) => void
  selectedCommentId?: string
  children?: React.ReactNode
}): React.JSX.Element {
  const { scrollRef, url, visible, fitWidth, location, savedScrollTop } = props
  const [attempt, setAttempt] = useState(0)
  const [failure, setFailure] = useState<'load' | 'document' | 'size'>()
  const [loaded, setLoaded] = useState<Loaded>()
  const [size, setSize] = useState({ current: 1, total: 0 })
  const [wide, setWide] = useState(false)
  const [search, setSearch] = useState('')
  const [searchStep, setSearchStep] = useState<{ term: string; index: number; base?: string; seq: number }>()
  const [jump, setJump] = useState<{ page: number; base?: string; seq: number }>()
  const [pageInput, setPageInput] = useState('')
  const viewer = useRef<WordEngineViewer>()
  const probing = useRef(false)
  const latest = useRef(props)
  latest.current = props
  const gutter = wide && props.comments.length > 0
  const requestedScroll = useRef(savedScrollTop)

  useEffect(() => {
    const root = scrollRef.current
    if (!root) return
    const update = (): void => {
      const width = enginePaneWidth(root)
      if (width) setWide(width >= GUTTER_MIN_WIDTH)
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(root)
    return () => observer.disconnect()
  }, [scrollRef])

  useEffect(() => { latest.current.onGutterChange(gutter) }, [gutter])

  useEffect(() => {
    const root = scrollRef.current
    if (!root) return
    const abort = new AbortController()
    let current: WordEngineViewer | undefined
    let unsubscribe: (() => void) | undefined
    let model: WordEngineController['model'] | undefined
    requestedScroll.current = latest.current.savedScrollTop
    setLoaded(undefined)
    setFailure(undefined)
    setSize({ current: 1, total: 0 })
    setSearchStep(undefined)
    setJump(undefined)
    void (async () => {
      let file: ArrayBuffer
      let engine: WordEngine
      try {
        const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(30000)])
        const [module, response] = await Promise.all([loadWordEngine(), fetch(url, { signal })])
        if (!response.ok) throw new Error(`DOCX ${response.status}`)
        if (Number(response.headers.get('content-length')) > MAX_PREVIEW_BYTES) {
          await response.body?.cancel()
          if (!abort.signal.aborted) setFailure('size')
          return
        }
        file = await response.arrayBuffer()
        if (file.byteLength > MAX_PREVIEW_BYTES) {
          if (!abort.signal.aborted) setFailure('size')
          return
        }
        engine = module
      } catch {
        if (!abort.signal.aborted) setFailure('load')
        return
      }
      if (abort.signal.aborted) return
      try {
        const options: WordEngineOptions = {
          file, mode: 'read-only', useWorker: false, showTrackedChanges: true, revisionDisplay: 'inline',
          renderTrackedChangeCard: () => null,
          showComments: enginePaneWidth(root) >= GUTTER_MIN_WIDTH && latest.current.comments.length > 0,
          zoom: latest.current.fitWidth ? 'fit-width' : 100,
          pageVirtualization: { enabled: true, scrollElement: root, overscan: 2 },
          renderCommentCard: card => renderCommentCard(card, latest.current.comments, latest.current.selectedCommentId, id => latest.current.onSelectComment(id)),
        }
        current = engine.createDocxViewer(root, options)
        viewer.current = current
        unsubscribe = current.subscribe(controller => {
          if (abort.signal.aborted) return
          if (controller.error) { setFailure('document'); return }
          if (controller.isLoading || !controller.hasDocument) return
          if (controller.model !== model) {
            try {
              model = controller.model
              setLoaded({ engine, model, paragraphs: indexEngineParagraphs(model) })
            } catch { setFailure('document'); return }
          }
          setSize(previous => previous.current === controller.currentPage && previous.total === controller.totalPages
            ? previous : { current: controller.currentPage, total: controller.totalPages })
        })
      } catch {
        if (!abort.signal.aborted) setFailure('document')
      }
    })()
    return () => {
      abort.abort()
      unsubscribe?.()
      if (viewer.current === current) viewer.current = undefined
      current?.destroy()
    }
  }, [url, attempt, scrollRef])

  // Selection expands the engine-owned card in place; it does not rebuild the
  // document or change pagination.
  useEffect(() => {
    const root = scrollRef.current
    if (!root || !loaded) return
    for (const card of root.querySelectorAll<HTMLElement>('[data-review-comment-card]')) {
      const id = card.dataset.reviewCommentCard
      const selected = id !== undefined && id === props.selectedCommentId
      const body = card.lastElementChild
      if (!body) continue
      const text = selected ? props.comments.find(comment => comment.id === id)?.text : card.dataset.reviewCommentSnippet
      if (text !== undefined && body.textContent !== text) body.textContent = text
      card.dataset.selected = String(selected)
      card.setAttribute('aria-pressed', String(selected))
    }
  }, [loaded, props.selectedCommentId, props.comments, scrollRef])

  const [marks, setMarks] = useState<CommentMarks[]>([])
  useEffect(() => {
    const root = scrollRef.current
    if (!root || !loaded || !visible || failure) { setMarks([]); return }
    const targets = compactCommentMarks(loaded.engine.resolveDocxCommentLinks(loaded.model), props.comments)
    if (!targets.size) { setMarks([]); return }
    let alive = true
    let frame = 0
    const schedule = (): void => {
      if (!alive || frame) return
      frame = requestAnimationFrame(() => {
        frame = 0
        if (!alive) return
        const next = visibleCommentMarks(root, targets)
        setMarks(previous => JSON.stringify(previous) === JSON.stringify(next) ? previous : next)
      })
    }
    const observer = new MutationObserver(schedule)
    observer.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['style', 'data-docx-comment-id', 'data-docx-comment-ids'] })
    const resize = new ResizeObserver(schedule)
    resize.observe(root)
    root.addEventListener('scroll', schedule, { passive: true })
    schedule()
    return () => {
      alive = false
      observer.disconnect()
      resize.disconnect()
      root.removeEventListener('scroll', schedule)
      cancelAnimationFrame(frame)
    }
  }, [loaded, scrollRef, props.comments, visible, failure])

  const flash = useRef<{ node: HTMLElement; timer: number }>()
  useEffect(() => () => { if (flash.current) window.clearTimeout(flash.current.timer) }, [])
  const lastLocation = useRef<{ model: Loaded; handled: string }>()
  const searchHits = searchStep && searchStep.base === location?.key && loaded
    ? loaded.paragraphs.filter(paragraph => paragraph.blockId && paragraph.after.includes(searchStep.term))
    : []
  const searchTarget = searchStep && searchHits.length ? searchHits[searchStep.index % searchHits.length] : undefined
  const pageJump = jump && jump.base === location?.key ? jump : undefined
  // Whether the navigation effect will set the scroll position in this commit. It
  // runs after the zoom effect, so the zoom correction must not race it.
  const navigationPending = Boolean(searchTarget || pageJump || (location && lastLocation.current?.handled !== location.key)
    || (loaded && lastLocation.current?.model !== loaded))

  const zoomFix = useRef<{ previous: number; top: number }>()
  const wasVisible = useRef(visible)
  useEffect(() => {
    const root = scrollRef.current
    const current = viewer.current
    if (!root || !current || !loaded) return
    const previous = root.querySelector('[data-docx-resolved-zoom]')?.getAttribute('data-docx-resolved-zoom')
    // A hidden pane reports scrollTop 0; keep the last saved reading position instead.
    const top = root.clientHeight ? root.scrollTop : latest.current.savedScrollTop ?? root.scrollTop
    current.setOptions({ showComments: gutter, zoom: fitWidth ? 'fit-width' : 100 })
    if (!previous) { wasVisible.current = visible; return }
    if (!visible) { zoomFix.current = { previous: Number(previous), top }; wasVisible.current = false; return }
    const resumed = !wasVisible.current
    wasVisible.current = true
    const fix = resumed && !navigationPending ? zoomFix.current : undefined
    zoomFix.current = undefined
    const basis = fix ?? { previous: Number(previous), top }
    return afterPaint(() => {
      const next = Number(root.querySelector('[data-docx-resolved-zoom]')?.getAttribute('data-docx-resolved-zoom'))
      if (next && root.clientHeight && (fix || root.scrollTop === top)) root.scrollTop = basis.top * next / basis.previous
    })
  }, [loaded, fitWidth, gutter, scrollRef, visible, navigationPending])

  useEffect(() => {
    if (!visible || !loaded || !scrollRef.current || failure) return
    const root = scrollRef.current
    const current = viewer.current
    if (!current) return
    const restoreTop = lastLocation.current?.model !== loaded ? requestedScroll.current : undefined
    const restore = restoreTop !== undefined && !searchTarget && !pageJump
    const resolution = location && resolveEngineLocation(loaded.paragraphs, loaded.engine.resolveDocxCommentLinks(loaded.model), location.target, latest.current)
    const paragraphIndex = resolution && 'paragraph' in resolution
      ? loaded.paragraphs.findIndex(item => item.blockId === resolution.paragraph.blockId) : -1
    // The paragraph's order in the model is a cheap estimate of its offset. The
    // exact page is still resolved from the rendered DOM, but the estimate keeps
    // a routine locate from walking the whole contract first.
    const hint = pageJump ? (pageJump.page - 1) / Math.max(1, current.getController()?.totalPages ?? 1)
      : paragraphIndex >= 0 ? paragraphIndex / Math.max(1, loaded.paragraphs.length) : undefined
    const request: Request | undefined = searchTarget ? { key: `search:${searchStep?.term}:${searchStep?.seq}`, block: searchTarget.blockId }
      : pageJump ? { key: `page:${pageJump.page}:${pageJump.seq}`, page: pageJump.page - 1, hint }
        : location && { key: location.key, block: resolution && 'paragraph' in resolution ? resolution.paragraph.blockId : undefined, hint }
    const key = restore ? `restore:${request?.key ?? ''}` : request?.key
    if (!key || (lastLocation.current?.model === loaded && lastLocation.current.handled === key)) return
    const abort = new AbortController()
    const navigate = async (): Promise<void> => {
      const ready = await waitFor(root, () => {
        const page = root.querySelector<HTMLElement>(pageSelector)
        return root.clientHeight && page && getComputedStyle(page).visibility !== 'hidden' ? page : undefined
      }, abort.signal, 4000)
      if (abort.signal.aborted || viewer.current !== current) return
      lastLocation.current = { model: loaded, handled: restore ? request?.key ?? key : key }
      if (!ready) {
        if (location && !searchTarget && !pageJump) latest.current.onLocateResult(location, { status: 'missing' })
        return
      }
      if (flash.current) {
        window.clearTimeout(flash.current.timer)
        flash.current.node.removeAttribute('data-cc-flash')
        flash.current = undefined
      }
      if (restore) { root.scrollTop = restoreTop; return }
      const element = request && await locateRenderedBlock(root, current, request, abort.signal, probing)
      if (abort.signal.aborted || viewer.current !== current) return
      if (element && request?.block) {
        element.dataset.ccFlash = 'true'
        const timer = window.setTimeout(() => element.removeAttribute('data-cc-flash'), 1800)
        flash.current = { node: element, timer }
      }
      if (location && !searchTarget && !pageJump && resolution) {
        const result = 'paragraph' in resolution
          ? element ? { status: 'found', linkedFinding: resolution.linkedFinding } as const : { status: 'missing' } as const
          : resolution
        latest.current.onLocateResult(location, result)
      }
    }
    void navigate().catch(() => {
      if (!abort.signal.aborted && viewer.current === current && location && !searchTarget && !pageJump) {
        latest.current.onLocateResult(location, { status: 'missing' })
      }
    })
    return () => abort.abort()
  }, [failure, loaded, location?.key, pageJump, scrollRef, searchTarget, searchStep?.seq, visible])

  const submitFind = (): void => {
    const term = search.normalize('NFC').replace(/\s+/gu, ' ').trim()
    setJump(undefined)
    setSearchStep(previous => term ? {
      term, index: previous?.term === term && previous.base === location?.key ? previous.index + 1 : 0,
      base: location?.key, seq: (previous?.seq ?? 0) + 1,
    } : undefined)
  }
  const submitPage = (): void => {
    const page = Number(pageInput)
    if (!Number.isInteger(page) || page < 1 || page > size.total) return
    setSearchStep(undefined)
    setJump(previous => ({ page, base: location?.key, seq: (previous?.seq ?? 0) + 1 }))
    setPageInput('')
  }

  return <div className="ccp-engine-reader" data-engine-wide={wide} data-engine-gutter={gutter}>
    {props.children}
    {loaded && !failure ? <div className="ccp-engine-tools">
      <form role="search" onSubmit={event => { event.preventDefault(); submitFind() }}>
        <input type="search" aria-label={t('engine.find')} placeholder={t('engine.find')} value={search}
          onChange={event => { setSearch(event.currentTarget.value); setSearchStep(undefined) }} />
        <button type="submit" className="ccp-sub" disabled={!search.trim()}>{t('engine.findNext')}</button>
        {searchStep?.base === location?.key && searchStep ? <span role="status" data-review-search-status="" data-match-count={searchHits.length}>
          {searchHits.length > 0 ? t('engine.findCount', { current: searchStep.index % searchHits.length + 1, total: searchHits.length }) : t('engine.findMissing')}
        </span> : null}
      </form>
      <form onSubmit={event => { event.preventDefault(); submitPage() }}>
        <label>
          {t('engine.page')}
          <input type="number" min={1} max={size.total || 1} aria-label={t('engine.page')} placeholder={String(size.current)}
            value={pageInput} onChange={event => setPageInput(event.currentTarget.value)} />
        </label>
        <span data-review-page-count={size.total}>/ {size.total}</span>
        <button type="submit" className="ccp-sub" disabled={!pageInput}>{t('engine.go')}</button>
      </form>
    </div> : null}
    {failure ? <div role="alert" data-review-engine-failure="">
      <strong>{t('engine.failed')}</strong>
      <p>{t(failure === 'size' ? 'engine.tooLarge' : failure === 'load' ? 'engine.loadFailed' : 'engine.parseFailed')}</p>
      <button type="button" className="ccp-btn" onClick={() => setAttempt(value => value + 1)}>{t('engine.retry')}</button>
    </div> : !loaded ? <p className="ccp-engine-status" role="status">{t('engine.loading')}</p> : null}
    <div className="ccp-engine-viewport" hidden={Boolean(failure)}>
      <div ref={scrollRef} data-review-word-engine="" data-review-scroll="" tabIndex={-1}
        onScroll={event => {
          if (!probing.current && event.currentTarget.clientHeight) props.onScrollPosition(event.currentTarget.scrollTop)
        }}
        onClick={event => {
          if (window.getSelection()?.toString()) return
          const element = event.target instanceof Element ? event.target.closest('[data-docx-comment-id]') : null
          const id = element?.getAttribute('data-docx-comment-id')
          if (id && element?.closest(bodySelector)) props.onSelectComment(id)
        }} />
      <div className="ccp-comment-mark-layer" data-cc-comment-layer="">
        {marks.map(mark => <div className="ccp-comment-mark-group" key={mark.blockId} style={{ top: mark.top, left: mark.left }}>
          {mark.ids.map(id => {
            const index = props.comments.findIndex(comment => comment.id === id)
            if (index < 0) return null
            return <button type="button" className="ccp-comment-mark" key={id} data-cc-comment-mark={id}
              aria-label={t('engine.commentMark', { index: index + 1 })} onClick={() => props.onSelectComment(id)}>{index + 1}</button>
          })}
        </div>)}
      </div>
    </div>
  </div>
}

/** Read the visible fragments once. Buttons live outside the measured document tree. */
function visibleCommentMarks(root: HTMLElement, targets: Map<string, string[]>): CommentMarks[] {
  const viewport = root.getBoundingClientRect()
  if (!root.clientHeight || !root.clientWidth) return []
  const fragments = new Map<string, { top: number; right: number; paperRight: number; native: Set<string> }>()
  for (const host of root.querySelectorAll<HTMLElement>(paragraphSelector)) {
    const blockId = host.dataset.docxSourceId
    if (!blockId || !targets.has(blockId)) continue
    const paper = host.closest('[data-docx-page-surface]')?.getBoundingClientRect()
    if (!paper || !host.getClientRects().length) continue
    const rect = host.getBoundingClientRect()
    const top = Math.max(rect.top, paper.top, viewport.top)
    const bottom = Math.min(rect.bottom, paper.bottom, viewport.top + root.clientHeight)
    if (bottom - top < 4) continue
    let fragment = fragments.get(blockId)
    if (!fragment) {
      fragment = { top: top - viewport.top, right: rect.right - viewport.left, paperRight: paper.right - viewport.left, native: new Set() }
      fragments.set(blockId, fragment)
    }
    for (const node of host.querySelectorAll<HTMLElement>(nativeCommentSelector)) {
      // A shared range has no individual click target. Offer a separate button for each note.
      if (node.dataset.docxCommentId && node.getClientRects().length) fragment.native.add(node.dataset.docxCommentId)
    }
  }
  const result: CommentMarks[] = []
  const boxes: MarkBox[] = []
  for (const [blockId, fragment] of [...fragments].sort((a, b) => a[1].top - b[1].top)) {
    const ids = targets.get(blockId)!.filter(id => !fragment.native.has(id))
    if (!ids.length) continue
    const width = Math.min(root.clientWidth, ids.length * (MARK_SIZE + MARK_GAP) - MARK_GAP)
    const left = Math.max(0, Math.min(fragment.right + MARK_GAP, fragment.paperRight - width - MARK_GAP, root.clientWidth - width))
    const box = placeCommentMark({ left: Math.round(left), width, top: Math.round(fragment.top) }, boxes, root.clientHeight)
    if (!box) continue
    boxes.push(box)
    result.push({ blockId, ids, top: box.top, left: box.left })
  }
  return result
}

/** Find the nearest free vertical slot for groups that share the same paper margin. */
export function placeCommentMark(box: MarkBox, placed: readonly MarkBox[], height: number): MarkBox | undefined {
  const maxTop = height - MARK_SIZE
  if (maxTop < 0) return undefined
  const preferred = Math.max(0, Math.min(box.top, maxTop))
  const neighbors = placed.filter(other => box.left < other.left + other.width + MARK_GAP
    && box.left + box.width + MARK_GAP > other.left)
  const distance = MARK_SIZE + MARK_GAP
  const options = [preferred, ...neighbors.flatMap(other => [other.top - distance, other.top + distance])]
    .filter(top => top >= 0 && top <= maxTop && neighbors.every(other => Math.abs(top - other.top) >= distance))
    .sort((a, b) => Math.abs(a - preferred) - Math.abs(b - preferred))
  return options.length ? { ...box, top: options[0] } : undefined
}

function afterPaint(callback: () => void): () => void {
  let frame = requestAnimationFrame(() => { frame = requestAnimationFrame(callback) })
  return () => cancelAnimationFrame(frame)
}

function waitFor(root: HTMLElement, read: () => HTMLElement | undefined, signal: AbortSignal, timeout: number): Promise<HTMLElement | undefined> {
  return new Promise(resolve => {
    const stop = (element?: HTMLElement): void => {
      observer.disconnect()
      cancel()
      window.clearTimeout(timer)
      signal.removeEventListener('abort', abort)
      resolve(element)
    }
    const probe = (): void => { const element = read(); if (element) stop(element) }
    const abort = (): void => stop()
    const observer = new MutationObserver(probe)
    const cancel = afterPaint(probe)
    const timer = window.setTimeout(abort, timeout)
    observer.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['style', 'data-docx-page-index'] })
    if (signal.aborted) stop()
    else signal.addEventListener('abort', abort, { once: true })
  })
}

async function locateRenderedBlock(root: HTMLElement, viewer: WordEngineViewer, request: Request, signal: AbortSignal,
  probing: { current: boolean }): Promise<HTMLElement | undefined> {
  if (!request.block && request.page === undefined) return undefined
  const selector = request.page !== undefined ? `${pageSelector}[data-docx-page-index="${request.page}"]`
    : `${bodySelector} [data-docx-paragraph-host][data-docx-source-id="${CSS.escape(request.block!)}"], `
      + `${bodySelector} [data-docx-table-cell-paragraph-host][data-docx-source-id="${CSS.escape(request.block!)}"]`
  const find = (): HTMLElement | undefined => {
    return [...root.querySelectorAll<HTMLElement>(selector)].find(element => element.getClientRects().length > 0
      && getComputedStyle(element).visibility !== 'hidden')
  }
  const scroll = (element: HTMLElement): void => {
    const bounds = root.getBoundingClientRect()
    const rect = element.getBoundingClientRect()
    root.scrollTop += rect.top - bounds.top - (request.page === undefined ? Math.max(12, (bounds.height - rect.height) / 3) : 0)
    if (rect.left < bounds.left) root.scrollLeft += rect.left - bounds.left
  }
  const mounted = find()
  if (mounted) { scroll(mounted); return mounted }
  // A freshly mounted viewer reports the model before its first layout pass;
  // totalPages is 0 until then, which would make every estimate wrong.
  let limit = viewer.getController()?.totalPages ?? 0
  if (limit === 0) {
    await waitFor(root, () => (viewer.getController()?.totalPages ?? 0) > 0 ? root : undefined, signal, 4000)
    if (signal.aborted) return undefined
    limit = viewer.getController()?.totalPages ?? 0
  }
  // Try the estimated offset once. A hit here is the common case: the page is
  // mounted within the overscan window and no scan is needed.
  if (request.hint !== undefined && Number.isFinite(request.hint)) {
    probing.current = true
    try {
      root.scrollTop = Math.max(0, Math.min(root.scrollHeight, request.hint * root.scrollHeight - root.clientHeight / 2))
      await waitFor(root, find, signal, 320)
    } finally { probing.current = false }
    if (signal.aborted) return undefined
    const estimated = find()
    if (estimated) { scroll(estimated); return estimated }
  }
  // Probe positions are not reading positions: an interrupted scan must not
  // leave a half-way offset saved for the next visit.
  const started = performance.now()
  probing.current = true
  let found: HTMLElement | undefined
  try {
    found = request.page !== undefined
      ? await mountPage(root, request.page, limit, signal, started)
      : await walkToBlock(root, find, limit, signal, started)
  } finally {
    probing.current = false
  }
  if (!found || signal.aborted) return undefined
  scroll(found)
  // Only report a block that is still rendered after the neighbors mount, so the
  // flash never lands on a detached node.
  const settled = await waitFor(root, find, signal, 1000)
  if (!settled) return undefined
  if (settled !== found) scroll(settled)
  return settled
}

/** The reported height covers only the mounted window and shrinks again when
 *  pages unmount, so neither a pixel offset nor a bisecting bound describes the
 *  document. Extend the window to the last page once, then walk upwards page by
 *  page: the window follows the scroll position, so every page is reachable. */
async function scanFromEnd<T>(root: HTMLElement, totalPages: number, accept: () => T | undefined,
  signal: AbortSignal, started: number): Promise<T | undefined> {
  const mounted = accept()
  if (mounted) return mounted
  await reachDocumentEnd(root, signal, started)
  if (signal.aborted) return undefined
  // totalPages is still 1 on the first controller callback, so a step derived
  // from it covers the whole document and the scan stops after one probe.
  const pageHeight = Math.max(200, Math.round(measurePagePitch(root) ?? root.scrollHeight / Math.max(1, totalPages)))
  const steps = Math.min(400, Math.max(totalPages + 2, Math.ceil(root.scrollHeight / pageHeight) + 2))
  for (let step = 0; step <= steps; step += 1) {
    if (signal.aborted || performance.now() - started > 25000) return undefined
    const found = accept()
    if (found) return found
    if (root.scrollTop <= 0) break
    root.scrollTop = Math.max(0, root.scrollTop - pageHeight)
    await waitFor(root, () => (accept() ? root : undefined), signal, 140)
  }
  return accept()
}

/** Median distance between two mounted page wrappers, in scroll pixels. */
function measurePagePitch(root: HTMLElement): number | undefined {
  const tops = [...root.querySelectorAll(pageSelector)]
    .map(node => node.getBoundingClientRect().top + root.scrollTop)
    .sort((left, right) => left - right)
  const gaps = []
  for (let index = 1; index < tops.length; index += 1) gaps.push(tops[index] - tops[index - 1])
  if (!gaps.length) return undefined
  gaps.sort((left, right) => left - right)
  return gaps[Math.floor(gaps.length / 2)]
}

async function walkToBlock(root: HTMLElement, find: () => HTMLElement | undefined, totalPages: number,
  signal: AbortSignal, started: number): Promise<HTMLElement | undefined> {
  return scanFromEnd(root, totalPages, find, signal, started)
}

async function mountPage(root: HTMLElement, page: number, totalPages: number, signal: AbortSignal, started: number): Promise<HTMLElement | undefined> {
  const target = (): HTMLElement | undefined => root.querySelector<HTMLElement>(`${pageSelector}[data-docx-page-index="${page}"]`) ?? undefined
  return scanFromEnd(root, totalPages, target, signal, started)
}

/** Scroll to the end until the highest mounted page stops advancing. Each pass
 *  waits for the mounted set to change, otherwise a stale index is read as the
 *  new position and the scan stops in the first screen. */
async function reachDocumentEnd(root: HTMLElement, signal: AbortSignal, started: number): Promise<void> {
  const highest = () => {
    const indices = [...root.querySelectorAll(pageSelector)].map(node => Number(node.getAttribute('data-docx-page-index')))
    return indices.length ? Math.max(...indices) : -1
  }
  let previous = highest()
  for (let pass = 0; pass < 40; pass += 1) {
    if (signal.aborted || performance.now() - started > 20000) return
    root.scrollTop = root.scrollHeight
    await waitFor(root, () => (highest() !== previous ? root : undefined), signal, 450)
    const next = highest()
    if (next <= previous) return
    previous = next
  }
}

function renderCommentCard(card: DocxCommentCardRenderProps, comments: readonly DocComment[],
  selectedCommentId: string | undefined, activate: (id: string) => void): HTMLElement {
  const element = document.createElement('button')
  const id = String(card.comment.commentId)
  const selected = selectedCommentId === id
  element.type = 'button'
  element.dataset.reviewCommentCard = id
  element.dataset.reviewCommentSnippet = card.snippet
  element.dataset.selected = String(selected)
  element.setAttribute('aria-pressed', String(selected))
  element.className = 'ccp-engine-note'
  for (const [property, value] of Object.entries(card.style)) {
    element.style.setProperty(property.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`),
      typeof value === 'number' && property !== 'opacity' ? `${value}px` : String(value))
  }
  const author = document.createElement('strong')
  author.textContent = card.comment.author || t('engine.comment')
  const body = document.createElement('span')
  body.textContent = selected ? comments.find(comment => comment.id === id)?.text ?? card.snippet : card.snippet
  element.append(author, body)
  element.addEventListener('click', () => activate(id))
  return element
}
