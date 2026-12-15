export function createNarrowWatch(options: {
  element: Pick<Element, 'getBoundingClientRect'>
  threshold?: number
  win?: Window
  initial?: boolean
}): {
  isNarrow(): boolean
  subscribe(listener: (narrow: boolean) => void): () => void
  measure(): boolean
  dispose(): void
}
