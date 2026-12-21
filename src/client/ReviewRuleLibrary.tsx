import React, { useEffect, useRef, useState } from 'react'
import {
  CLIENT_PARTY_ROLES, CONTRACT_TYPES, MAX_MATERIAL_CHARS, MAX_SCOPE_NAME_CHARS,
  isClientPartyRole, type ContractType, type ReviewClient, type ReviewRule, type ReviewRuleInput, type ReviewRuleScope,
} from '../review-context-types.ts'
import type { ContractCopilotClient } from './api.ts'
import { browserLocale, reviewContextCopy, reviewRuleOrigin } from './locale.ts'
import { ReviewRuleSource } from './ReviewRuleSource.tsx'
import type { S as WorkbenchStyles } from './Workbench.tsx'

const copy = reviewContextCopy(browserLocale())
type Styles = Pick<typeof WorkbenchStyles, 'card' | 'field' | 'input' | 'muted' | 'btn' | 'secondaryBtn'>

const emptyRule: ReviewRuleInput = {
  scope: 'client', scopeName: '', contractType: 'other',
  title: '', preferred: '', fallback: '', escalation: '', source: '', active: true,
}
type Editor = {
  readonly original?: ReviewRule
  readonly rule: ReviewRuleInput
  readonly clientId: string
  readonly side: string
  readonly bind: boolean
}
type Library = { readonly rules: readonly ReviewRule[]; readonly clients: readonly ReviewClient[] }

export function ReviewRuleLibrary({ client, styles: S }: {
  client: ContractCopilotClient
  styles: Styles
}): React.JSX.Element {
  const [library, setLibrary] = useState<Library>()
  const [scope, setScope] = useState<ReviewRuleScope | ''>('')
  const [query, setQuery] = useState('')
  const [editor, setEditor] = useState<Editor>()
  const [readError, setReadError] = useState('')
  const [saveError, setSaveError] = useState('')
  const [saved, setSaved] = useState('')
  const [reload, setReload] = useState(0)
  const [saving, setSaving] = useState(false)
  const write = useRef<AbortController>()
  useEffect(() => {
    const controller = new AbortController()
    setReadError('')
    setLibrary(undefined)
    void Promise.all([client.listReviewRules(controller.signal), client.listReviewClients(controller.signal)])
      .then(([rules, clients]) => { if (!controller.signal.aborted) setLibrary({ rules, clients }) })
      .catch(error => { if (!controller.signal.aborted) setReadError(String(error)) })
    return () => { controller.abort(); write.current?.abort(); write.current = undefined }
  }, [client, reload])

  const needle = query.trim().toLocaleLowerCase()
  const visible = library?.rules.filter(rule => (!scope || rule.scope === scope)
    && (!needle || [rule.title, rule.scopeName, rule.preferred, reviewRuleOrigin(rule)]
      .some(value => value.toLocaleLowerCase().includes(needle))))
  const ruleFields = (patch: Partial<ReviewRuleInput>): void => {
    setEditor(draft => draft && { ...draft, rule: { ...draft.rule, ...patch } })
  }
  const open = (original?: ReviewRule): void => {
    setSaved('')
    setSaveError('')
    setEditor({ original, rule: original ?? { ...emptyRule, scope: scope || 'client' },
      clientId: original?.binding?.clientId ?? '', side: original?.binding?.partyRole ?? '', bind: !original || Boolean(original.binding) })
  }

  const selectedClient = library?.clients.find(profile => profile.id === editor?.clientId)
  const requiresBinding = Boolean(editor?.bind && !editor.original?.binding && editor.rule.scope === 'client')
  const scopeReady = requiresBinding
    ? Boolean(selectedClient && isClientPartyRole(editor?.side))
    : Boolean(editor?.rule.scopeName.trim())
  const canSave = Boolean(library && editor && scopeReady && editor.rule.title.trim()
    && editor.rule.preferred.trim() && editor.rule.source.trim() && !saving)
  const save = async (): Promise<void> => {
    if (!editor || !canSave || write.current) return
    const controller = new AbortController()
    write.current = controller
    setSaving(true)
    setSaveError('')
    try {
      const { original, rule, side } = editor
      const binding = editor.bind && !original?.binding && rule.scope === 'client' && selectedClient && isClientPartyRole(side)
        ? { clientId: selectedClient.id, partyRole: side } : undefined
      const result = await client.saveReviewRule({
        rule: binding && selectedClient ? { ...rule, scopeName: selectedClient.name } : rule,
        ...(binding && { bindClient: binding }),
        ...(original && { previous: { id: original.id, revision: original.revision } }),
      }, controller.signal)
      if (controller.signal.aborted) return
      setLibrary(current => current && { ...current, rules: [result, ...current.rules.filter(item => item.id !== result.id)] })
      setEditor(undefined)
      setSaved(`${result.title} · v${result.revision}`)
    } catch (error) {
      if (!controller.signal.aborted) setSaveError(String(error))
    } finally {
      if (write.current === controller) { write.current = undefined; setSaving(false) }
    }
  }
  const field = { display: 'block', ...S.field } as const

  return <section aria-label={copy.knowledge} style={{ maxWidth: 940, marginInline: 'auto', padding: '20px clamp(12px, 3vw, 28px)', boxSizing: 'border-box' }}>
    <h2 style={{ margin: '0 0 4px', fontSize: 18 }}>{copy.knowledge}</h2>
    <p style={{ ...S.muted, margin: '0 0 16px' }}>{copy.knowledgeHelp}</p>
    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'end', gap: 8, marginBottom: 12 }}>
      <label style={{ minWidth: 0, flex: '1 1 220px' }}>{copy.knowledgeQuery}
        <input type="search" style={S.input} value={query} onChange={event => setQuery(event.target.value)} />
      </label>
      <label>{copy.scope}
        <select style={S.input} value={scope} onChange={event => setScope(event.target.value as ReviewRuleScope | '')}>
          <option value="">{copy.knowledgeAll}</option><option value="client">{copy.client}</option><option value="industry">{copy.industry}</option>
        </select>
      </label>
      <button type="button" className="ccp-btn" style={S.secondaryBtn} disabled={!library || Boolean(editor)} onClick={() => setReload(n => n + 1)}>{copy.refresh}</button>
      <button type="button" className="ccp-btn" style={S.btn} disabled={!library || Boolean(editor)} onClick={() => open()}>{copy.addRule}</button>
    </div>
    {readError ? <div role="alert" style={S.card}>{copy.knowledgeLoadFailed} <button type="button" style={S.secondaryBtn} onClick={() => setReload(n => n + 1)}>{copy.retry}</button></div> : null}
    {!library && !readError ? <p role="status">{copy.loadingRules}</p> : null}
    {saved ? <p role="status" style={S.muted}>{copy.knowledgeSaved} · {saved}</p> : null}
    {editor ? <form aria-label={editor.original ? copy.edit : copy.addRule} style={S.card} onSubmit={event => { event.preventDefault(); void save() }}>
      <label style={field}>{copy.scope}<select style={S.input} value={editor.rule.scope} disabled={saving || Boolean(editor.original?.binding)}
        onChange={event => ruleFields({ scope: event.target.value as ReviewRuleScope, scopeName: '' })}>
        <option value="client">{copy.client}</option><option value="industry">{copy.industry}</option>
      </select></label>
      {editor.rule.scope === 'client' && editor.original && !editor.original.binding ? <label style={field}>
        <input type="checkbox" checked={editor.bind} disabled={saving} onChange={event => setEditor({ ...editor, bind: event.target.checked })} /> {copy.legacyBind}
      </label> : null}
      {editor.rule.scope === 'client' && editor.bind ? <>
        <label style={field}>{copy.clientProfile}<select style={S.input} value={editor.clientId} disabled={saving || Boolean(editor.original?.binding)}
          onChange={event => setEditor({ ...editor, clientId: event.target.value })}>
          <option value="">{copy.choose}</option>
          {library?.clients.map(profile => <option key={profile.id} value={profile.id}>{profile.name}
            {library.clients.some(other => other.id !== profile.id && other.name === profile.name) ? ` · ${profile.id.slice(0, 8)}` : ''}</option>)}
        </select></label>
        <label style={field}>{copy.knowledgeSide}<select style={S.input} value={editor.side} disabled={saving || Boolean(editor.original?.binding)}
          onChange={event => setEditor({ ...editor, side: event.target.value })}>
          <option value="">{copy.choose}</option>
          {CLIENT_PARTY_ROLES.map((role, index) => <option key={role} value={role}>{index === 0 ? copy.knowledgePartyA : copy.knowledgePartyB}</option>)}
        </select></label>
      </> : <label style={field}>{copy.scopeName}<input style={S.input} maxLength={MAX_SCOPE_NAME_CHARS} value={editor.rule.scopeName} disabled={saving}
        onChange={event => ruleFields({ scopeName: event.target.value })} /></label>}
      <label style={field}>{copy.contractTypeName}<select style={S.input} disabled={saving || Boolean(editor.original?.binding)} value={editor.rule.contractType}
        onChange={event => ruleFields({ contractType: event.target.value as ContractType })}>
        {CONTRACT_TYPES.map(type => <option key={type} value={type}>{copy.contracts[type]}</option>)}
      </select></label>
      {(['title', 'preferred', 'fallback', 'escalation', 'source'] as const).map((name, index) => <label key={name} style={field}>
        {[copy.title, copy.preferredPosition, copy.fallbackPosition, copy.escalationDetails, copy.source][index]}
        <textarea style={S.input} maxLength={name === 'title' || name === 'source' ? MAX_SCOPE_NAME_CHARS : MAX_MATERIAL_CHARS}
          rows={name === 'title' || name === 'source' ? 1 : 2} disabled={saving || (name === 'source' && Boolean(editor.original?.decisionSource))}
          value={editor.rule[name]} onChange={event => ruleFields({ [name]: event.target.value })} />
      </label>)}
      <label style={field}><input type="checkbox" checked={editor.rule.active} disabled={saving} onChange={event => ruleFields({ active: event.target.checked })} /> {copy.enabled}</label>
      {saveError ? <p role="alert" style={{ overflowWrap: 'anywhere' }}>{saveError}</p> : null}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        <button type="submit" className="ccp-btn" style={S.btn} disabled={!canSave}>{copy.save}</button>
        <button type="button" className="ccp-btn" style={S.secondaryBtn} disabled={saving} onClick={() => setEditor(undefined)}>{copy.cancel}</button>
      </div>
    </form> : null}
    {visible?.length === 0 ? <p role="status" style={S.muted}>{library?.rules.length ? copy.knowledgeNoMatch : copy.knowledgeEmpty}</p> : null}
    {visible?.map(rule => <article key={rule.id} style={{ ...S.card, overflowWrap: 'anywhere' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'start', gap: 8 }}>
        <div><strong>{rule.title}</strong><div style={S.muted}>
          {rule.scope === 'client' ? copy.client : copy.industry} · {rule.scopeName} · {copy.contracts[rule.contractType]}
          {rule.binding ? ` · ${rule.binding.partyRole === '甲方' ? copy.knowledgePartyA : copy.knowledgePartyB}` : ''}
          {' · '}v{rule.revision} · {rule.active ? copy.enabled : copy.disabled}
        </div></div>
        <button type="button" className="ccp-btn" style={S.secondaryBtn} disabled={Boolean(editor)} onClick={() => open(rule)}>{copy.edit}</button>
      </div>
      <p style={{ whiteSpace: 'pre-wrap', marginBlock: 8 }}>{rule.preferred}</p>
      {rule.fallback ? <div>{copy.fallback} · {rule.fallback}</div> : null}
      {rule.escalation ? <div>{copy.escalation} · {rule.escalation}</div> : null}
      <div style={S.muted}>{copy.source} · {reviewRuleOrigin(rule)}</div>
      {rule.decisionSource && <ReviewRuleSource key={rule.revision} client={client} rule={rule} />}
    </article>)}
    {library?.clients.length ? <details style={S.card}><summary>{copy.clientProfile}</summary>
      {library.clients.map(profile => <div key={profile.id} style={{ marginBlock: 8 }}><strong>{profile.name}</strong>
        {profile.background ? <div style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{profile.background}</div> : null}
      </div>)}
    </details> : null}
  </section>
}
