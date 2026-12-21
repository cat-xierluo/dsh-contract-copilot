import React, { useEffect, useRef, useState } from 'react'
import type { DocComment } from '../workbench-protocol.ts'
import { compactCommentMarks, resolveEngineLocation, type EngineTarget, type LocateResult } from './review-location.ts'
import { indexEngineParagraphs, type EngineParagraph } from './word-engine-anchors.ts'
import { browserLocale, createTranslator } from './locale.ts'
import { loadWordEngine, type WordEngine, type WordEngineController, type WordEngineOptions, type WordEngineViewer } from './word-engine.ts'

const t = createTranslator(browserLocale())
export type WordZoom = 'auto' | 'fit-width' | number

export function resolvePaperZoom(zoom: WordZoom, width: number, sheetWidth = 0): 'fit-width' | number {
  if (typeof zoom === 'number') return zoom
  // Keep type readable on a small screen. Pan the paper inside the reader,
  // leaving "fit width" available when the entire sheet is the priority.
  if (zoom === 'auto' && width > 0 && width < 550) return Math.max(65, Math.min(69, Math.floor((width - 12) / 6.06)))
  if (!(sheetWidth > 0 && width > 0)) return 'fit-width'
  // Use the actual unscaled sheet width. Passing a live "fit-width" to
  // the engine while a pane is hidden can briefly shrink the whole document
  // to its minimum zoom and irreversibly clamp scrollTop.
  return Math.min(200, Math.max(zoom === 'auto' ? 65 : 10, Math.floor(width * 10000 / sheetWidth) / 100))
}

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

const paperFrame = (root: HTMLElement) => ({
  width: root.clientWidth, height: root.clientHeight, extent: root.scrollHeight,
  scale: Number(root.querySelector('[data-docx-resolved-zoom]')?.getAttribute('data-docx-resolved-zoom')),
  top: root.scrollTop, left: root.scrollLeft,
})
type PaperFrame = ReturnType<typeof paperFrame>

// A scrollbar, accessibility action or scrollTo() may not send a wheel or
// pointer event. Only treat movement as a layout correction if geometry changed.
export function movedWithinPaper(before: PaperFrame, after: PaperFrame): boolean {
  return before.width === after.width && before.height === after.height
    && before.scale === after.scale && before.extent === after.extent
    && (Math.abs(before.top - after.top) > 1 || Math.abs(before.left - after.left) > 1)
}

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
  zoom: WordZoom
  onZoom: (level: WordZoom) => void
  onCommentOrder: (order: string[]) => void
  location?: Navigation
  onLocateResult: (location: Navigation, result: LocateResult) => void
  onSelectComment: (id: string) => void
  comments: readonly DocComment[]
  findings?: readonly Record<string, unknown>[]
  scrollRef: React.MutableRefObject<HTMLDivElement | null>
  savedScrollTop?: number
  onScrollPosition: (top: number) => void
  selectedCommentId?: string
  children?: React.ReactNode
}): React.JSX.Element {
  const { scrollRef, url, visible, location, savedScrollTop } = props
  const [paperWidth, setPaperWidth] = useState(0)
  const [sheetWidth, setSheetWidth] = useState(0)
  const [resolvedZoom, setResolvedZoom] = useState(100)
  const zoom = resolvePaperZoom(props.zoom, paperWidth, sheetWidth)
  const [findOpen, setFindOpen] = useState(false)
  const searchButton = useRef<HTMLButtonElement>(null)
  const [displayedPage, setDisplayedPage] = useState(1)
  const [attempt, setAttempt] = useState(0)
  const [failure, setFailure] = useState<'load' | 'document' | 'size'>()
  const [loaded, setLoaded] = useState<Loaded>()
  const [size, setSize] = useState({ current: 1, total: 0 })
  const [search, setSearch] = useState('')
  const [searchStep, setSearchStep] = useState<{ term: string; index: number; base?: string; seq: number }>()
  const [jump, setJump] = useState<{ page: number; base?: string; seq: number }>()
  const [pageInput, setPageInput] = useState('')
  const viewer = useRef<WordEngineViewer>()
  const probing = useRef(false)
  const latest = useRef(props)
  latest.current = props
  const requestedScroll = useRef(savedScrollTop)

  useEffect(() => {
    const root = scrollRef.current
    if (!root) return
    let timer: number | undefined
    let widthSeen = 0
    const update = (): void => {
      const usable = root.clientWidth
      if (!usable || usable === widthSeen) return
      window.clearTimeout(timer)
      if (!widthSeen) setPaperWidth(usable)
      else timer = window.setTimeout(() => {
        if (root.clientWidth === usable) setPaperWidth(usable)
        else widthSeen = 0
      }, 110)
      widthSeen = usable
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(root)
    return () => { observer.disconnect(); window.clearTimeout(timer) }
  }, [scrollRef])

  useEffect(() => {
    const root = scrollRef.current
    if (!root) return
    const abort = new AbortController()
    let current: WordEngineViewer | undefined
    let unsubscribe: (() => void) | undefined
    let model: WordEngineController['model'] | undefined
    requestedScroll.current = latest.current.savedScrollTop
    setSheetWidth(0)
    setLoaded(undefined)
    setFailure(undefined)
    setSize({ current: 1, total: 0 })
    setDisplayedPage(1)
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
          showComments: false,
          zoom: resolvePaperZoom(latest.current.zoom, root.clientWidth),
          onZoomChange: state => { if (!abort.signal.aborted) setResolvedZoom(Math.round(state.resolvedZoom)) },
          pageVirtualization: { enabled: true, scrollElement: root, overscan: 2 },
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

  useEffect(() => {
    if (!loaded) return
    const targets = compactCommentMarks(loaded.engine.resolveDocxCommentLinks(loaded.model), latest.current.comments)
    latest.current.onCommentOrder(loaded.paragraphs.flatMap(item => targets.get(item.blockId) ?? []))
  }, [loaded])

  const [marks, setMarks] = useState<CommentMarks[]>([])
  useEffect(() => {
    const root = scrollRef.current
    if (!root || !loaded || !visible || failure) { setMarks([]); return }
    const targets = compactCommentMarks(loaded.engine.resolveDocxCommentLinks(loaded.model), props.comments)
    let alive = true
    let frame = 0
    const schedule = (): void => {
      if (!alive || frame) return
      frame = requestAnimationFrame(() => {
        frame = 0
        if (!alive) return
        const currentPage = pageInView(root)
        if (currentPage) setDisplayedPage(currentPage)
        // offsetWidth excludes the CSS zoom applied by the DOCX viewer.
        // Retain the widest mounted sheet across virtual page changes.
        let widest = 0
        for (const page of root.querySelectorAll<HTMLElement>('[data-docx-page-surface]')) {
          widest = Math.max(widest, page.offsetWidth)
        }
        if (widest > 0) setSheetWidth(previous => Math.max(previous, widest))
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
  const lastLocation = useRef<{ model: Loaded; handled: string; block?: string }>()
  const searchHits = searchStep && searchStep.base === location?.key && loaded
    ? loaded.paragraphs.filter(paragraph => paragraph.blockId && paragraph.after.includes(searchStep.term))
    : []
  const searchTarget = searchStep && searchHits.length ? searchHits[searchStep.index % searchHits.length] : undefined
  const pageJump = jump && jump.base === location?.key ? jump : undefined
  // Whether the navigation effect will set the scroll position in this commit. It
  // runs after the zoom effect, so the zoom correction must not race it.
  const requestKey = searchTarget ? `search:${searchStep?.term}:${searchStep?.seq}`
    : pageJump ? `page:${pageJump.page}:${pageJump.seq}` : location?.key
  const navigationPending = Boolean(requestKey && (lastLocation.current?.handled !== requestKey
    || lastLocation.current?.model !== loaded))

  // A resize can cross several panel breakpoints. The engine may briefly
  // shrink the sheet and the browser clamps scrollTop to that intermediate
  // height. Keep one origin across the burst instead of scaling a clamped top.
  const zoomOrigin = useRef<{ scale: number; top: number; block?: string; last: PaperFrame }>()
  useEffect(() => {
    const root = scrollRef.current
    if (!root) return
    const release = (): void => { zoomOrigin.current = undefined }
    const observeScroll = (): void => {
      const origin = zoomOrigin.current
      if (!origin || !root.clientHeight) return
      const frame = paperFrame(root)
      if (movedWithinPaper(origin.last, frame)) release()
      else origin.last = frame
    }
    release()
    root.addEventListener('scroll', observeScroll, { passive: true })
    const events = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const
    for (const event of events) root.addEventListener(event, release, { passive: true, capture: true })
    return () => {
      release()
      root.removeEventListener('scroll', observeScroll)
      for (const event of events) root.removeEventListener(event, release, true)
    }
  }, [loaded, scrollRef])
  useEffect(() => {
    const root = scrollRef.current
    const current = viewer.current
    if (!root || !current || !loaded) return
    const previous = paperFrame(root)
    if (navigationPending || probing.current) zoomOrigin.current = undefined
    else if (previous.scale > 0 && !zoomOrigin.current) {
      const block = lastLocation.current?.model === loaded ? lastLocation.current.block : undefined
      zoomOrigin.current = {
        scale: previous.scale, last: previous,
        top: root.clientHeight ? root.scrollTop : latest.current.savedScrollTop ?? root.scrollTop,
        block: block && visibleFragment(root, block) ? block : undefined,
      }
    }
    const origin = zoomOrigin.current
    current.setOptions({ showComments: false, zoom })
    if (!visible) return
    const correct = (): void => {
      const frame = paperFrame(root)
      if (!(frame.scale > 0) || !frame.height || viewer.current !== current) return
      setResolvedZoom(Math.round(frame.scale))
      if (!origin || zoomOrigin.current !== origin || probing.current) return
      if (movedWithinPaper(origin.last, frame)) { zoomOrigin.current = undefined; return }
      const top = origin.top * frame.scale / origin.scale
      if (Math.abs(root.scrollTop - top) > 1) root.scrollTop = top
      if (latest.current.zoom === 'auto') centerPaper(root)
      if (origin.block && lastLocation.current?.block === origin.block) {
        const fragment = visibleFragment(root, origin.block, true)
        if (fragment) revealInline(root, fragment)
      }
      origin.last = paperFrame(root)
    }
    const cancel = afterPaint(correct)
    const settled = window.setTimeout(() => {
      correct()
      if (zoomOrigin.current === origin) zoomOrigin.current = undefined
    }, 220)
    return () => { cancel(); window.clearTimeout(settled) }
  }, [loaded, zoom, props.zoom, paperWidth, scrollRef, visible, navigationPending, requestKey])

  useEffect(() => {
    if (failure && location?.target.kind === 'comment') {
      latest.current.onLocateResult(location, { status: 'missing' })
      return
    }
    if (!loaded || !scrollRef.current || failure) return
    // On a small screen the note and paper are separate panels. A same-file
    // model link can be checked now, but leave its actual scroll request pending.
    if (!visible) {
      if (location?.target.kind === 'comment' && !searchTarget && !pageJump) {
        const note = resolveEngineLocation(loaded.paragraphs, loaded.engine.resolveDocxCommentLinks(loaded.model), location.target, latest.current)
        latest.current.onLocateResult(location, 'paragraph' in note
          ? { status: 'found', linkedFinding: note.linkedFinding } : note)
      }
      return
    }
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
    const request: Request | undefined = requestKey && searchTarget ? { key: requestKey, block: searchTarget.blockId }
      : requestKey && pageJump ? { key: requestKey, page: pageJump.page - 1, hint }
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
      if (latest.current.zoom === 'auto') centerPaper(root)
      if (restore) {
        root.scrollTop = restoreTop
        // A saved reading position does not establish the comment's identity.
        if (location?.target.kind === 'comment' && resolution) {
          latest.current.onLocateResult(location, 'paragraph' in resolution
            ? { status: 'found', linkedFinding: resolution.linkedFinding } : resolution)
        }
        return
      }
      const element = request && await locateRenderedBlock(root, current, request, abort.signal, probing)
      if (abort.signal.aborted || viewer.current !== current) return
      if (element && request?.block) {
        lastLocation.current = { model: loaded, handled: key, block: request.block }
        element.dataset.ccFlash = 'true'
        const timer = window.setTimeout(() => element.removeAttribute('data-cc-flash'), 1800)
        flash.current = { node: element, timer }
      }
      if (location && !searchTarget && !pageJump && resolution) {
        const result = 'paragraph' in resolution
          ? element ? { status: 'found', linkedFinding: resolution.linkedFinding, linkedCommentId: resolution.linkedCommentId } as const : { status: 'missing' } as const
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

  const closeSearch = (): void => {
    setFindOpen(false)
    searchButton.current?.focus()
  }
  const pageNumber = Math.min(displayedPage, size.total || 1)
  const zoomSteps: WordZoom[] = ['auto', 'fit-width', 60, 75, 90, 100, 110, 125, 150, 175, 200]
  const zoomBy = (direction: -1 | 1): void => {
    const steps = zoomSteps.filter((n): n is number => typeof n === 'number')
    const next = direction === 1 ? steps.find(n => n > resolvedZoom) : steps.reverse().find(n => n < resolvedZoom)
    if (next) props.onZoom(next)
  }
  return <div className="ccp-engine-reader"
    onKeyDown={event => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'f' && loaded && !failure) {
        event.preventDefault()
        setFindOpen(true)
        event.currentTarget.querySelector<HTMLInputElement>('input[type=search]')?.select()
      }
    }}>
    {props.children}
    {loaded && !failure && findOpen && <div className="ccp-engine-find">
      <form role="search" onSubmit={event => { event.preventDefault(); submitFind() }}
        onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); event.preventDefault(); closeSearch() } }}>
        <input autoFocus type="search" aria-label={t('engine.find')} placeholder={t('engine.find')} value={search}
          onChange={event => { setSearch(event.currentTarget.value); setSearchStep(undefined) }} />
        <button type="submit" className="ccp-sub" disabled={!search.trim()}>{t('engine.findNext')}</button>
        <button type="button" className="ccp-sub" aria-label={t('engine.clearSearch')} onClick={closeSearch}>×</button>
      </form>
      {searchStep?.base === location?.key && searchStep ? <span role="status" data-review-search-status="" data-match-count={searchHits.length}>
        {searchHits.length > 0 ? t('engine.findCount', { current: searchStep.index % searchHits.length + 1, total: searchHits.length }) : t('engine.findMissing')}
      </span> : null}
    </div>}
    {failure ? <div role="alert" data-review-engine-failure="">
      <strong>{t('engine.failed')}</strong>
      <p>{t(failure === 'size' ? 'engine.tooLarge' : failure === 'load' ? 'engine.loadFailed' : 'engine.parseFailed')}</p>
      <button type="button" className="ccp-btn" onClick={() => setAttempt(value => value + 1)}>{t('engine.retry')}</button>
    </div> : !loaded ? <p className="ccp-engine-status" role="status">{t('engine.loading')}</p> : null}
    <div className="ccp-paper-row" hidden={Boolean(failure)}>
    <div className="ccp-engine-viewport" data-has-comments={!!props.comments.length}>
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
        {marks.map(mark => <div className="ccp-comment-mark-group" key={JSON.stringify([mark.blockId, mark.ids])} style={{ top: mark.top, left: mark.left }}>
          {mark.ids.map(id => {
            const index = props.comments.findIndex(comment => comment.id === id)
            if (index < 0) return null
            return <button type="button" className="ccp-comment-mark" key={id} title={t('doc.commentMarker')} data-cc-comment-mark={id}
              aria-pressed={id === props.selectedCommentId} aria-label={t('engine.commentMark', { index: index + 1 })} onClick={() => props.onSelectComment(id)}>{index + 1}</button>
          })}
        </div>)}
      </div>
    </div>
    </div>
    {loaded && !failure && <div className="ccp-engine-tools">
      <form onSubmit={event => { event.preventDefault(); submitPage() }}>
        <label>
          {t('engine.page')}
          <input type="number" min={1} max={size.total || 1} aria-label={t('engine.page')} placeholder={String(pageNumber)}
            value={pageInput} onChange={event => setPageInput(event.currentTarget.value)} />
        </label>
        <span data-review-page-count={size.total} data-current-page={pageNumber}>/ {size.total}</span>
        {pageInput && <button type="submit" className="ccp-sub">{t('engine.go')}</button>}
      </form>
      <button ref={searchButton} type="button" className="ccp-sub" aria-expanded={findOpen} aria-label={t('engine.find')}
        onClick={() => setFindOpen(value => !value)}>{t('engine.search')}</button>
      <div role="group" className="ccp-zoom" aria-label={t('engine.zoom')}>
        <button type="button" aria-label={t('engine.shrink')} disabled={resolvedZoom <= 60} onClick={() => zoomBy(-1)}>−</button>
        <select aria-label={t('engine.zoom')} value={props.zoom} onChange={event => {
          const value = event.currentTarget.value
          props.onZoom(value === 'auto' || value === 'fit-width' ? value : Number(value))
        }}>
          {zoomSteps.map(value => <option key={value} value={value}>{typeof value === 'number' ? String(value) + '%'
            : t(value === 'auto' ? 'engine.zoomAuto' : 'engine.zoomFit') + (props.zoom === value ? ' ' + resolvedZoom + '%' : '')}</option>)}
        </select>
        <button type="button" aria-label={t('engine.enlarge')} disabled={resolvedZoom >= 200} onClick={() => zoomBy(1)}>+</button>
      </div>
    </div>}
  </div>
}

/** Read the visible fragments once. Buttons live outside the measured document tree. */
function visibleCommentMarks(root: HTMLElement, targets: Map<string, string[]>): CommentMarks[] {
  const viewport = root.getBoundingClientRect()
  if (!root.clientHeight || !root.clientWidth) return []
  const fragments = new Map<string, { top: number; native: Set<string> }>()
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
      fragment = { top: top - viewport.top, native: new Set() }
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
    // Keep a narrow strip separate from the sheet. Even a heavily zoomed
    // paragraph and multiple notes at the same offset must not cover text.
    for (const id of ids) {
      const box = placeCommentMark({ left: 2, width: MARK_SIZE, top: Math.round(fragment.top) }, boxes, root.clientHeight)
      if (!box) break
      boxes.push(box)
      result.push({ blockId, ids: [id], top: box.top, left: box.left })
    }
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

function blockSelector(block: string): string {
  const id = CSS.escape(block)
  return `${bodySelector} [data-docx-paragraph-host][data-docx-source-id="${id}"], `
    + `${bodySelector} [data-docx-table-cell-paragraph-host][data-docx-source-id="${id}"]`
}

function visibleFragment(root: HTMLElement, block: string, allowOffscreenColumn = false): HTMLElement | undefined {
  const bounds = root.getBoundingClientRect()
  return [...root.querySelectorAll<HTMLElement>(blockSelector(block))].find(node => {
    const rect = node.getBoundingClientRect()
    return rect.width > 0 && rect.height > 0 && rect.bottom > bounds.top && rect.top < bounds.top + root.clientHeight
      && (allowOffscreenColumn || (rect.right > bounds.left && rect.left < bounds.left + root.clientWidth))
  })
}

function revealInline(root: HTMLElement, element: HTMLElement): void {
  const left = root.getBoundingClientRect().left
  const rect = element.getBoundingClientRect()
  const inset = Math.min(8, Math.max(0, (root.clientWidth - rect.width) / 2))
  const right = left + root.clientWidth - inset
  if (rect.left < left + inset || (rect.width > root.clientWidth && rect.right > right)) {
    root.scrollLeft += rect.left - left - inset
  } else if (rect.right > right) {
    root.scrollLeft += rect.right - right
  }
}

async function locateRenderedBlock(root: HTMLElement, viewer: WordEngineViewer, request: Request, signal: AbortSignal,
  probing: { current: boolean }): Promise<HTMLElement | undefined> {
  if (!request.block && request.page === undefined) return undefined
  const selector = request.page !== undefined ? `${pageSelector}[data-docx-page-index="${request.page}"]`
    : blockSelector(request.block!)
  const find = (): HTMLElement | undefined => {
    return [...root.querySelectorAll<HTMLElement>(selector)].find(element => element.getClientRects().length > 0
      && getComputedStyle(element).visibility !== 'hidden')
  }
  const scroll = (element: HTMLElement): void => {
    const bounds = root.getBoundingClientRect()
    const rect = element.getBoundingClientRect()
    root.scrollTop += rect.top - bounds.top - (request.page === undefined ? Math.max(12, (bounds.height - rect.height) / 3) : 0)
    revealInline(root, element)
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

/** The controller's currentPage follows the editor cursor, which read-only
 * scrolling does not move. Pick the sheet with the most visible paper. */
function pageInView(root: HTMLElement): number | undefined {
  const bounds = root.getBoundingClientRect()
  let best = 0
  let current
  for (const page of root.querySelectorAll<HTMLElement>(pageSelector)) {
    const rect = page.getBoundingClientRect()
    const height = Math.min(rect.bottom, bounds.bottom) - Math.max(rect.top, bounds.top)
    if (height > best) { best = height; current = Number(page.dataset.docxPageIndex) + 1 }
  }
  return current
}

function centerPaper(root: HTMLElement): void {
  const excess = root.scrollWidth - root.clientWidth
  if (excess <= 1) { root.scrollLeft = 0; return }
  const paper = root.querySelector<HTMLElement>('[data-docx-page-surface]')
  const body = paper?.querySelector<HTMLElement>(bodySelector)
  if (!paper || !body) return
  const first = body.querySelector<HTMLElement>('[data-docx-paragraph-host]')
  const left = (first ?? body).getBoundingClientRect().left - paper.getBoundingClientRect().left
  root.scrollLeft = Math.max(0, Math.min(excess / 2, left - 8))
}
