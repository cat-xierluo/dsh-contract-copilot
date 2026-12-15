import type { ComponentType } from 'react'

export function registerPluginPage<Props extends object>(ctx: unknown, spec: {
  id: string
  key: string
  order?: number
  label?: string | (() => string)
  Page: ComponentType<Props>
  Icon?: ComponentType<{ size: number; active: boolean }>
  makeProps: () => Props
  locale?: object
}): { dispose(): void }

export function makePageCloser(
  layout: { selectPanel?(id: null): unknown } | null | undefined,
  launcherLabel: string | (() => string),
): () => void
