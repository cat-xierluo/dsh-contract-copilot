/**
 * 窄容器观察器（DSH-019-c orchestrator 消费面 / 020-c 注册台降级备料）。
 *
 * 先例来源：orchestrator 仓内 task-page.js 用 ResizeObserver 把
 * `root.dataset.narrow = width <= 760`（DSH-020 卡登记的「orchestrator 032E
 * 已验窄面板形态」）。本文件把那处就地实现提成 kit 能力，两条消费链复用同一
 * 判定口径：注册台 020-c 窄容器降级、orchestrator 019-c 窄面板。
 *
 * 纪律：
 *  - 零依赖：不引 React、不 new 真元素。element 只要求 getBoundingClientRect()，
 *    win 只要求「可能提供 ResizeObserver」与「可能提供 resize 监听」。
 *  - 宿主能力全缺不抛：ResizeObserver 与 win 监听都不可用（headless）时，
 *    退化为纯手动 measure()，消费方仍可主动探测，不因能力缺失而崩。
 *  - 订阅只在「窄态翻转」时触发；同态重复测量（含 RO 高频回调）静默——
 *    这是消费方直接写 dataset 的前提，写错会引发无谓重排。
 */

/** 找宿主提供的 ResizeObserver：win 上优先，其次全局。都没有则 null。 */
function resolveResizeObserver(win) {
  const fromWin = win && typeof win.ResizeObserver === 'function' ? win.ResizeObserver : null
  if (fromWin) return fromWin
  return typeof globalThis.ResizeObserver === 'function' ? globalThis.ResizeObserver : null
}

export function createNarrowWatch({
  element,
  threshold = 640,
  win,
  initial,
}) {
  if (!element || typeof element.getBoundingClientRect !== 'function') {
    throw new TypeError('createNarrowWatch: element 必填且需 getBoundingClientRect()')
  }

  const subs = new Set()
  let disposed = false
  let narrow = typeof initial === 'boolean' ? initial : null

  function notify(next) {
    if (disposed) return
    // 快照遍历：订阅回调里退订/加订不破坏本轮投递。
    for (const fn of [...subs]) {
      try { fn(next) } catch { /* 单个订阅者抛错不得打断其余投递 */ }
    }
  }

  /** 主动测一次；返回当前 isNarrow。跨阈值翻转才通知。 */
  function measure() {
    if (disposed) return narrow === true
    let width
    try {
      width = element.getBoundingClientRect().width
    } catch {
      return narrow === true // 测不到（元素已摘除）时维持现态，不抛
    }
    if (!Number.isFinite(width)) return narrow === true
    const next = width <= threshold
    if (narrow === null) {
      narrow = next // 首测只落状态（订阅者还没来），不当作翻转
      return next
    }
    if (next !== narrow) {
      narrow = next
      notify(next)
    }
    return next
  }

  const isNarrow = () => narrow === true

  function subscribe(fn) {
    if (typeof fn !== 'function') throw new TypeError('subscribe: fn 必填')
    subs.add(fn)
    return () => { subs.delete(fn) }
  }

  // 双保险（020-c 真实宿主走查补强）：RO 能用也同时挂 win 'resize'——实测存在
  // RO 存在但永不派发回调的宿主表面（ZCode IAB webview：observe() 初始投递
  // 都不来）。两条通道谁先到谁算，同态去重在 measure 里已有；两通道都干净
  // 摘除在 dispose。RO 仍不可用时同样只剩 resize；再缺则纯手动。
  const RO = resolveResizeObserver(win)
  let ro = null
  let detachResize = null
  if (RO) {
    try {
      ro = new RO(() => measure())
      ro.observe(element)
    } catch {
      ro = null // 构造/observe 失败（如 fake 元素不被宿主接受）退到 resize
    }
  }
  if (win && typeof win.addEventListener === 'function') {
    // resize 事件先于重排派发——同步量到的常是旧宽（真实宿主走查：回宽不翻转）。
    // setTimeout 为主补量通道（IAB 后景/节流下 rAF 可能停摆——019-b 焦点恢复同款
    // 教训），rAF 追加一次幂等尝试；同态去重在 measure 里兜底。
    const onResize = () => {
      measure()
      const later = () => measure()
      if (typeof win.setTimeout === 'function') win.setTimeout(later, 60)
      if (typeof win.requestAnimationFrame === 'function') { try { win.requestAnimationFrame(later) } catch { /* setTimeout 已兜底 */ } }
    }
    win.addEventListener('resize', onResize)
    detachResize = () => win.removeEventListener('resize', onResize)
  }

  // initial 显式给定时不测（消费方已有真相，例如刚从宽态恢复）；否则立刻测一次。
  if (narrow === null) measure()

  function dispose() {
    if (disposed) return
    disposed = true
    subs.clear()
    if (ro) {
      try { ro.disconnect() } catch { /* 已断开的 RO 再断会抛，吞掉 */ }
      ro = null
    }
    if (detachResize) {
      detachResize()
      detachResize = null
    }
  }

  return { isNarrow, subscribe, measure, dispose }
}
