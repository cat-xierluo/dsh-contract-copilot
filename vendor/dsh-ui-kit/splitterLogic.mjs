/**
 * Splitter 纯逻辑层（DSH-DEC-018 页内分栏；DSH-019-a）。
 *
 * 语义源头：Hermes `shared/preview/splitter.js` v1（拖动/方向键/双击复位；
 * 像素或百分比模式；宽度由调用方持有并负责持久化）。本文件抽出全部可测数学，
 * React 壳（./Splitter.mjs）只做事件接线——零 DOM 依赖，node --test 直测。
 */

/** 把宽度夹进契约区间。min/max 非法时回退安全默认。 */
export function clampWidth(width, { min = 200, max = 520 } = {}) {
  const lo = Number.isFinite(min) ? min : 200
  const hi = Number.isFinite(max) ? Math.max(max, lo) : Math.max(520, lo)
  const n = Number.isFinite(width) ? width : lo
  return Math.min(hi, Math.max(lo, n))
}

/** 方向键步进：→/↓ 增、←/↑ 减，步进后夹取。 */
export function stepWidth(width, direction, { min, max, step = 20 } = {}) {
  const delta = direction === 'right' || direction === 'down' ? 1 : -1
  const s = Number.isFinite(step) && step > 0 ? step : 20
  return clampWidth(width + delta * s, { min, max })
}

/**
 * 指针拖动换算。
 * 像素模式：`新宽 = 起始宽 + dx`。
 * 百分比模式（proportional）：width 为父容器宽的百分比，拖动按容器宽换算——
 * `新宽% = 起始宽% + dx / 容器宽 × 100`。容器宽由 shell 在 pointerdown 时实测。
 */
export function pointerWidth(startWidth, deltaX, { min, max, proportional = false, containerWidth } = {}) {
  if (!proportional) return clampWidth(startWidth + deltaX, { min, max })
  // 容器有效宽对齐 Hermes v1 的 Math.max(1, space)：<1px 的测量值按 1 处理，
  // 避免 0~1px 之间的换算被放大（上游审计 P3 边界反例：0.5px 容器 +
  // 0.1px 位移应得 40%，未夹会得 50%）。
  const cw = Math.max(1, Number.isFinite(containerWidth) ? containerWidth : 1)
  return clampWidth(startWidth + (deltaX / cw) * 100, { min, max })
}

/** aria-valuenow 的稳定取整（避免拖动过程中的长小数）。 */
export function ariaNow(width) {
  return Math.round(width * 10) / 10
}

/** aria-valuetext：像素模式报像素，百分比模式报占比。 */
export function ariaText(width, proportional = false) {
  return proportional ? `占 ${Math.round(width)}%` : `${Math.round(width)} 像素`
}
