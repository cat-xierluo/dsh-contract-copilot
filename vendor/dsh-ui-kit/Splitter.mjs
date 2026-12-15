/**
 * Splitter React 壳（DSH-DEC-018 页内分栏）。
 *
 * 事件接线层：数学全在 ./splitterLogic.mjs（纯函数、有契约测试）。本文件
 * 零状态逻辑——width/onChange 由调用方持有并负责持久化；放法：置于 flex
 * 行容器的两栏之间，自身 `flex: 0 0 1px`。只 import react，可被各插件
 * 手工打包脚本内联（同 registry/suitagent 的 client 内联链）。
 *
 * 交互契约（与 Hermes v1 语义一致）：指针拖动、←/→ 方向键步进、双击复位
 * 默认值；role=separator + aria 取值；touch-action:none 防滚动抢占。
 */
import React, { useRef, useState } from 'react'
import { clampWidth, stepWidth, pointerWidth, ariaNow, ariaText } from './splitterLogic.mjs'

export function Splitter({
  width,
  onChange,
  min = 200,
  max = 520,
  initial = 280,
  step = 20,
  label = '调整分栏宽度',
  proportional = false,
}) {
  const drag = useRef(null)
  const [hover, setHover] = useState(false)
  const [focused, setFocused] = useState(false)
  const [dragging, setDragging] = useState(false)
  const end = (e) => {
    drag.current = null
    setDragging(false)
    if (e.currentTarget?.hasPointerCapture?.(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
  }
  const active = hover || focused || dragging
  const h = React.createElement
  return h('div', {
    role: 'separator',
    'aria-label': label,
    'aria-orientation': 'vertical',
    'aria-valuemin': min,
    'aria-valuemax': max,
    'aria-valuenow': ariaNow(width),
    'aria-valuetext': ariaText(width, proportional),
    tabIndex: 0,
    title: '拖动或方向键调整；双击恢复默认',
    onDoubleClick: () => onChange(clampWidth(initial, { min, max })),
    onFocus: () => setFocused(true),
    onBlur: () => setFocused(false),
    onMouseEnter: () => setHover(true),
    onMouseLeave: () => setHover(false),
    onKeyDown: (e) => {
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault()
        onChange(stepWidth(width, e.key === 'ArrowRight' ? 'right' : 'left', { min, max, step }))
      }
    },
    onPointerDown: (e) => {
      if (e.button !== 0) return
      const space = e.currentTarget.parentElement.getBoundingClientRect().width - 25
      drag.current = { x: e.clientX, width, containerWidth: space }
      setDragging(true)
      e.currentTarget.setPointerCapture?.(e.pointerId)
      e.preventDefault()
    },
    onPointerMove: (e) => {
      if (!drag.current) return
      onChange(pointerWidth(drag.current.width, e.clientX - drag.current.x, { min, max, proportional, containerWidth: drag.current.containerWidth }))
    },
    onPointerUp: end,
    onPointerCancel: end,
    onLostPointerCapture: () => { drag.current = null; setDragging(false) },
    style: { flex: '0 0 1px', position: 'relative', alignSelf: 'stretch', cursor: 'col-resize', touchAction: 'none', outline: 'none', zIndex: 2, userSelect: 'none' },
  },
    h('span', { 'aria-hidden': true, style: { position: 'absolute', inset: '0 auto 0 -1px', width: 8, cursor: 'col-resize', touchAction: 'none' } },
      h('span', {
        'data-divider-line': true,
        style: {
          position: 'absolute', inset: '0 auto 0 1px', width: active ? 2 : 1,
          background: active ? 'var(--dsw-alias-border-active, #4c8dff)' : 'var(--dsw-alias-border-l3, #aab8ce)',
          opacity: active ? 1 : 0.7, transition: 'background 100ms, opacity 100ms', pointerEvents: 'none',
        },
      })))
}
