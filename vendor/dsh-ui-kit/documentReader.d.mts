import type { ComponentType, CSSProperties, ReactNode } from 'react'
import type React from 'react'

export interface DocumentLocation {
  status: 'located' | 'ambiguous' | 'missing' | 'unavailable'
  message: string
}

export function createDocumentLocationFeedback(runtime: Pick<typeof React, 'createElement'>): ComponentType<{
  location?: DocumentLocation
}>

export function createDocumentReader(runtime: Pick<typeof React, 'createElement'>): ComponentType<{
  label: string
  controls?: ReactNode
  fitWidth?: boolean
  onToggleFit?: () => void
  fitLabel?: string
  buttonStyle?: CSSProperties
  location?: DocumentLocation
  children: ReactNode
}>
