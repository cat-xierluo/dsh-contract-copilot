import type { ReactElement } from 'react'

export function Splitter(props: {
  width: number
  onChange: (width: number) => void
  min?: number
  max?: number
  initial?: number
  step?: number
  label?: string
  proportional?: boolean
}): ReactElement
