import React, { useEffect, useId, useRef, useState } from 'react'
import type { WorkbenchRpcMap } from '../workbench-protocol.ts'
import { MAX_MATERIAL_CHARS, MAX_SCOPE_NAME_CHARS, type ContractType } from '../review-context-types.ts'
import type { ReviewExperienceCandidate, ReviewExperienceResult, SkippedExperienceEntry } from '../review-experience-types.ts'
import type { ContractCopilotClient } from './api.ts'
import { browserLocale, reviewContextCopy } from './locale.ts'
import type { S as WorkbenchStyles } from './Workbench.tsx'

const copy = reviewContextCopy(browserLocale())
type Styles = Pick<typeof WorkbenchStyles, 'card' | 'muted' | 'input' | 'secondaryBtn' | 'btn'>
type Decision = WorkbenchRpcMap['decide-review-experience']['input']
type Target = WorkbenchRpcMap['review-experience']['input']
type Choice = Omit<Extract<Decision, { action: 'save' }>, keyof Target | 'candidateId'>
  | { action: 'case-only' | 'dismiss' }

type ComparisonRule = NonNullable<ReviewExperienceResult['rules']>[number]

export function ExperienceRuleComparison({ rules, reviewed, onReview, styles, disabled }: {
  rules: readonly ComparisonRule[]
  reviewed: readonly string[]
  disabled?: boolean
  onReview: (key: string, checked: boolean) => void
  styles: Styles
}): React.JSX.Element {
  return <details open className="ccp-existing-rules" style={{ ...styles.card, marginBottom: 8 }}>
    <summary>{copy.experienceExisting} ({rules.length})</summary>
    <p style={styles.muted}>{copy.experienceCompareHelp}</p>
    <div style={{ maxHeight: '18em', overflowY: 'auto' }}>
      <ul>{rules.map(rule => <li key={rule.id}>
        <label><input type="checkbox" disabled={disabled} checked={reviewed.includes(`${rule.id}:${rule.revision}`)}
          onChange={event => onReview(`${rule.id}:${rule.revision}`, event.target.checked)} /> {rule.title} · v{rule.revision} · {copy.experienceReviewRule}</label>
        <p>{copy.experienceRule}：{rule.preferred}</p>
        <p>{copy.fallbackPosition}：{rule.fallback || '—'}</p>
        <p>{copy.escalationDetails}：{rule.escalation || '—'}</p>
      </li>)}</ul>
    </div>
  </details>
}

export function ExperienceCard({ candidate, rules = [], rulesReviewed = true, rulesAvailable = false, styles, busy, onDecide, onInspect, stale }: {
  candidate: ReviewExperienceCandidate
  stale?: boolean
  rules?: readonly ComparisonRule[]
  rulesReviewed?: boolean
  rulesAvailable?: boolean
  styles: Styles
  busy: boolean
  onDecide: (choice: Choice) => void
  onInspect?: (findingId: string) => void
}): React.JSX.Element {
  const [draft, setDraft] = useState({ title: candidate.title, preferred: '', fallback: '', escalation: '' })
  const [confirmed, setConfirmed] = useState(false)
  const [compared, setCompared] = useState(false)
  const comparisonKey = JSON.stringify([stale, candidate.matches, rules.map(rule => [rule.id, rule.revision])])
  useEffect(() => { setCompared(false); setConfirmed(false) }, [comparisonKey])
  const ready = Boolean(draft.title.trim() && draft.preferred.trim())
  const needsComparison = candidate.matches === true
  const comparisonReady = !needsComparison || (rules.length > 0 && rulesReviewed)
  const status = {
    pending: copy.experiencePending, saved: copy.rememberSaved,
    'case-only': copy.experienceCaseOnlySaved, dismissed: copy.experienceDismissed,
  }[candidate.status]

  return <details style={{ ...styles.card, minWidth: 0, overflowWrap: 'anywhere' }}>
    <summary>{candidate.findingId} · {candidate.savedRule?.title ?? candidate.title} · {status}</summary>
    <blockquote style={{ ...styles.muted, margin: '8px 0', whiteSpace: 'pre-wrap' }}>
      <strong>{copy.experienceNote}</strong>
      <div style={{ maxHeight: '7em', overflowY: 'auto' }}>{candidate.decisionNote}</div>
    </blockquote>
    {onInspect && <button type="button" className="ccp-sub" onClick={() => onInspect(candidate.findingId)}>{copy.inspectDecision} ↗</button>}
    {candidate.savedRule ? <p style={styles.muted}>
      {candidate.savedRule.title} · v{candidate.savedRule.revision} · {candidate.savedRule.active ? copy.enabled : copy.disabled}
    </p> : null}
    {candidate.status === 'pending' ? <>
      <p style={{ ...styles.muted, fontSize: '0.9em', margin: '4px 0 6px' }}>{copy.experienceWhy}</p>
      <p style={styles.muted}>{candidate.rationale ?? copy.experienceWhySpecific} · {copy.experienceScopeHint} · {candidate.title}</p>
      {needsComparison ? <div style={{ ...styles.muted, margin: '8px 0' }}>
        {!comparisonReady ? <p role="alert">{rulesAvailable ? copy.experienceCompareRequired : copy.experienceComparisonUnavailable}</p> : null}
        <label><input type="checkbox" checked={compared} disabled={busy || !comparisonReady} onChange={event => { setConfirmed(false); setCompared(event.target.checked) }} /> {copy.experienceCompareConfirm}</label>
      </div> : null}
      <label style={{ display: 'block', marginTop: 6 }}>
        {copy.rememberTitle}<input style={styles.input} maxLength={MAX_SCOPE_NAME_CHARS} value={draft.title} disabled={busy}
          onChange={event => { setConfirmed(false); setDraft({ ...draft, title: event.target.value }) }} />
      </label>
      <label style={{ display: 'block', marginTop: 6 }}>
        {copy.experienceRule}<textarea style={styles.input} rows={3} maxLength={MAX_MATERIAL_CHARS}
          value={draft.preferred} disabled={busy} placeholder={copy.experienceRuleHint}
          onChange={event => { setConfirmed(false); setDraft({ ...draft, preferred: event.target.value }) }} />
      </label>
      <details style={{ marginTop: 6 }}>
        <summary>{copy.experienceExceptionHint} · {copy.experienceOptions}</summary>
        {([['fallback', copy.fallbackPosition], ['escalation', copy.escalationDetails]] as const).map(([field, label]) =>
          <label key={field} style={{ display: 'block', marginTop: 6 }}>
            {label}<textarea style={styles.input} rows={2} maxLength={MAX_MATERIAL_CHARS} value={draft[field]} disabled={busy}
              onChange={event => { setConfirmed(false); setDraft({ ...draft, [field]: event.target.value }) }} />
          </label>)}
      </details>
      <label style={{ display: 'block', margin: '8px 0' }}><input type="checkbox" checked={confirmed}
        disabled={busy || !ready || (needsComparison && (!comparisonReady || !compared))} onChange={event => setConfirmed(event.target.checked)} /> {copy.rememberConfirm}</label>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
        <button type="button" className="ccp-btn" style={styles.btn}
          disabled={busy || !ready || !confirmed || (needsComparison && (!comparisonReady || !compared))}
          onClick={() => onDecide({ ...draft, action: 'save', confirmed: true,
            reviewedMatches: rules.map(({ id, revision }) => ({ id, revision })) })}>{copy.experienceSave}</button>
        <button type="button" className="ccp-btn" style={styles.secondaryBtn} disabled={busy}
          onClick={() => onDecide({ action: 'case-only' })}>{copy.experienceCaseOnly}</button>
        <button type="button" className="ccp-btn" style={styles.secondaryBtn} disabled={busy}
          onClick={() => onDecide({ action: 'dismiss' })}>{copy.experienceDismiss}</button>
      </div>
    </> : null}
  </details>
}

export function ReviewExperiencePanel({ client, target, clientName, partyRole, contractType, styles, busy, onPending, onInspect, rulesRevision }: {
  client: ContractCopilotClient
  target: Target
  clientName: string
  partyRole: string
  contractType: ContractType
  styles: Styles
  busy: boolean
  rulesRevision?: number
  onPending?: (count: number | undefined) => void
  onInspect?: (findingId: string) => void
}): React.JSX.Element {
  const headingId = useId()
  const { sessionId, approvedPlanHash } = target
  const [candidates, setCandidates] = useState<readonly ReviewExperienceCandidate[]>()
  const [skipped, setSkipped] = useState<readonly SkippedExperienceEntry[]>()
  const [rules, setRules] = useState<readonly ComparisonRule[]>([])
  const [reviewedRules, setReviewedRules] = useState<readonly string[]>([])
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [reload, setReload] = useState(0)
  const [refreshing, setRefreshing] = useState(false)
  const [stale, setStale] = useState(false)
  const lastRevision = useRef(rulesRevision)
  const request = useRef<AbortController>()
  const rulesVersionKey = JSON.stringify(rules.map(rule => [rule.id, rule.revision]))
  useEffect(() => { setReviewedRules([]) }, [rulesVersionKey])
  useEffect(() => {
    if (saving || lastRevision.current === rulesRevision) return
    lastRevision.current = rulesRevision
    setReload(value => value + 1)
  }, [saving, rulesRevision])
  useEffect(() => {
    const load = new AbortController()
    setError('')
    setRefreshing(true)
    void client.reviewExperience({ sessionId, approvedPlanHash }, load.signal)
      .then(result => { if (!load.signal.aborted) { setCandidates(result.candidates); setSkipped(result.skipped ?? []); setRules(result.rules ?? []); setStale(false) } })
      .catch(() => {
        if (load.signal.aborted) return
        setStale(true)
        setReviewedRules([])
        setError(copy.experienceStale)
      })
      .finally(() => { if (!load.signal.aborted) setRefreshing(false) })
    return () => {
      load.abort()
      request.current?.abort()
      request.current = undefined
    }
  }, [client, sessionId, approvedPlanHash, reload])

  const decide = async (candidateId: string, choice: Choice): Promise<void> => {
    if (busy || refreshing || stale || request.current) return
    const save = new AbortController()
    request.current = save
    setSaving(true)
    setError('')
    try {
      const result = await client.decideReviewExperience({ sessionId, approvedPlanHash, candidateId, ...choice }, save.signal)
      if (!save.signal.aborted) { setCandidates(result.candidates); setSkipped(result.skipped ?? []); setRules(result.rules ?? []) }
    } catch (cause) {
      if (!save.signal.aborted) setError(String(cause))
    } finally {
      if (request.current === save) {
        request.current = undefined
        setSaving(false)
      }
    }
  }
  const pending = stale ? undefined : candidates?.filter(candidate => candidate.status === 'pending').length
  useEffect(() => { onPending?.(error || refreshing ? undefined : pending) }, [error, refreshing, pending, onPending])
  const allRulesReviewed = rules.every(rule => reviewedRules.includes(`${rule.id}:${rule.revision}`))
  return <section aria-labelledby={headingId} style={{ ...styles.card, margin: '0 0 12px', overflowWrap: 'anywhere' }}>
    <h3 id={headingId} style={{ margin: 0, fontSize: '1em' }}>{copy.experience}{pending ? ' · ' + pending + ' ' + copy.experiencePending : ''}</h3>
    <p style={styles.muted}>{clientName} · {copy.contracts[contractType]} · {partyRole}</p>
    {candidates === undefined && !error ? <p role="status">{copy.experienceLoading}</p> : null}
    {candidates?.length === 0 && !skipped?.length ? <p style={styles.muted}>{copy.experienceNone}</p> : null}
    {candidates?.length ? <p style={styles.muted}>{copy.experienceHelp}</p> : null}
    {error ? <div role="alert" style={{ marginBottom: 6 }}>
      <div>{error}</div>
      <button type="button" className="ccp-btn" style={styles.secondaryBtn} disabled={saving} onClick={() => setReload(value => value + 1)}>{copy.retry}</button>
    </div> : null}
    {pending && rules.length ? <ExperienceRuleComparison rules={rules} styles={styles} disabled={busy || saving || refreshing}
      reviewed={reviewedRules} onReview={(key, checked) => setReviewedRules(previous =>
        checked ? [...previous.filter(value => value !== key), key] : previous.filter(value => value !== key))} /> : null}
    <div style={{ display: 'grid', gap: 6 }}>
      {candidates?.map(candidate => <ExperienceCard key={candidate.id} candidate={candidate} rules={rules} stale={stale}
        rulesReviewed={allRulesReviewed} rulesAvailable={rules.length > 0} styles={styles}
        busy={busy || saving || refreshing || stale} onInspect={stale ? undefined : onInspect} onDecide={choice => { void decide(candidate.id, choice) }} />)}
    </div>
    {skipped?.length ? <details style={{ marginTop: 8 }}>
      <summary style={{ ...styles.muted, fontSize: '0.9em', cursor: 'pointer' }}>
        {copy.experienceSkipped} ({skipped.length})
      </summary>
      <p style={{ ...styles.muted, fontSize: '0.85em', margin: '4px 0' }}>{copy.experienceSkippedHelp}</p>
      <div style={{ display: 'grid', gap: 4 }}>
        {skipped.map(entry => <details key={entry.findingId} style={{ ...styles.muted, fontSize: '0.85em', padding: '4px 0', borderTop: '1px solid var(--dsw-alias-border-l3, #d9d6cf)' }}>
          <summary>{entry.findingId} · {entry.title} — {skipLabel(entry.reason)}</summary>
          <div style={{ maxHeight: '7em', overflowY: 'auto', whiteSpace: 'pre-wrap', marginTop: 2 }}>{entry.note}</div>
          <div style={{ fontSize: '0.85em', marginTop: 2 }}>{entry.explanation}</div>
        </details>)}
      </div>
    </details> : null}
  </section>
}

function skipLabel(code: SkippedExperienceEntry['reason']): string {
  return {
    'case-fact': copy.experienceSkipCaseFact,
    'temporary-concession': copy.experienceSkipTemporary,
    'pending-verification': copy.experienceSkipPending,
    'vague': copy.experienceSkipVague,
    'non-substantive': copy.experienceSkipNonSubstantive,
    'case-only': copy.experienceSkipCaseOnly,
  }[code] ?? code
}
