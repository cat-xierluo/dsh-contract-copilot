import React, { useEffect, useState } from 'react'
import type { ReviewRule } from '../review-context-types.ts'
import type { ReviewRuleDecision } from '../review-experience-types.ts'
import type { ContractCopilotClient } from './api.ts'
import { browserLocale, createTranslator, reviewContextCopy } from './locale.ts'

const copy = reviewContextCopy(browserLocale())
const t = createTranslator(browserLocale())

export function ReviewRuleSource({ client, rule }: { client: ContractCopilotClient; rule: ReviewRule }): React.JSX.Element {
  const [retry, setRetry] = useState(0)
  const [expanded, setExpanded] = useState(false)
  const [result, setResult] = useState<ReviewRuleDecision | null>()
  useEffect(() => {
    if (!expanded) return
    const request = new AbortController()
    void client.reviewRuleSource(rule, request.signal)
      .then(value => { if (!request.signal.aborted) setResult(value) })
      .catch(() => { if (!request.signal.aborted) setResult(null) })
    return () => request.abort()
  }, [client, expanded, rule.id, rule.revision, retry])
  return <div className="ccp-rule-origin">
    <button type="button" className="ccp-sub" aria-expanded={expanded}
      onClick={() => { setResult(undefined); setExpanded(value => !value) }}>{copy.inspectDecision} {expanded ? '▴' : '▾'}</button>
    {expanded && <div role="status">
      {result === null ? <>{copy.sourceUnavailable} <button type="button" className="ccp-sub" onClick={() => { setResult(undefined); setRetry(n => n + 1) }}>{copy.retry}</button></> : !result ? copy.sourceLoading : <>
        <strong>{result.contractName} · {result.clause || result.findingId}</strong>
        {result.risk && <div>{result.risk}</div>}
        <div>{t(`disposition.${result.disposition}`)} · <time dateTime={result.decidedAt}>{new Date(result.decidedAt).toLocaleString()}</time></div>
      </>}
    </div>}
  </div>
}
