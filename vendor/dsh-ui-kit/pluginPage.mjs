/**
 * 插件一级页面双注册（DSH-DEC-018 分级骨架的代码化；DSH-019-a）。
 *
 * 先例（双 slot 组合，缺一不可）：
 *   - orchestrator `lib/client/index.js:3526-3527`（orchestrator-tasks）
 *   - contract-copilot `src/client/index.tsx:29-40`（contract-copilot）
 *
 * `registerPluginPage(ctx, spec)` 一次完成：
 *   ① `main` slot 注册页面组件（收起侧栏即完整独立页面）；
 *   ② `sidebar.panellist` 注册入口（图标+标签，侧栏「多一级菜单」）。
 *
 * `makePageCloser(layout, launcherLabel)` 提供 cc 同款关闭语义：
 * selectPanel(null) 后把焦点还给侧栏入口按钮（无障碍：关掉面板不丢焦点）。
 *
 * 本文件零依赖（不含 React），可 node --test 直测（fake slots/layout）。
 */

/**
 * @param {object} ctx 宿主 client ctx（需已注入 slots；locale 可选）
 * @param {object} spec
 * @param {string} spec.id   panellist 入口 id（插件内唯一，如 'content-registry-board'）
 * @param {string} spec.key  main slot key（如 'content-registry-board'）
 * @param {number} [spec.order] 侧栏排序
 * @param {string|() => string} [spec.label] 入口标签（字符串或取串函数；宿主两先例各用其一）
 * @param {object} spec.Page   页面组件（main slot 渲染）
 * @param {object} spec.Icon   入口图标组件（panellist 渲染，签名 `({size})`）
 * @param {() => object} spec.makeProps 每次激活时组装注入给 Page 的 props
 * @param {object} [spec.locale] 传给 slot register 的 locale 命名空间（可省）
 * @returns {{ dispose: () => void }} dispose 释放两个注入（宿主 effect 语义由 slots 层接管）
 */
export function registerPluginPage(ctx, { id, key, order = 50, label, Page, Icon, makeProps, locale } = {}) {
  if (!ctx?.slots?.inject || typeof ctx.slots.inject !== 'function') {
    throw new Error('pluginPage: ctx.slots.inject 不可用（检查 dsh.client.inject 是否含 sidebar/renderer 相关宿主包）')
  }
  if (!id || !key) throw new Error('pluginPage: id 与 key 必填')
  // 宿主按 panellist 入口 id 选择同名 main key——两者不一致时点入口会报页面
  // 未注册（上游审计 2026-10-09 P2）。同值约定显式强制，不靠调用方自觉。
  if (id !== key) throw new Error(`pluginPage: id 与 key 必须一致（宿主以入口 id 寻址 main key；got id=${JSON.stringify(id)} key=${JSON.stringify(key)}）`)
  if (!Page) throw new Error('pluginPage: Page 组件必填')
  if (typeof makeProps !== 'function') throw new Error('pluginPage: makeProps 必填（页面 props 显式组装，不用隐式全局）')
  // 完整清理链（上游审计两轮 P2）：宿主收起 slot 时会执行 **inject 回调返回**
  // 的清理函数——回调必须返回本次注册的 disposer，否则收起后注册残留
  // （反例：收起后活跃注册 2/清理 0，再声明翻倍成 4）。外层 dispose 与宿主
  // 收起两条路径共用同一个幂等包装，双跑安全；inject 自身的 disposer
  // （若宿主返回）由外层 dispose 负责。
  const disposers = []
  const once = (fn) => { let done = false; return () => { if (done) return; done = true; try { fn() } catch { /* 单个清理失败不阻断其余 */ } } }
  const declare = (slotName, spec, component) => () => {
    const off = ctx.slots.register(spec, component)
    if (typeof off !== 'function') return undefined
    const shared = once(off)
    disposers.push(shared)
    return shared
  }
  const injectOffMain = ctx.slots.inject('main', declare(
    'main',
    { name: 'main', key, ...(locale ? { locale } : {}), inject: makeProps },
    Page,
  ))
  if (typeof injectOffMain === 'function') disposers.push(once(injectOffMain))
  const injectOffPanel = ctx.slots.inject('sidebar.panellist', declare(
    'sidebar.panellist',
    { name: 'sidebar.panellist', id, order, ...(locale ? { locale } : {}), ...(label !== undefined ? { label } : {}) },
    Icon ?? DefaultPanelIcon,
  ))
  if (typeof injectOffPanel === 'function') disposers.push(once(injectOffPanel))
  let disposed = false
  return {
    dispose() {
      if (disposed) return
      disposed = true
      for (let i = disposers.length - 1; i >= 0; i--) disposers[i]()
    },
  }
}

/** 无自定义图标时的默认入口图标（实心圆点，orchestrator TaskPanelIcon 同款语义）。 */
export function DefaultPanelIcon({ size }) {
  return null
}

/**
 * 关闭页面：切回无面板态并把焦点还给侧栏入口（contract-copilot 同款）。
 * launcherLabel 须与 panellist 入口的可见标签一致（aria-label 匹配）；locale 化
 * 页面标签随语言变（DSH-020-b），故也接受取串函数——关闭时重新解析当前标签，
 * 不缓存创建时的值。
 */
export function makePageCloser(layout, launcherLabel) {
  const resolveLabel = typeof launcherLabel === 'function' ? launcherLabel : () => launcherLabel
  return function close() {
    try { layout?.selectPanel?.(null) } catch { /* 宿主 layout 不可用时静默：页面自身不因此崩溃 */ }
    if (typeof document === 'undefined') return
    let label
    try { label = resolveLabel() } catch { return }
    if (label === undefined || label === null) return
    // 入口可访问名可能来自 aria-label 也可能来自内嵌文本（宿主 panellist
    // 渲染 label 文本，不一定设 aria-label 属性）——双匹配，找不到静默。
    const focusLauncher = () => {
      try {
        const current = resolveLabel()
        const launcher = Array.from(document.querySelectorAll('button'))
          .find((button) => button.getAttribute('aria-label') === current
            || (button.textContent ?? '').trim() === current)
        launcher?.focus()
      } catch { /* 无匹配都静默 */ }
    }
    // 焦点恢复不单押 requestAnimationFrame：页面不可见/节流时 rAF 可能长期
    // 不触发（实测：IAB 后景窗格里 rAF 停摆，宿主自己的焦点管理却在跑，
    // 结果输入框抢走焦点）。setTimeout 为主通道，rAF 追加一次幂等尝试。
    setTimeout(focusLauncher, 60)
    if (typeof requestAnimationFrame === 'function') {
      try { requestAnimationFrame(focusLauncher) } catch { /* 已有 setTimeout 兜底 */ }
    }
  }
}
