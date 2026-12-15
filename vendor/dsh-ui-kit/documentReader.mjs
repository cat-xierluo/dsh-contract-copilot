/** Feedback for a location already resolved by the consumer's format adapter. */
export function createDocumentLocationFeedback(React) {
  const h = React.createElement
  return function DocumentLocationFeedback({ location }) {
    if (!location) return null
    return h('span', {
      role: location.status === 'unavailable' ? 'alert' : 'status',
      'data-document-location': location.status,
    }, location.message)
  }
}

/** Shared read-only document controls. Consumers own file identity, content and navigation. */
export function createDocumentReader(React) {
  const h = React.createElement
  const DocumentLocationFeedback = createDocumentLocationFeedback(React)
  return function DocumentReader({ label, controls, fitWidth, onToggleFit, fitLabel, buttonStyle, location, children }) {
    return h('section', { 'aria-label': label, 'data-document-reader': '', tabIndex: -1, style: { minWidth: 0 } },
      h('div', { style: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, marginBottom: 8 } },
        h('span', { style: { color: 'var(--dsw-alias-label-secondary, currentColor)', overflowWrap: 'anywhere' } }, label),
        controls,
        onToggleFit && h('button', {
          type: 'button', 'aria-pressed': fitWidth, style: buttonStyle, onClick: onToggleFit,
        }, fitLabel),
        h(DocumentLocationFeedback, { location })),
      h('div', { style: { minWidth: 0, overflowX: 'auto' } }, children))
  }
}
