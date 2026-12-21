import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  CONTRACT_TYPES, MATERIAL_KINDS, MATERIAL_STATUSES, MAX_CONTEXT_CHARS, MAX_CONTEXT_IMAGE_BYTES,
  MAX_MATERIAL_CHARS, MAX_REVIEW_MATERIALS, MAX_REVIEW_RULE_SELECTIONS, MAX_SCOPE_NAME_CHARS,
  reviewContextChars, reviewMaterials, reviewRuleMatches,
  type ContractType, type ReviewClient, type ReviewClientInput, type ReviewContextInput, type ReviewMaterialInput, type ReviewRule,
} from '../review-context-types.ts'
import type { ContractCopilotClient } from './api.ts'
import { extractEmailText } from './email-extract.ts'
import { ReviewRuleSource } from './ReviewRuleSource.tsx'
import type { S as WorkbenchStyles } from './Workbench.tsx'
import { browserLocale, reviewContextCopy, reviewRuleOrigin } from './locale.ts'

const copy = reviewContextCopy(browserLocale())
type FormStyles = Pick<typeof WorkbenchStyles, 'field' | 'input' | 'muted' | 'card' | 'secondaryBtn'>
export type ContextDraft = Omit<ReviewContextInput, 'contractType'> & { contractType: ContractType | '' }
/** Shared frozen empty draft; every change replaces the object (state updates compare identity). */
export const EMPTY_CONTEXT: ContextDraft = Object.freeze({ contractType: '', industry: '', materials: Object.freeze([]), rules: Object.freeze([]) }) as ContextDraft

export function ReviewContextForm({ client, value, change, clientName, clientNameField, reviewFocus, partyRole, busy, reportValid, openKnowledge, rulesRevision, styles: S }: {
  client: ContractCopilotClient
  value: ContextDraft
  change: (next: ContextDraft) => void
  clientName: string
  clientNameField: React.ReactNode
  reviewFocus: React.ReactNode
  partyRole: string
  busy: boolean
  reportValid: (valid: boolean) => void
  openKnowledge: () => void
  rulesRevision: number
  styles: FormStyles
}): React.JSX.Element {
  const [clients, setClients] = useState<readonly ReviewClient[]>([])
  const [profileDraft, setProfileDraft] = useState<ReviewClientInput>()
  const [clientLoadFailed, setClientLoadFailed] = useState(false)
  const [clientScopeChanged, setClientScopeChanged] = useState(false)
  const [profileError, setProfileError] = useState('')
  const [creating, setCreating] = useState(false)
  const [rules, setRules] = useState<readonly ReviewRule[]>([])
  const [ruleStatus, setRuleStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [allRecommendations, setAllRecommendations] = useState(false)
  const [materialError, setMaterialError] = useState('')
  const [reading, setReading] = useState(false)
  const current = useRef(value)
  current.current = value
  const operation = useRef<AbortController>()
  const clientCreate = useRef<AbortController>()
  const alive = useRef(true)
  const rulesEpoch = useRef(0)
  const loadRules = (): void => {
    const epoch = ++rulesEpoch.current
    setRuleStatus('loading')
    void client.listReviewRules().then(result => {
      if (alive.current && epoch === rulesEpoch.current) { setRules(result); setRuleStatus('ready') }
    }).catch(() => {
      if (alive.current && epoch === rulesEpoch.current) setRuleStatus('error')
    })
  }
  useEffect(() => {
    alive.current = true
    const load = new AbortController()
    void client.listReviewClients(load.signal).then(result => {
      if (!load.signal.aborted) { setClients(result); setClientLoadFailed(false) }
    }).catch(() => { if (!load.signal.aborted) setClientLoadFailed(true) })
    return () => {
      alive.current = false; rulesEpoch.current += 1; load.abort()
      operation.current?.abort(); clientCreate.current?.abort()
    }
  }, [client])
  useEffect(() => { loadRules() }, [client, rulesRevision])
  const selectedClient = clients.find(profile => profile.id === value.clientId)
  const chooseClient = (nextId: string): void => {
    const next = current.current
    const clientId = nextId || undefined
    if (next.clientId !== clientId) {
      const retained = next.rules.filter(selection => rules.some(rule => rule.id === selection.id && rule.scope === 'industry'))
      setClientScopeChanged(retained.length !== next.rules.length)
      change({ ...next, clientId, rules: retained })
    }
  }
  const createClient = async (): Promise<void> => {
    if (!profileDraft?.name.trim() || clientCreate.current) return
    const controller = new AbortController()
    clientCreate.current = controller
    setCreating(true); setProfileError('')
    try {
      const saved = await client.createReviewClient(profileDraft, controller.signal)
      if (controller.signal.aborted) return
      setClients(all => [...all, saved])
      setClientLoadFailed(false)
      chooseClient(saved.id)
      setProfileDraft(undefined)
    } catch (error) { if (!controller.signal.aborted) setProfileError(String(error)) }
    finally {
      if (clientCreate.current === controller) {
        clientCreate.current = undefined
        if (!controller.signal.aborted) setCreating(false)
      }
    }
  }
  const matching = rules.filter(rule => reviewRuleMatches(rule, {
    contractType: value.contractType, clientName, industry: value.industry, clientId: selectedClient?.id, partyRole,
  }))
  // Changing scope is an explicit user action. Clear out-of-scope selections
  // even if the reviewer later returns to the previous side. A rule changing
  // in the library is different: keep that stale revision visible for review.
  const scope = JSON.stringify([value.contractType, partyRole, value.clientId || clientName.trim(), value.industry.trim()])
  const previousScope = useRef(scope)
  const previousSide = useRef(partyRole)
  useLayoutEffect(() => {
    if (previousScope.current === scope) return
    previousScope.current = scope
    setAllRecommendations(false)
    const sideChanged = previousSide.current !== partyRole
    previousSide.current = partyRole
    const retained = value.rules.filter(item => matching.some(rule => rule.id === item.id && (!sideChanged || rule.scope !== 'client')))
    if (retained.length !== value.rules.length) {
      setClientScopeChanged(true)
      change({ ...value, rules: retained })
    }
  }, [scope, matching, value, change])
  const stale = ruleStatus === 'ready' && value.rules.some(selection => !matching.some(rule => rule.id === selection.id && rule.revision === selection.revision))
  const selectedRules = matching.filter(rule => value.rules.some(item => item.id === rule.id && item.revision === rule.revision))
  const total = reviewContextChars({ industry: value.industry, client: selectedClient, materials: value.materials, rules: selectedRules })
  const materialValid = value.materials.every(item => item.source.trim() && item.source.trim().length <= MAX_SCOPE_NAME_CHARS && item.text.trim()
    && item.text.length <= MAX_MATERIAL_CHARS && (item.origin !== 'screenshot' || item.transcriptionChecked))
  const valid = Boolean(value.contractType) && value.industry.length <= MAX_SCOPE_NAME_CHARS
    && value.materials.length <= MAX_REVIEW_MATERIALS && total <= MAX_CONTEXT_CHARS && materialValid
    && value.rules.length <= MAX_REVIEW_RULE_SELECTIONS && !stale && (value.rules.length === 0 || ruleStatus === 'ready') && !reading && !creating && (!value.clientId || Boolean(selectedClient))
  useLayoutEffect(() => { reportValid(valid) }, [valid, value, clientName, reportValid])
  const updateMaterial = (index: number, patch: Partial<ReviewMaterialInput>): void => {
    change({ ...current.current, materials: current.current.materials.map((item, position) => position === index ? { ...item, ...patch } : item) })
  }
  const add = (material: ReviewMaterialInput): void => {
    const next = current.current
    if (next.materials.length >= MAX_REVIEW_MATERIALS) { setMaterialError(copy.limitMaterials); return }
    change({ ...next, materials: [...next.materials, material] })
  }
  const readFile = async (file: File): Promise<void> => {
    if (busy || reading || operation.current) return
    if (current.current.materials.length >= MAX_REVIEW_MATERIALS) { setMaterialError(copy.limitMaterials); return }
    const image = file.type === 'image/png' || file.type === 'image/jpeg' || (!file.type && /\.(png|jpe?g)$/i.test(file.name))
    if (!image && !/\.(txt|md|eml)$/i.test(file.name)) { setMaterialError(copy.invalidFile); return }
    const mail = !image && /\.eml$/iu.test(file.name)
    const base: ReviewMaterialInput = { kind: mail ? 'email' : 'other', status: 'unverified', origin: image ? 'screenshot' : 'text-file', source: file.name || copy.imageSource, text: '', ...(image ? { transcriptionChecked: false } : {}) }
    if (image && file.size > MAX_CONTEXT_IMAGE_BYTES) { add(base); setMaterialError(copy.imageTooLarge); return }
    if (!image && file.size > MAX_CONTEXT_CHARS * 4) { add(base); setMaterialError(copy.textTooLarge); return }
    const controller = new AbortController()
    operation.current = controller
    setReading(true)
    setMaterialError('')
    try {
      const raw = image ? undefined : new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
      const extracted = mail ? extractEmailText(raw ?? '') : undefined
      const text = image ? await client.readContextImage(file, controller.signal)
        : extracted?.ok ? extracted.text : mail && raw !== undefined ? copy.emailExcerptFailed + raw : raw ?? ''
      if (extracted?.ok) setMaterialError(copy.emailExcerpt)
      if (!alive.current || controller.signal.aborted) return
      add({ ...base, text })
    } catch {
      if (!alive.current || controller.signal.aborted) return
      add(base)
      setMaterialError(image ? copy.imageFailed : copy.textFailed)
    } finally {
      if (alive.current && operation.current === controller) { operation.current = undefined; setReading(false) }
    }
  }
  return <div>
    <div style={{ ...S.muted, marginTop: -2 }}>{copy.contractTypeHelp}</div>
    <label style={{ display: 'block', ...S.field }}>{copy.clientProfile}
      <select style={S.input} value={value.clientId ?? ''} disabled={busy || creating}
        onChange={event => chooseClient(event.target.value)}>
        <option value="">{copy.noClientProfile}</option>
        {value.clientId && !selectedClient ? <option value={value.clientId}>{copy.clientProfile}</option> : null}
        {clients.map(profile => <option key={profile.id} value={profile.id}>{profile.name}
          {clients.some(other => other.id !== profile.id && other.name === profile.name) ? ` · ${profile.id.slice(0, 8)}` : ''}</option>)}
      </select>
    </label>
    {selectedClient?.background ? <div style={{ ...S.muted, overflowWrap: 'anywhere' }}>{selectedClient.background}</div> : null}
    {!value.clientId ? clientNameField : null}
    {clientLoadFailed && value.clientId ? <p role="alert">{copy.contextInvalid}</p> : null}
    {clientScopeChanged ? <p role="status">{copy.clientScopeChanged}</p> : null}
    {!profileDraft ? <button type="button" style={S.secondaryBtn} disabled={busy} onClick={() => setProfileDraft({ name: clientName, background: '' })}>{copy.createClient}</button> : <div style={S.card}>
      <label>{copy.clientProfileName}<input style={S.input} maxLength={MAX_SCOPE_NAME_CHARS} value={profileDraft.name}
        onChange={event => setProfileDraft({ ...profileDraft, name: event.target.value })} /></label>
      <label>{copy.clientBackground}<textarea style={S.input} rows={2} maxLength={1000} value={profileDraft.background}
        onChange={event => setProfileDraft({ ...profileDraft, background: event.target.value })} /></label>
      {profileError ? <p role="alert">{profileError}</p> : null}
      <button type="button" style={S.secondaryBtn} disabled={busy || creating || !profileDraft.name.trim()} onClick={() => { void createClient() }}>{copy.confirmClient}</button>
      <button type="button" style={S.secondaryBtn} disabled={creating} onClick={() => { setProfileDraft(undefined); setProfileError('') }}>{copy.cancel}</button>
    </div>}
    <label style={{ display: 'block', ...S.field }}>{copy.industryOptional}
      <input style={S.input} maxLength={MAX_SCOPE_NAME_CHARS} value={value.industry} onChange={event => change({ ...value, industry: event.target.value })} />
    </label>
    {ruleStatus === 'error' ? <div role="status" style={{ ...S.card, margin: '10px 0' }}>
      <div>{copy.ruleRecommendationsUnavailable}</div>
      <button type="button" style={S.secondaryBtn} onClick={loadRules}>{copy.retry}</button>
    </div> : null}
    {ruleStatus === 'ready' && matching.length > 0 ? <section aria-label={copy.ruleRecommendations}
      style={{ ...S.card, margin: '10px 0', overflowWrap: 'anywhere' }}>
      <strong>{copy.ruleRecommendations} · {copy.selected} {selectedRules.length}/{matching.length}</strong>
      <div style={S.muted}>{copy.ruleRecommendationHelp}</div>
      {(allRecommendations ? matching : matching.slice(0, 3)).map(rule => {
        const selected = value.rules.find(item => item.id === rule.id)
        const preview = Array.from(rule.preferred).slice(0, 160).join('')
        return <div key={rule.id} style={{ ...S.card, marginTop: 6 }}>
          <label><input type="checkbox" disabled={busy || (!selected && value.rules.length >= MAX_REVIEW_RULE_SELECTIONS)
            || Boolean(selected && selected.revision !== rule.revision)}
            checked={selected?.revision === rule.revision}
            onChange={event => change({ ...value, rules: event.target.checked
              ? [...value.rules, { id: rule.id, revision: rule.revision }]
              : value.rules.filter(item => item.id !== rule.id) })} /> {rule.title} · v{rule.revision}</label>
          <div>{preview}{preview.length < rule.preferred.length ? '…' : ''}</div>
          {rule.scope === 'client' && !rule.binding && <div className="ccp-caution">{copy.legacyScope}</div>}
          <details>
            <summary>{copy.ruleRecommendationDetails}</summary>
            <div style={S.muted}>{rule.binding ? copy.clientMatches : rule.scopeName}</div>
            {preview.length < rule.preferred.length ? <div>{rule.preferred}</div> : null}
            {rule.fallback ? <div>{copy.fallback} · {rule.fallback}</div> : null}
            {rule.escalation ? <div>{copy.escalation} · {rule.escalation}</div> : null}
            <div>{copy.source} · {reviewRuleOrigin(rule)}</div>
            {rule.decisionSource && <ReviewRuleSource key={rule.revision} client={client} rule={rule} />}
          </details>
        </div>
      })}
      {matching.length > 3 ? <button type="button" style={S.secondaryBtn}
        onClick={() => setAllRecommendations(previous => !previous)}>{allRecommendations ? copy.showFewerRules : copy.showMoreRules}</button> : null}
    </section> : null}
    {reviewFocus}
    <details style={S.field}>
      <summary>{copy.materials}（{value.materials.length}/{MAX_REVIEW_MATERIALS}）</summary>
      <p style={S.muted}>{copy.materialHelp}</p>
      <div onDragOver={event => event.preventDefault()} onDrop={event => { event.preventDefault(); const file = event.dataTransfer.files[0]; if (file) void readFile(file) }}
        onPaste={event => { const file = Array.from(event.clipboardData.files).find(item => item.type === 'image/png' || item.type === 'image/jpeg'); if (file) { event.preventDefault(); void readFile(file) } }}
        tabIndex={0} style={{ ...S.card, marginTop: 8 }}>
        <span>{copy.dropImage}</span>
        <label style={{ display: 'block' }}>{copy.textFile}<input aria-label={copy.textFile} type="file" accept=".txt,.md,.eml" disabled={busy || reading} onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; if (file) void readFile(file) }} /></label>
        <label style={{ display: 'block' }}>{copy.imageFile}<input aria-label={copy.imageFile} type="file" accept="image/png,image/jpeg,.png,.jpg,.jpeg" disabled={busy || reading} onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; if (file) void readFile(file) }} /></label>
        <button type="button" style={S.secondaryBtn} disabled={busy || reading || value.materials.length >= MAX_REVIEW_MATERIALS} onClick={() => add({ kind: 'other', status: 'unverified', origin: 'paste', source: copy.pastedSource, text: '' })}>{copy.addText}</button>
      </div>
      {reading ? <p role="status">{copy.reading}</p> : null}
      {materialError ? <p role="alert">{materialError}</p> : null}
      {value.materials.map((item, index) => <div key={index} style={S.card}>
        <strong>{copy.material} {index + 1} · {item.origin === 'screenshot' ? copy.screenshot : item.origin === 'text-file' ? copy.textOrigin : copy.paste}</strong>
        <label style={{ display: 'block' }}>{copy.kind}<select style={S.input} value={item.kind} onChange={event => updateMaterial(index, { kind: event.target.value as ReviewMaterialInput['kind'] })}>{MATERIAL_KINDS.map(kind => <option key={kind} value={kind}>{copy.kinds[kind]}</option>)}</select></label>
        <label style={{ display: 'block' }}>{copy.status}<select style={S.input} value={item.status} onChange={event => updateMaterial(index, { status: event.target.value as ReviewMaterialInput['status'] })}>{MATERIAL_STATUSES.map(status => <option key={status} value={status}>{copy.statuses[status]}</option>)}</select></label>
        <label style={{ display: 'block' }}>{copy.source}<input style={S.input} maxLength={MAX_SCOPE_NAME_CHARS} value={item.source} onChange={event => updateMaterial(index, { source: event.target.value })} /></label>
        {!item.text && item.origin !== 'paste' ? <div style={S.muted}>{copy.manualFallback}</div> : null}
        <label style={{ display: 'block' }}>{item.origin === 'screenshot' ? copy.recognized : copy.body}<textarea style={S.input} rows={4} value={item.text} onChange={event => updateMaterial(index, { text: event.target.value, ...(item.origin === 'screenshot' ? { transcriptionChecked: false } : {}) })} /></label>
        <div style={S.muted}>{item.text.length}/{MAX_MATERIAL_CHARS} {copy.characters}</div>
        {item.origin === 'screenshot' ? <label><input type="checkbox" checked={Boolean(item.transcriptionChecked)} onChange={event => updateMaterial(index, { transcriptionChecked: event.target.checked })} /> {copy.checkText}</label> : null}
        <button type="button" style={S.secondaryBtn} onClick={() => change({ ...current.current, materials: current.current.materials.filter((_, position) => position !== index) })}>{copy.remove}</button>
      </div>)}
      <div style={S.muted}>{copy.totalHelp} {total}/{MAX_CONTEXT_CHARS} {copy.characters} · {copy.remaining} {Math.max(0, MAX_CONTEXT_CHARS - total)}</div>
    </details>
    {stale ? <div role="alert" style={S.card}>{copy.stale} <button type="button" style={S.secondaryBtn} onClick={() => change({ ...value, rules: value.rules.filter(selection => matching.some(rule => rule.id === selection.id && rule.revision === selection.revision)) })}>{copy.clearStale}</button></div> : null}
    {ruleStatus === 'error' && value.rules.length ? <div role="alert" style={S.card}>{copy.stale} <button type="button" style={S.secondaryBtn} onClick={loadRules}>{copy.retry}</button> <button type="button" style={S.secondaryBtn} onClick={() => change({ ...value, rules: [] })}>{copy.clearAll}</button></div> : null}
    <button type="button" className="ccp-btn" style={S.secondaryBtn} onClick={openKnowledge}>{copy.openKnowledge}</button>
  </div>
}

export function FrozenReviewContext({ context, styles: S }: { context: import('../review-context-types.ts').ReviewContextSnapshot; styles: FormStyles }): React.JSX.Element {
  return <details style={S.field}><summary>{copy.frozen}</summary>
    {context.client ? <div>{copy.clientProfile} · {context.client.name}</div> : null}
    <div>{copy.contractTypeName}：{copy.contracts[context.contractType]}{context.industry ? ` · ${copy.industry}：${context.industry}` : ''}</div>
    {reviewMaterials(context).map(item => <div key={item.id} style={S.card}>{copy.kinds[item.kind]} · {copy.statuses[item.status]} · {item.source}<p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{item.text}</p></div>)}
    {context.rules.map(rule => <div key={rule.id} style={S.card}>{rule.title} · v{rule.revision}<div>{copy.preferred}：{rule.preferred}</div><div>{copy.fallback}：{rule.fallback}</div><div>{copy.escalation}：{rule.escalation}</div><div>{copy.source}：{reviewRuleOrigin(rule)}</div></div>)}
  </details>
}
