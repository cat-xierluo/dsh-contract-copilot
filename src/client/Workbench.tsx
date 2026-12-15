/** Embedded contract-review queue, document view, decisions, and delivery history. */

import { createDocumentReader } from '#dsh-ui-kit/documentReader.mjs'
import { Splitter } from '#dsh-ui-kit/Splitter.mjs'
import { createNarrowWatch } from '#dsh-ui-kit/narrowPane.mjs'
import { renderAsync } from 'docx-preview'
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ListSyncGate, SessionViewCache } from './list-sync.ts'
import type { SidebarFooterActionOwnerProps, SidebarPanelIconOwnerProps } from '@deepseek-ai/dsh-client-ui-sidebar/client'
import { planGeneration, type AutomationStatus, type FindingDecision, type FindingDisposition, type ReviewRoundSource, type SessionState } from '../session-types.ts'
import type {
  DocComment,
  DocumentView,
  FollowupReviewResult,
  SessionBrief,
  SessionDetail,
  WorkbenchState,
} from '../workbench-protocol.ts'
import { CONTRACT_TYPES, isClientPartyRole, type ContractType, type FindingEvidence } from '../review-context-types.ts'
import { ContractCopilotClient, WorkbenchRpcError } from './api.ts'
import { FindingFollowupCard, FindingSources, RememberDecision, type FollowupDraft } from './ReviewFindingContext.tsx'
import { ReviewDesk, ReviewIndex, ReviewPicker, pendingLabel, globalLabel, unavailableLabel, focusLabel, documentPreviewLabel } from './ReviewDesk.tsx'
import { clauseText, linkedCommentFindingAtClause, matchClause, type EngineTarget } from './review-location.ts'
import { ReviewPages } from './ReviewPages.tsx'
import { WordEnginePane } from './WordEnginePane.tsx'
import { ReviewExperiencePanel } from './ReviewExperiencePanel.tsx'
import { EMPTY_CONTEXT, FrozenReviewContext, ReviewContextForm, type ContextDraft } from './ReviewContextForm.tsx'
import { ReviewRuleLibrary } from './ReviewRuleLibrary.tsx'
import {
  automationNoticeSettled,
  decisionChangeCounts,
  decisionPlanKey,
  decisionRequests,
  documentVersionIsVerifiable,
  findingId,
  findingText,
  findingTitle,
  guideStage,
  hasUnsavedDecisions,
  phaseIndex,

  reviewQueueRows,
  type FindingDecisionDraft,
  type GuideStage,
} from './decision-model.ts'
import {
  commentIdFromActivatedElement,
  commentIdFromWordMarker,
  createCommentNavigator,
  createDomNavigationEnvironment,
  simpleCommentNavigationInput,
  wordCommentNavigationInput,
  WORD_VIEW_ACTIVATABLE_SELECTOR,
  type CommentNavigator,
  type CommentNavigationInput,
  type CommentMissReason,
  type CommentResolveResult,
  type CommentViewKind,
  type NavElement,
  type NavNode,
  type NavigationEnvironment,
} from './comment-navigation.ts'
import { browserLocale, COMMENT_MISS_REASON_KEYS, createTranslator, reviewContextCopy, type MessageKey } from './locale.ts'
import { workbenchVisualCss } from './workbench-visual.ts'

const label = createTranslator(browserLocale())
const contextCopy = reviewContextCopy(browserLocale())

const requiredSetup = ['partyRole', 'reviewPurpose', 'reviewIntensity', 'reviewerAuthor', 'reviewerOrganization'] as const
const optionalSetup = ['clientName', 'reviewerDepartment', 'editPolicy', 'deadline', 'priority'] as const
type SetupField = typeof requiredSetup[number] | typeof optionalSetup[number]
type SetupDraft = { readonly key: string; readonly fields: Record<string, string>; readonly context: ContextDraft }

function setupDraftKey(session: SessionDetail['session']): string | undefined {
  if (!session.preflight || session.state !== 'created' || session.intake) return undefined
  return JSON.stringify([session.id, session.preflight.sourceHash, session.updatedAt])
}

const setupChoices: Partial<Record<SetupField, readonly string[]>> = {
  partyRole: ['甲方', '乙方', '中立', '其他'],
  reviewPurpose: ['签约前把关', '谈判修订', '其他'],
  reviewIntensity: ['克制', '常规', '强势'],
  editPolicy: ['revise-first', 'balanced', 'comment-first'],
}
const choiceLabels: Record<string, MessageKey> = {
  '甲方': 'setup.partyA', '乙方': 'setup.partyB', '中立': 'setupChoice.neutral', '其他': 'setupChoice.other',
  '签约前把关': 'setupChoice.preSign', '谈判修订': 'setupChoice.negotiation', '克制': 'setupChoice.restrained',
  '常规': 'setupChoice.standard', '强势': 'setupChoice.firm', 'revise-first': 'setupChoice.revise',
  balanced: 'setupChoice.balanced', 'comment-first': 'setupChoice.comment',
}

function ReviewSetup({ fields, change, confirm, busy, sourceReady, summary, context, contextChange, contextValid, setContextValid, openKnowledge, rulesRevision, client }: {
  fields: Record<string, string>
  change: (field: SetupField, value: string) => void
  confirm: () => void
  busy: boolean
  /** The source document must be readable before settings can be confirmed. */
  sourceReady: boolean
  /** Narrow layouts cannot show the first-read excerpt beside the form. */
  summary?: React.ReactNode
  context: ContextDraft
  contextChange: (value: ContextDraft) => void
  contextValid: boolean
  setContextValid: (valid: boolean) => void
  openKnowledge: () => void
  rulesRevision: number
  client: ContractCopilotClient
}): React.JSX.Element {
  const needsClient = fields.partyRole === '其他' && !context.clientId
  const missingLabels = requiredSetup
    .filter(field => !fields[field]?.trim() || (setupChoices[field] !== undefined && !setupChoices[field]!.includes(fields[field]!)))
    .map(field => label(`setup.${field}`))
  if (!context.contractType) missingLabels.unshift(contextCopy.contractTypeName)
  if (needsClient && !fields.clientName?.trim()) missingLabels.push(label('setup.clientName'))
  const renderField = (field: SetupField): React.JSX.Element => {
    const choices = setupChoices[field]
    const required = requiredSetup.some(key => key === field) || (field === 'clientName' && needsClient)
    return <label key={field} style={{ display: 'block', ...S.field }}>
      {label(`setup.${field}`)}
      {choices ? <select style={S.input} name={field} required={required} value={fields[field] ?? ''} onChange={e => change(field, e.target.value)}>
        <option value="">{label('decision.dispositionPlaceholder')}</option>
        {choices.map(value => <option key={value} value={value}>{label(choiceLabels[value])}</option>)}
      </select> : field === 'priority' ? <textarea className="ccp-field" style={S.input} name={field} rows={3} maxLength={1000} value={fields[field] ?? ''} onChange={e => change(field, e.target.value)} /> : <input className="ccp-field" style={S.input} name={field} required={required} value={fields[field] ?? ''} onChange={e => change(field, e.target.value)} />}
    </label>
  }
  const complete = requiredSetup.every(field => fields[field]?.trim() && (!setupChoices[field] || setupChoices[field]?.includes(fields[field])))
    && (!needsClient || Boolean(fields.clientName?.trim()))
  return <form style={S.card} onSubmit={e => { e.preventDefault(); if (!busy && complete && contextValid && sourceReady) confirm() }}>
    <h3>{label('setup.title')}</h3>
    {summary}
    <label style={{ display: 'block', ...S.field }}>{contextCopy.contractType}
      <select style={S.input} required value={context.contractType}
        onChange={event => contextChange({ ...context, contractType: event.target.value as ContractType | '' })}>
        <option value="">{contextCopy.choose}</option>
        {CONTRACT_TYPES.map(type => <option key={type} value={type}>{contextCopy.contracts[type]}</option>)}
      </select>
    </label>
    {renderField('partyRole')}
    {renderField('reviewPurpose')}
    <ReviewContextForm client={client} value={context} change={contextChange} clientName={fields.clientName ?? ''}
      clientNameField={renderField('clientName')} reviewFocus={renderField('priority')} partyRole={fields.partyRole ?? ''} busy={busy} reportValid={setContextValid} openKnowledge={openKnowledge} rulesRevision={rulesRevision} styles={S} />
    {renderField('reviewIntensity')}
    {renderField('reviewerAuthor')}
    {renderField('reviewerOrganization')}
    <details style={S.field}><summary>{label('setup.optional')}</summary>{optionalSetup.filter(field => field !== 'clientName' && field !== 'priority').map(renderField)}</details>
    <div id="ccp-setup-help" role="status" style={{ ...S.muted, minHeight: 16 }}>
      {!sourceReady ? label('setup.sourcePending') : missingLabels.length > 0 ? label('setup.missing', { fields: missingLabels.join('、') }) : !contextValid ? contextCopy.contextInvalid : null}
    </div>
    <button className="ccp-btn" style={S.btn} type="submit" disabled={busy || !complete || !contextValid || !sourceReady} aria-describedby="ccp-setup-help">{label('setup.confirm')}</button>
  </form>
}

const STATE_KEYS: Record<SessionState, MessageKey> = {
  created: 'state.created',
  intake_done: 'state.intake_done',
  plan_ready: 'state.plan_ready',
  applying: 'state.applying',
  applied: 'state.applied',
  partial: 'state.partial',
  rejected: 'state.rejected',
  failed: 'state.failed',
  delivered: 'state.delivered',
}

const CASE_TONES: Record<SessionState, string> = {
  created: 'neutral', intake_done: 'neutral', plan_ready: 'accent',
  applying: 'accent', applied: 'accent', partial: 'warning',
  rejected: 'danger', failed: 'danger', delivered: 'success',
}

function CaseStatus({ state }: { readonly state: SessionState }): React.JSX.Element {
  return <span className="ccp-tone" data-tone={CASE_TONES[state]}>{label(STATE_KEYS[state])}</span>
}

const TOOL_KEYS: Record<string, MessageKey> = {
  contract_copilot_intake: 'tool.contract_copilot_intake',
  contract_copilot_analyze: 'tool.contract_copilot_analyze',
  contract_copilot_apply: 'tool.contract_copilot_apply',
  contract_copilot_finalize: 'tool.contract_copilot_finalize',
  contract_copilot_resume: 'tool.contract_copilot_resume',
  contract_copilot_recheck: 'tool.contract_copilot_recheck',
}

const AUTOMATION_KEYS: Record<AutomationStatus, MessageKey> = {
  idle: 'automation.idle',
  'running-analysis': 'automation.running-analysis',
  'waiting-decisions': 'automation.waiting-decisions',
  'running-delivery': 'automation.running-delivery',
  failed: 'automation.failed',
  delivered: 'automation.delivered',
}

const DISPOSITION_KEYS: Array<[FindingDisposition, MessageKey]> = [
  ['accept', 'disposition.accept'],
  ['comment-only', 'disposition.comment-only'],
  ['report-only', 'disposition.report-only'],
  ['omit', 'disposition.omit'],
]

type DecisionDrafts = Record<string, FindingDecisionDraft>
const NO_DECISIONS: DecisionDrafts = {}

/**
 * DSH UI theme tokens verified to exist in the shipped 0.1.2-rc.1 client
 * packages (`@deepseek-ai/dsh-client-ui-*` stylesheets and bundles). The host
 * re-maps every alias here per light/dark theme, so styling through this set
 * is what keeps the workbench readable in both modes. Style code below must
 * reference tokens from this list (tests enforce it).
 */
export const DSH_THEME_TOKENS = [
  '--dsw-alias-bg-base',
  '--dsw-alias-bg-layer-1',
  '--dsw-alias-bg-layer-2',
  '--dsw-alias-bg-mask-1',
  '--dsw-alias-border-l2',
  '--dsw-alias-border-l3',
  '--dsw-alias-border-inverted',
  '--dsw-alias-label-primary',
  '--dsw-alias-label-secondary',
  '--dsw-alias-label-tertiary',
  '--dsw-alias-label-primary-inverted',
  '--dsw-alias-interactive-bg-hover',
  '--dsw-alias-interactive-bg-active',
  '--dsw-alias-state-business-primary',
  '--dsw-alias-state-success-primary',
  '--dsw-alias-state-success-secondary',
  '--dsw-alias-state-warn-primary',
  '--dsw-alias-state-warn-secondary',
  '--dsw-alias-state-error-primary',
  '--dsw-alias-state-error-secondary',
  '--dsw-alias-button-primary-fill',
  '--dsw-shadow-lv3',
  '--dsw-mask-blur',
] as const

function token(name: (typeof DSH_THEME_TOKENS)[number], fallback: string): string {
  return `var(${name}, ${fallback})`
}

/**
 * Style keys allowed to carry raw (mode-independent) colors: the document
 * canvas mimics a paper page — the DOCX body renders with its own print-like
 * palette, so it stays light in both themes exactly like Word's page in dark
 * mode. Everything else must go through DSH_THEME_TOKENS.
 */
export const PAPER_COLOR_STYLE_KEYS = ['docFrame'] as const

/** Static workbench styles; every color resolves through a DSH theme token. */
export const S = {
  overlay: { position: 'fixed', inset: 0, background: token('--dsw-alias-bg-mask-1', 'rgba(19, 25, 34, 0.42)'), backdropFilter: token('--dsw-mask-blur', 'blur(2px)'), zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center' },
  panel: { background: token('--dsw-alias-bg-layer-2', '#fff'), color: token('--dsw-alias-label-primary', '#1d1d1b'), border: `1px solid ${token('--dsw-alias-border-inverted', '#e5e3dd')}`, borderRadius: 12, width: 'min(1400px, 97vw)', height: 'min(860px, 94vh)', display: 'flex', flexDirection: 'column', boxShadow: token('--dsw-shadow-lv3', '0 16px 56px rgba(0,0,0,0.28)'), overflow: 'hidden', outline: 'none' },
  head: { display: 'flex', flexShrink: 0, gap: '4px 14px', alignItems: 'center', padding: '10px 14px', borderBottom: `1px solid ${token('--dsw-alias-border-l2', '#e5e3dd')}` },
  title: { flex: '1 1 166px', minWidth: 0, fontWeight: 660, color: token('--dsw-alias-label-primary', '#1d1d1b'), whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' },
  close: { border: 0, background: 'transparent', fontSize: 18, cursor: 'pointer', color: token('--dsw-alias-label-secondary', '#777') },
  body: { display: 'flex', flex: 1, minHeight: 0, minWidth: 0 },
  bodyNarrow: { display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 },
  tabList: { flexShrink: 0, borderBottom: `1px solid ${token('--dsw-alias-border-l2', '#e5e3dd')}` },
  list: { boxSizing: 'border-box', minWidth: 0, overflow: 'auto', padding: 12 },
  doc: { display: 'flex', flex: '1 1 0', overflow: 'hidden', minWidth: 0, padding: '8px 10px',
    background: `color-mix(in srgb, ${token('--dsw-alias-label-primary', '#1d1d1b')} 4%, ${token('--dsw-alias-bg-layer-1', '#faf9f6')})` },
  // Paper canvas exception (see PAPER_COLOR_STYLE_KEYS): print-like page stays light in both themes.
  docFrame: { background: '#fff', color: '#1d1d1b', border: `1px solid ${token('--dsw-alias-border-l2', '#e5e3dd')}`, borderRadius: 6, padding: 'clamp(12px, 3vw, 28px)', lineHeight: 1.8, fontSize: 14, boxSizing: 'border-box', minWidth: 0, maxWidth: '100%', overflowWrap: 'anywhere' },
  paneColumn: { display: 'flex', flexDirection: 'column', flex: 1, minWidth: 0, minHeight: 0 },
  side: { borderLeft: `1px solid ${token('--dsw-alias-border-l2', '#e5e3dd')}` },
  narrowPanel: { flex: 1, minHeight: 0, minWidth: 0, overflow: 'auto', padding: 14 },
  reviewFooter: { flexShrink: 0, maxHeight: '45%', overflow: 'auto', padding: '9px 12px 11px', borderTop: `1px solid ${token('--dsw-alias-border-l2', '#e5e3dd')}`, background: token('--dsw-alias-bg-layer-2', '#fff'), overflowWrap: 'anywhere' },
  row: { width: '100%', minWidth: 0, padding: '8px 40px 8px 9px', borderRadius: 9, cursor: 'pointer', textAlign: 'start', color: 'inherit', background: 'transparent' },
  pill: { display: 'inline-block', padding: '2px 10px', borderRadius: 10, fontSize: 12, background: token('--dsw-alias-interactive-bg-hover', '#eef2fb'), color: token('--dsw-alias-state-business-primary', '#2f5aae') },
  card: { border: `1px solid ${token('--dsw-alias-border-l2', '#e5e3dd')}`, borderRadius: 10, padding: '10px 11px', marginBottom: 8, fontSize: 13 },
  intakeCard: { border: `1px solid ${token('--dsw-alias-state-warn-primary', '#f0e0a0')}`, borderRadius: 7, padding: '10px 12px', marginBottom: 12, fontSize: 13, background: token('--dsw-alias-state-warn-secondary', '#fffbf0') },
  errorStrip: { padding: '7px 18px', background: token('--dsw-alias-state-error-secondary', '#fff0ee'), color: token('--dsw-alias-state-error-primary', '#a53a2d'), fontSize: 12, overflowWrap: 'anywhere' },
  offlineStrip: { padding: '7px 18px', background: token('--dsw-alias-state-warn-secondary', '#fff6e0'), color: token('--dsw-alias-label-primary', '#1d1d1b'), fontSize: 12, overflowWrap: 'anywhere' },
  noticeStrip: { padding: '8px 18px', borderTop: `1px solid ${token('--dsw-alias-border-l2', '#e5e3dd')}`, background: token('--dsw-alias-bg-layer-1', '#faf9f6'), color: token('--dsw-alias-label-primary', '#1d1d1b'), fontSize: 12 },
  field: { marginBottom: 10 },
  input: { boxSizing: 'border-box', minWidth: 0, width: '100%', padding: '7px 8px', border: `1px solid ${token('--dsw-alias-border-l2', '#d9d6cf')}`, borderRadius: 8, background: token('--dsw-alias-bg-layer-1', '#fff'), color: token('--dsw-alias-label-primary', '#1d1d1b'), fontSize: 13 },
  opt: { display: 'inline-block', margin: '0 6px 6px 0', padding: '3px 10px', border: `1px solid ${token('--dsw-alias-border-l3', '#d9d6cf')}`, borderRadius: 12, fontSize: 12, cursor: 'pointer' },
  btn: { background: token('--dsw-alias-button-primary-fill', '#20262e'), color: token('--dsw-alias-label-primary-inverted', '#fff'), border: 0, borderRadius: 8, padding: '7px 12px', fontSize: 13, lineHeight: '18px', fontWeight: 600, cursor: 'pointer' },
  secondaryBtn: { background: 'transparent', color: token('--dsw-alias-label-primary', '#1d1d1b'), border: `1px solid ${token('--dsw-alias-border-l2', '#d9d6cf')}`, borderRadius: 8, padding: '6px 9px', fontSize: 12, lineHeight: '18px', cursor: 'pointer' },
  muted: { color: token('--dsw-alias-label-secondary', '#7b7975'), fontSize: 12 },
  linkBtn: { border: 0, borderRadius: 7, background: 'transparent', padding: '5px 7px', fontSize: 12, lineHeight: '18px', cursor: 'pointer', textDecoration: 'none' },
  successNote: { color: token('--dsw-alias-state-success-primary', '#2f7449'), fontSize: 12 },
  commentBlock: { fontSize: 12, marginBottom: 8, paddingLeft: 6, borderLeft: `2px solid ${token('--dsw-alias-border-l3', '#c9d4ec')}` },
} satisfies Record<string, React.CSSProperties>

/** Sidebar launcher button styles (active state highlights the open queue). */
export function railButtonStyle(active: boolean, wide: boolean): React.CSSProperties {
  return {
    display: 'flex', alignItems: 'center', justifyContent: wide ? 'flex-start' : 'center', gap: 8,
    width: '100%', minWidth: 0, padding: wide ? '7px 10px' : '8px 0', borderRadius: 8,
    border: '1px solid',
    borderColor: active ? token('--dsw-alias-state-business-primary', '#2f5aae') : token('--dsw-alias-border-l2', '#d9d6cf'),
    background: active ? token('--dsw-alias-interactive-bg-active', '#eef2fb') : 'transparent',
    color: token('--dsw-alias-label-primary', '#1d1d1b'), fontSize: 13,
    cursor: 'pointer', textAlign: 'left', position: 'relative',
  }
}

/** Launcher status dot: business accent while a case is in flight, success otherwise. */
export function statusDotStyle(active: boolean, wide: boolean): React.CSSProperties {
  return {
    width: 8, height: 8, borderRadius: 4, flexShrink: 0,
    background: active ? token('--dsw-alias-state-business-primary', '#2f5aae') : token('--dsw-alias-state-success-primary', '#3fae6a'),
    ...(wide ? {} : { position: 'absolute', right: 5, top: 5 }),
  }
}

/** Phase bar colors: error while failing, success for finished, business for the active phase. */
export function progressBarStyle(done: boolean, active: boolean, failed: boolean): { bar: string; label: string } {
  const color = failed && active
    ? token('--dsw-alias-state-error-primary', '#b03a2e')
    : done
      ? token('--dsw-alias-state-success-primary', '#3f8d62')
      : active
        ? token('--dsw-alias-state-business-primary', '#2f5aae')
        : token('--dsw-alias-border-l3', '#c9c6bf')
  return { bar: color, label: color }
}

/** History timeline dot: business accent for the newest entry. */
export function historyDotStyle(latest: boolean): React.CSSProperties {
  return {
    width: 7, height: 7, borderRadius: 4, marginTop: 5,
    background: latest ? token('--dsw-alias-state-business-primary', '#2f5aae') : token('--dsw-alias-border-l3', '#aeb9cf'),
  }
}

/** The selected view uses the primary fill. */
export function viewButton(selected: boolean): React.CSSProperties {
  return {
    ...S.btn,
    padding: '2px 10px',
    fontSize: 12,
    background: selected ? token('--dsw-alias-button-primary-fill', '#2f5aae') : token('--dsw-alias-bg-base', '#fff'),
    color: selected ? token('--dsw-alias-label-primary-inverted', '#fff') : token('--dsw-alias-state-business-primary', '#2f5aae'),
    border: selected ? '1px solid transparent' : `1px solid ${token('--dsw-alias-border-l3', '#c9d4ec')}`,
  }
}

/**
 * Document-scoped styles. All colors here sit on the paper canvas
 * (S.docFrame), which is intentionally mode-independent, so these stay static
 * like the tracked-change marks in Word — including the comment-navigation
 * flash, which must read on the light page in both themes. The
 * narrow-viewport media query is gone: narrow layouts are driven by the
 * explicit pane control instead.
 */
/** Localized family name of the Song face, used on Windows systems set to Chinese. */
const SONG_LOCALIZED = '\u5b8b\u4f53'

export const insDelCss = `
  .ccp-docx-simple img, .ccp-docx-simple table { max-width:100%; }
  .ccp-docx-simple table { table-layout:fixed; width:100%; }
  .ccp-docx-word .docx-wrapper {
    padding:8px 8px 0; width:max-content; margin-inline:auto;
    background:transparent;
  }
  .ccp-docx-word .docx-wrapper > section.docx {
    margin-block-end:12px; box-shadow:0 0 0 1px #d7dbe1, 0 2px 5px #252c401a;
    font-family:-apple-system, system-ui, "Segoe UI", "SimSun", "${SONG_LOCALIZED}", "Songti SC", "STSong", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Helvetica Neue", Helvetica, Arial, sans-serif;
  }
  .ccp-reader-host, .ccp-reader-host > section, .ccp-reader-host > section > div:last-child {
    display:flex; flex-direction:column; flex:1 1 0; min-height:0;
  }
  .ccp-reader-host [data-review-scroll] { flex:1 1 0; min-height:0; overflow:auto; overscroll-behavior:contain; }
  .ccp-docx-word[data-word-layout="reading"] .docx-wrapper { box-sizing:border-box; width:100%; }
  .ccp-docx-word[data-word-layout="reading"] .docx-wrapper > section.docx {
    width:100% !important; min-height:0 !important; padding:24px clamp(12px, 4%, 28px) !important;
    overflow-wrap:anywhere;
  }
  .ccp-docx-word[data-word-layout="reading"] section.docx > article { column-count:auto !important; }
  .ccp-docx-word[data-word-layout="reading"] section.docx :is(img, table) { max-width:100%; }
  .ccp-docx-word .docx-wrapper [data-review-clause], .ccp-doc [data-review-clause] { cursor:pointer; }
  .ccp-docx-word .docx-wrapper p[data-current-clause], .ccp-doc p[data-current-clause] { background:#eaf1ff !important; outline:4px solid #eaf1ff; box-shadow:-7px 0 #3867d8; }
  .ccp-docx-word .docx-wrapper ins, .ccp-docx-word .docx-wrapper ins span { color:#087258 !important; }
  .ccp-docx-word .docx-wrapper del, .ccp-docx-word .docx-wrapper del span { color:#a24238 !important; }
  .ccp-docx-word .docx-wrapper ins { text-decoration:underline #1d8348; text-underline-offset:2px; }
  .ccp-docx-word .docx-wrapper del { text-decoration:line-through #b03a2e; }
  .ccp-doc ins.cc-ins { color:#1d8348; background:#e6f3ec; text-decoration:underline; }
  .ccp-doc del.cc-del { color:#b03a2e; background:#f9e6e3; text-decoration:line-through; }
  .ccp-doc sup.cc-comment { color:#2f5aae; cursor:help; margin:0 1px; }
  .ccp-btn:disabled { opacity: 0.45; cursor: default; }
  .ccp-field::placeholder { color: ${token('--dsw-alias-label-tertiary', '#a8a6a1')}; }
  .ccp-docx-word :is(.docx-comment-ref, .docx_commentreference)[role=button] {
    display:inline-flex; position:relative; box-sizing:border-box; inline-size:1rem; block-size:.7rem;
    border:1px solid #2f5aae; border-radius:3px; cursor:pointer; color:transparent; font-size:0;
    background:#eef3ff; vertical-align:middle; margin-inline:.2rem;
  }
  .ccp-docx-word :is(.docx-comment-ref, .docx_commentreference)[role=button]::after {
    content:''; position:absolute; inset-inline-start:3px; inset-block-end:-3px;
    inline-size:4px; block-size:4px; border-inline-start:1px solid #2f5aae;
    border-block-end:1px solid #2f5aae; transform:skewY(-28deg); background:#eef3ff;
  }
  .ccp-docx-word .docx-comment-ref[role=button]:hover~.docx-comment-popover { display:none; }
  .ccp-docx-word :is(.docx-comment-ref, .docx_commentreference):focus-visible { outline:2px solid var(--dsw-alias-state-business-primary, #2f5aae); outline-offset:1px; }
  .ccp-doc .cc-comment-flash, .ccp-docx-word .cc-comment-flash { background:#fdf2cc; outline:2px solid #d7b766; outline-offset:1px; }
`

// ---------------------------------------------------------------------------
// Comment navigation model (CC-V4-003): sidebar entries drive in-document
// navigation through a single comment navigator per document pane.
// ---------------------------------------------------------------------------

/**
 * renderAsync options for the Word view. `renderComments: true` makes
 * docx-preview emit the comment markers the navigator anchors on — in either
 * of the two 0.4.0 forms (native `.docx-comment-ref` bubbles, or the empty
 * `.docx_commentreference` run-style placeholder that real reviewed DOCXes
 * produce; see comment-navigation.ts). `className: 'docx'` is passed
 * explicitly: docx-preview interpolates every document-side class as
 * `${options.className}-…` (and derives the placeholder from the
 * CommentReference style name), so pinning it here — rather than relying on
 * the library's `defaultOptions` merge — is what keeps both marker classes
 * and the anchors built on them stable across docx-preview upgrades (0.4.0
 * dist verified).
 */
export function wordRenderOptions(): {
  className: string
  renderComments: boolean
  renderChanges: boolean
  renderFootnotes: boolean
  ignoreLastRenderedPageBreak: boolean
  experimental: boolean
  useBase64URL: boolean
} {
  return {
    className: 'docx',
    renderComments: true,
    renderChanges: true,
    renderFootnotes: true,
    ignoreLastRenderedPageBreak: false,
    experimental: true,
    useBase64URL: true,
  }
}

const SONG_FACES: ReadonlyArray<string> = ['"SimSun"', `"${SONG_LOCALIZED}"`, '"Songti SC"', '"STSong"']
const CJK_FONT_SUBSTITUTES: ReadonlyArray<readonly [RegExp, ReadonlyArray<string>]> = [
  [/仿宋|FangSong/i, ['"FangSong"', '"仿宋_GB2312"', '"STFangsong"']],
  [/楷体|KaiTi/i, ['"KaiTi"', '"楷体_GB2312"', '"Kaiti SC"', '"STKaiti"']],
  [/黑体|SimHei/i, ['"SimHei"', '"Heiti SC"', '"STHeiti"', '"PingFang SC"']],
  [/雅黑|YaHei|等线|DengXian/i, ['"Microsoft YaHei"', '"DengXian"', '"PingFang SC"']],
  [/宋体|SimSun/i, SONG_FACES],
]
const CJK_CAPABLE_FONTS = /PingFang|Hiragino|YaHei|JhengHei|DengXian|Gothic|Meiryo|Noto (Sans|Serif) (CJK|SC|TC)|Source Han|Arial Unicode/i

/**
 * Word pairs a Latin font with an East Asian font for the same run. The
 * renderer only emits the Latin name unless the run names both, so Chinese
 * text would fall back to the system sans-serif. Append local equivalents
 * after the declared families: declared fonts keep priority, and a document
 * that names no East Asian font gets the serif Song face Word uses by default.
 */
export function wordFontStack(family: string): string {
  const names = family.split(',').map(name => name.trim().replace(/^['"]|['"]$/g, '')).filter(name => name !== '')
  if (names.length === 0) return family
  const extra: string[] = []
  let cjkCapable = false
  for (const name of names) {
    const group = CJK_FONT_SUBSTITUTES.find(([pattern]) => pattern.test(name))
    if (group) {
      cjkCapable = true
      for (const substitute of group[1]) if (!names.includes(substitute.replace(/^['"]|['"]$/g, '')) && !extra.includes(substitute)) extra.push(substitute)
    } else if (CJK_CAPABLE_FONTS.test(name)) cjkCapable = true
  }
  if (!cjkCapable) for (const substitute of SONG_FACES) if (!extra.includes(substitute)) extra.push(substitute)
  return extra.length === 0 ? family : `${family}, ${extra.join(', ')}`
}

function applyWordFontStacks(root: HTMLElement): void {
  for (const element of root.querySelectorAll<HTMLElement>('[style*="font-family"]')) {
    const declared = element.style.fontFamily
    if (declared === '') continue
    element.style.fontFamily = wordFontStack(declared)
  }
  for (const sheet of root.querySelectorAll('style')) {
    if (sheet.textContent?.includes('font-family')) sheet.textContent = wordStyleText(sheet.textContent)
  }
}

/** Rewrite every `font-family` declaration of the renderer's style sheet. */
export function wordStyleText(css: string): string {
  if (css.trimStart().startsWith('@font-face')) return css
  return css.replace(/font-family:\s*([^;}]+?)(\s*!important)?(?=[;}])/g,
    (_match, value: string, important?: string) => `font-family: ${wordFontStack(value.trim())}${important ?? ''}`)
}

/** React holder class for the rendered Word (docx-preview) document. */
export const WORD_VIEW_HOLDER_CLASS = 'ccp-docx-word'
/** React holder classes for the simple (Host-rendered) document. */
export const SIMPLE_VIEW_HOLDER_CLASS = 'ccp-doc ccp-docx-simple'

/** Pick the navigation input that matches the currently displayed view. */
export function commentNavigationInputFor(comment: DocComment, view: 'word' | 'simple'): CommentNavigationInput {
  return view === 'word' ? wordCommentNavigationInput(comment) : simpleCommentNavigationInput(comment)
}

/**
 * One sidebar-driven forward navigation against the displayed view root. The
 * view-bound options must ride along with the call — the navigator is shared
 * by both views and viewless, while the simple view addresses elements stamped
 * `data-cc-anchor` (not the navigator's default attribute name). Dropping
 * `input.options` here is what silently broke every simple-view jump once.
 */
export function executeNavigationRequest(
  navigator: CommentNavigator,
  root: NavElement,
  comment: DocComment,
  view: 'word' | 'simple',
): CommentResolveResult {
  const input = commentNavigationInputFor(comment, view)
  return navigator.navigate(root, input.anchor, input.options)
}

/** Localized miss status text for a structured navigation miss reason. */
export function commentMissStatusText(reason: CommentMissReason): string {
  return label(COMMENT_MISS_REASON_KEYS[reason])
}

/**
 * Cleanup rule: the navigator's in-flight highlight is dropped whenever any of
 * these inputs changes (session switch, view switch/re-render) or on unmount —
 * i.e. whenever the DOM it holds references to may be replaced.
 */
export const NAVIGATOR_RESET_INPUTS = ['session', 'view', 'render'] as const

/** Reset key bundling every navigator-resetting input; a change forces cleanup. */
export function navigatorResetKey(sessionId: string, view: 'word' | 'simple', renderVersion: number): string {
  return `${sessionId}::${view}::${String(renderVersion)}`
}

// ---------------------------------------------------------------------------
// Reverse navigation (CC-V4-003): document marker clicks land back on the
// sidebar comment entry — select it, surface it, scroll to it, focus it.
// ---------------------------------------------------------------------------

/**
 * Stable data attribute identifying a sidebar comment entry button (keyed by
 * DocComment.id). Together with the button registry below it gives the
 * document→sidebar direction a testable DOM mapping.
 */
export const COMMENT_ENTRY_DATA_ATTRIBUTE = 'data-cc-comment-entry'

export interface CommentEntryAttributes {
  readonly 'data-cc-comment-entry': string
}

/** Attributes to spread on one sidebar comment entry button. */
export function commentEntryAttributes(id: string): CommentEntryAttributes {
  return { [COMMENT_ENTRY_DATA_ATTRIBUTE]: id }
}

/** Button-node registry for sidebar comment entries, keyed by DocComment.id. */
export type CommentButtonRegistry = Map<string, HTMLButtonElement | null>

/** ref-callback body: register the mounted node, drop the entry once unmounted. */
export function upsertCommentButtonRef(registry: CommentButtonRegistry, id: string, node: HTMLButtonElement | null): void {
  if (node === null) registry.delete(id)
  else registry.set(id, node)
}

/** Sidebar comment entry; the selected row uses the themed active surface. */
export function commentRowStyle(selected: boolean): React.CSSProperties {
  return {
    ...S.commentBlock, display: 'block', width: '100%', border: 0, textAlign: 'left', color: 'inherit',
    cursor: 'pointer',
    background: selected ? token('--dsw-alias-interactive-bg-active', '#eef2fb') : 'transparent',
  }
}

/**
 * Reverse-hit match. The two id spaces never mix: a Word-view hit carries the
 * OOXML w:id and matches DocComment.id, a simple-view hit carries the
 * content-derived anchorId and matches DocComment.anchorId.
 */
export function findDocCommentByRefId(
  comments: readonly DocComment[],
  view: 'word' | 'simple',
  refId: string,
): DocComment | undefined {
  const matches = comments.filter(comment => (view === 'word' ? comment.id : comment.anchorId) === refId)
  return matches.length === 1 ? matches[0] : undefined
}

/** Body length after which the sidebar excerpt is cut (visible row and aria name share it). */
export const COMMENT_TEXT_LIMIT = 120

/** Sidebar body excerpt: cut at the limit with an ellipsis, shorter text verbatim. */
export function commentBodyExcerpt(text: string): string {
  return text.length > COMMENT_TEXT_LIMIT ? `${text.slice(0, COMMENT_TEXT_LIMIT)}…` : text
}

/** Author without the role suffix — the same convention as the sidebar's visible row (`张三｜法务` → `张三`). */
export function authorShortName(author: string): string {
  return author.split('｜')[0] ?? author
}

/** Stable accessible name: author short name + body excerpt — never the body alone. */
export function commentAriaLabel(comment: DocComment): string {
  const name = authorShortName(comment.author)
  const excerpt = commentBodyExcerpt(comment.text)
  return name === '' ? excerpt : `${name}｜${excerpt}`
}

/** One sidebar comment entry button, fully derived from data (no JSX needed to test it). */
export interface SidebarCommentEntry {
  readonly comment: DocComment
  readonly attributes: CommentEntryAttributes
  readonly ariaLabel: string
  readonly selected: boolean
}

/**
 * One entry per DocComment — deliberately untruncated. An earlier
 * `slice(0, 12)` broke the reverse direction: a document hit for comment 13+
 * found no sidebar button to select or focus, dead-ending the loop.
 */
export function sidebarCommentEntries(comments: readonly DocComment[], selectedCommentId: string | undefined): readonly SidebarCommentEntry[] {
  return comments.map(comment => ({
    comment,
    attributes: commentEntryAttributes(comment.id),
    ariaLabel: commentAriaLabel(comment),
    selected: comment.id === selectedCommentId,
  }))
}

/** Comments in the selected paragraph are expanded together; other paragraphs stay grouped. */
export function splitSelectedCommentGroup(comments: readonly DocComment[], selectedCommentId: string | undefined): {
  readonly selectedGroup: readonly DocComment[]
  readonly otherGroups: readonly (readonly DocComment[])[]
} {
  const groups = commentParagraphGroups(comments)
  const selectedGroup = groups.find(group => group.some(comment => comment.id === selectedCommentId)) ?? []
  return { selectedGroup, otherGroups: groups.filter(group => group !== selectedGroup) }
}

/** Pure transition for a sidebar comment click: select the entry, queue a fresh request (re-clicks re-run). */
export function commentOpenUpdate(
  previousSeq: number,
  comment: DocComment,
): { navigationRequest: { comment: DocComment; seq: number }; selectedCommentId: string } {
  return {
    navigationRequest: { comment, seq: previousSeq + 1 },
    selectedCommentId: comment.id,
  }
}

/** Navigation state owned by exactly one selected session; the button registry is a ref, cleared alongside. */
export const SESSION_NAVIGATION_RESET_KEYS = ['navigationRequest', 'selectedCommentId', 'commentFocusSeq', 'commentButtonRegistry'] as const

/** Settable half of the session-activation reset (`commentButtonRefs.current.clear()` covers the registry). */
export function sessionNavigationReset(): { navigationRequest: undefined; selectedCommentId: undefined; commentFocusSeq: 0 } {
  return { navigationRequest: undefined, selectedCommentId: undefined, commentFocusSeq: 0 }
}

/**
 * Activation guard: activating the already-selected session is an idempotent
 * no-op (`false`). The activation reset restarts the request seq at 1, but a
 * repeated activation leaves WordPane's `sessionId` — and with it the
 * session-keyed handled watermark — untouched, so resetting here would mint
 * `A::1` again and the next first click on the same comment would be swallowed
 * as already handled. First selection (no current session) and any switch to
 * another session still activate.
 */
export function shouldActivateSession(currentId: string | undefined, nextId: string): boolean {
  return currentId !== nextId
}

/** Decision of the render-ready gate for one pending navigation request. */
export type NavigationGateDecision = 'skip' | 'hold' | 'execute'

/**
 * Handled watermark for one navigation request, keyed by its session. Seq
 * restarts at 1 whenever the parent clears the request on session switch, so
 * an unkeyed seq watermark could swallow the new session's first click
 * (WordPane is reused across session switches, not remounted).
 */
export function navigationRequestKey(sessionId: string, seq: number): string {
  return `${sessionId}::${String(seq)}`
}

/** Page layout and continuous reflow do not share pixel offsets; crossing the engine
 *  boundary re-reveals the active clause instead of restoring a scroll top. */
export function readersShareLayout(from: string, to: string): boolean {
  return from !== 'engine' && to !== 'engine'
}

/**
 * Gate for sidebar-driven navigation (CC-V4-003). A request runs at most once
 * per (session, seq): the handled watermark is session-keyed (see
 * `navigationRequestKey`), so repeated clicks get a fresh seq and still run,
 * and a switch to another session can never be swallowed by the previous
 * session's watermark. In the word view a request additionally waits until
 * renderAsync has committed the document DOM: `hold` keeps it pending and the
 * owning effect re-runs when rendering completes. That is what stops a
 * narrow-layout click from operations (which mounts a fresh WordPane
 * mid-render) from missing against an empty document. The simple view commits
 * its DOM synchronously with the mode switch, so it never holds.
 */
export function navigationGateFor(
  request: { readonly seq: number } | undefined,
  view: 'word' | 'simple',
  wordReady: boolean,
  handledKey: string | null,
  sessionId: string,
): NavigationGateDecision {
  if (request === undefined) return 'skip'
  if (handledKey === navigationRequestKey(sessionId, request.seq)) return 'skip'
  if (view === 'word' && !wordReady) return 'hold'
  return 'execute'
}

/** The handled watermark plus the session that minted it — one WordPane lifetime. */
export interface HandledNavigationWatermark {
  readonly session: string
  readonly handledKey: string | null
}

/**
 * Lifecycle sync run before the navigation gate on every effect pass: a
 * handled watermark belongs to exactly one session, so whenever the pane's
 * session changes it is dropped. `navigationRequestKey` alone cannot see the
 * A→B→A round trip — returning to A produces the same `A::1` string — but the
 * parent restarts seq at 1 on every activation reset while a reused WordPane
 * keeps its state, so a watermark carried across the switch would swallow A's
 * own next first click.
 */
export function navigationWatermarkTransition(
  sessionId: string,
  previous: HandledNavigationWatermark | undefined,
): HandledNavigationWatermark {
  if (previous !== undefined && previous.session === sessionId) return previous
  return { session: sessionId, handledKey: null }
}

// ---------------------------------------------------------------------------
// Word-view placeholder entry points: docx-preview's run-style placeholder
// (`.docx_commentreference`, an empty span) is upgraded after renderAsync into
// a visible, perceivable, keyboard-operable comment entry. All rules and
// listeners stay scoped to the Word holder — never document-wide.
// ---------------------------------------------------------------------------

/** Structural element face: real DOM Elements satisfy it, tests use recording fakes. */
export interface EnhanceableMarker {
  getAttribute(name: string): string | null
  setAttribute(name: string, value: string): void
  textContent: string
  /** Adjacent previous node — only its textContent matters for id recovery. */
  readonly previousSibling: { readonly textContent: string | null } | null
}

export interface EnhanceableMarkerRoot {
  querySelectorAll(selector: string): ArrayLike<EnhanceableMarker>
}

/** Entry glyph; matches docx-preview's native bubble so both forms read the same. */
export const WORD_COMMENT_MARKER_GLYPH = '💬'

/**
 * Give resolvable Word comment references and run-style placeholders a tab stop
 * and an accessible name. Leave unresolvable markers untouched and preserve any
 * content the renderer provided.
 */
export function enhanceWordCommentMarkers(root: EnhanceableMarkerRoot, ariaLabel: string): number {
  const markers = root.querySelectorAll(WORD_VIEW_ACTIVATABLE_SELECTOR)
  let enhanced = 0
  for (let index = 0; index < markers.length; index += 1) {
    const marker = markers[index]
    if (marker === undefined) continue
    if (commentIdFromWordMarker(marker) === null) continue
    marker.setAttribute('role', 'button')
    marker.setAttribute('tabindex', '0')
    marker.setAttribute('aria-label', ariaLabel)
    marker.setAttribute('title', ariaLabel)
    if (marker.textContent === '') marker.textContent = WORD_COMMENT_MARKER_GLYPH
    enhanced += 1
  }
  return enhanced
}

/** Activation keys for the enhanced entry: Enter and Space, exactly as for a native button. */
export function isCommentActivationKey(key: string): boolean {
  return key === 'Enter' || key === ' '
}

/**
 * One reverse-activation path shared by click and keyboard: resolve the event
 * target through `commentIdFromActivatedElement` and report whether it hit.
 * Callers react on `true` (the keyboard caller also preventDefaults, so Space
 * keeps scrolling everywhere else).
 */
export function activateCommentFromTarget(
  env: NavigationEnvironment,
  root: NavElement,
  target: NavNode | null,
  view: CommentViewKind,
  onActivated: (view: CommentViewKind, refId: string, target: NavNode | null) => void,
): boolean {
  if (target === null) return false
  const refId = commentIdFromActivatedElement(env, root, target, view)
  if (refId === null) return false
  onActivated(view, refId, target)
  return true
}

export const OPERATIONS_SECTIONS = ['guide', 'status', 'deliverables', 'decisions', 'intake', 'recheck', 'history'] as const
export const DELIVERY_SECTIONS = ['deliverables', 'decisions', 'recheck', 'history', 'guide', 'status', 'intake'] as const
export const WORKBENCH_SECTIONS = ['tasks', 'document', ...OPERATIONS_SECTIONS] as const
export type WorkbenchSectionId = typeof WORKBENCH_SECTIONS[number]

export const NARROW_TABS = [
  { id: 'document' },
  { id: 'operations' },
] as const

export type WorkbenchPane = typeof NARROW_TABS[number]['id']

export const NARROW_BREAKPOINT_PX = 840
export const RECORD_DOCK_BREAKPOINT_PX = 1280
export const WORD_READING_WIDTH_PX = 600
export const WORD_PAPER_MIN_SCALE = 0.95

export type WorkbenchTier = 'narrow' | 'wide' | 'dock'

export function workbenchTier(width: number): WorkbenchTier {
  if (width <= NARROW_BREAKPOINT_PX) return 'narrow'
  return width > RECORD_DOCK_BREAKPOINT_PX ? 'dock' : 'wide'
}

export type WordLayout = 'paper' | 'reading'

export function wordLayoutFor(width: number, paperOnly: boolean, naturalWidth = WORD_READING_WIDTH_PX): WordLayout {
  return paperOnly || (width >= WORD_READING_WIDTH_PX && naturalWidth * WORD_PAPER_MIN_SCALE <= width) ? 'paper' : 'reading'
}

/** Neighbor pane for arrow-key tab movement, wrapping around both ends. */
export function adjacentPaneId(current: WorkbenchPane, offset: number): WorkbenchPane {
  const ids = NARROW_TABS.map(tab => tab.id)
  const index = ids.indexOf(current)
  return ids[(index + offset % ids.length + ids.length) % ids.length]
}

// ---------------------------------------------------------------------------
// Dialog focus model: deterministic initial focus, Tab containment, Escape
// gating, and focus return to the launcher.
// ---------------------------------------------------------------------------

/** Focusable selector used for Tab containment (`[disabled]` nodes are skipped). */
export const FOCUSABLE_SELECTOR = [
  'button:not([disabled])',
  'summary',
  'a[href]',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ')

/**
 * Deterministic dialog focus policy: focus lands on the dialog panel itself
 * (its accessible label announces the dialog without pre-triggering any
 * control), the launcher regains focus on close, and Escape is ignored while
 * a command is in flight so a mid-flight notice cannot be dismissed blindly.
 */
export const DIALOG_FOCUS_POLICY = {
  initial: 'panel',
  restore: 'launcher',
  escapeGatedByBusy: true,
} as const

/**
 * Wrap-around Tab target over `count` focusables. `index === -1` means focus
 * currently sits outside the list (enter at the leading edge for Tab, the
 * trailing edge for Shift+Tab). Returns -1 only when the list is empty.
 */
export function wrapIndex(count: number, index: number, shift: boolean): number {
  if (count <= 0) return -1
  if (index < 0 || index >= count) return shift ? count - 1 : 0
  return (index + (shift ? -1 : 1) + count) % count
}

/** Escape closes the workbench only when no command is in flight. */
export function escapeClosesDialog(commandBusy: boolean): boolean {
  return !commandBusy
}

/** Private face supplied by this plugin's sidebar slot registration. */
export interface WorkbenchFace {
  readonly client: ContractCopilotClient
}

/** The host owns the global panel button and its selected state. */
export function ContractPanelIcon({ size }: SidebarPanelIconOwnerProps): React.JSX.Element {
  return <span aria-hidden="true" style={{ fontSize: size }}>📋</span>
}

/** Same workbench in the official main column, without a modal mask. */
export function WorkbenchPage({ client, onClose }: WorkbenchFace & { readonly onClose: () => void }): React.JSX.Element {
  return <Workbench client={client} onClose={onClose} presentation="page" />
}

export type RailEntryButtonProps = SidebarFooterActionOwnerProps & WorkbenchFace

/** Official sidebar footer action opening the Contract Copilot workbench. */
export function RailEntryButton({ client, wide }: RailEntryButtonProps): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [latest, setLatest] = useState<SessionBrief | undefined>(undefined)
  const buttonRef = useRef<HTMLButtonElement | null>(null)
  const wasOpen = useRef(false)
  useEffect(() => {
    let alive = true
    const load = async (): Promise<void> => {
      try {
        const data = await client.state()
        if (alive) setLatest(data.sessions[0])
      } catch {
        if (alive) setLatest(undefined)
      }
    }
    void load()
    const timer = setInterval(() => { void load() }, 8_000)
    return () => { alive = false; clearInterval(timer) }
  }, [client])
  useEffect(() => {
    if (open) { wasOpen.current = true; return }
    if (!wasOpen.current) return
    wasOpen.current = false
    buttonRef.current?.focus()
  }, [open])
  const active = latest !== undefined && latest.state !== 'delivered'
  const title = latest === undefined
    ? label('workbench.railTitle')
    : label('workbench.railTitleWithState', {
        contractName: latest.contractName,
        state: label(STATE_KEYS[latest.state]),
      })
  return (
    <>
      <button
        ref={buttonRef}
        aria-label={label('workbench.openAria')}
        aria-haspopup="dialog"
        aria-expanded={open}
        type="button"
        title={title}
        onClick={() => setOpen(true)}
        style={railButtonStyle(active, wide)}
      >
        <span aria-hidden="true" style={{ fontSize: 16 }}>📋</span>
        {wide ? <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{label('workbench.railLabel')}</span> : null}
        {latest !== undefined ? <span aria-hidden="true" style={statusDotStyle(active, wide)} /> : null}
      </button>
      {open ? <Workbench client={client} onClose={() => setOpen(false)} /> : null}
    </>
  )
}

const DocumentReader = createDocumentReader(React)

function FileLink({ href, primary, children }: {
  readonly href: string
  readonly primary?: boolean
  readonly children: string
}): React.JSX.Element {
  return <a className="ccp-file-link" data-primary={primary} href={href} download>
    <span className="ccp-file-mark" aria-hidden="true" />{children}<span className="ccp-download-mark" aria-hidden="true">↓</span>
  </a>
}

function ReadingMenu({ children }: { children: React.ReactNode }): React.JSX.Element {
  return <details className="ccp-reader-more" onBlur={event => {
    if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) event.currentTarget.open = false
  }} onKeyDown={event => {
    if (event.key !== 'Escape' || !event.currentTarget.open) return
    event.preventDefault()
    event.stopPropagation()
    event.currentTarget.open = false
    event.currentTarget.querySelector<HTMLElement>('summary')?.focus()
  }}>
    <summary className="ccp-sub">{label('doc.readingOptions')}</summary>
    <div className="ccp-reader-menu">{children}</div>
  </details>
}

/** Render the authentic DOCX package, with a safe Host-rendered fallback. */
function WordPane(props: {
  client: ContractCopilotClient
  sessionId: string
  variant: NonNullable<DocumentView['variant']>
  draftId?: string
  documentSha256?: string
  fallbackHtml: string
  label: string
  onPages?: () => void
  onEngine?: () => void
  visible: boolean
  draftAnchor?: {
    key: string
    id: string
    rows: ReturnType<typeof reviewQueueRows>
    evidence: SessionDetail['findingEvidence']
    pick: (id: string) => void
    report: (message?: string) => void
  }
  sourceQuote?: { readonly text: string }
  focusSourceQuote: boolean
  compactReading?: boolean
  /** Pending sidebar-driven navigation request; a new seq triggers navigation. */
  navigationRequest?: { readonly comment: DocComment; readonly seq: number }
  fitWidth: boolean
  onToggleFit: () => void
  textOnly: boolean
  onToggleText: (textOnly: boolean) => void
  scrollRef: React.RefObject<HTMLDivElement>
  onScrollPosition: (top: number) => void
  onReady: () => void
  savedScrollTop?: number
  /** Called with a localized message when a navigation request misses. */
  onNavigationMiss?: (message: string) => void
  onCommentLocated?: (refId: string, target: NavNode, rendered: 'word' | 'simple') => void
  /** Called with (view, ref id) when a rendered comment marker is clicked in the document. */
  onCommentRefActivated?: (view: 'word' | 'simple', refId: string, target: NavNode | null) => void
  toolbarAfter?: React.ReactNode
  locateLabel?: string
}): React.JSX.Element {
  const wordHolder = useRef<HTMLDivElement | null>(null)
  const simpleHolder = useRef<HTMLDivElement | null>(null)
  const envRef = useRef<NavigationEnvironment | null>(null)
  const navigatorRef = useRef<CommentNavigator | null>(null)
  const watermarkRef = useRef<HandledNavigationWatermark | undefined>(undefined)
  const readyCallback = useRef(props.onReady)
  readyCallback.current = props.onReady
  const [error, setError] = useState<string | undefined>(undefined)
  const [renderVersion, setRenderVersion] = useState(0)
  const [wordReady, setWordReady] = useState(false)
  const { fitWidth } = props
  const kind = props.variant === 'draft' ? 'draft-reviewed' : props.variant
  const fileUrl = props.client.downloadUrl(props.sessionId, kind, props.draftId, props.documentSha256)
  const mode = props.textOnly || error !== undefined ? 'simple' : 'word'
  const [quoteStatus, setQuoteStatus] = useState<{ request: NonNullable<typeof props.sourceQuote>; message: string }>()
  const handledQuote = useRef<typeof props.sourceQuote>(undefined)

  const getEnvironment = (): NavigationEnvironment => {
    if (envRef.current === null) envRef.current = createDomNavigationEnvironment(document)
    return envRef.current
  }

  const getNavigator = (): CommentNavigator => {
    if (navigatorRef.current === null) navigatorRef.current = createCommentNavigator(getEnvironment())
    return navigatorRef.current
  }

  useEffect(() => {
    const controller = new AbortController()
    let alive = true
    // Every (re)render invalidates the word DOM; navigation stays held until
    // renderAsync commits the new one (see navigationGateFor).
    setWordReady(false)
    const run = async (): Promise<void> => {
      try {
        setError(undefined)
        const response = await fetch(fileUrl, { signal: controller.signal })
        if (!response.ok) throw new Error(`HTTP ${String(response.status)}`)
        const blob = await response.blob()
        const container = wordHolder.current
        if (!alive || container === null) return
        // A renderer cannot be aborted. Commit from a detached holder only if
        // this request still owns the current session; late renders never overwrite B.
        const staging = document.createElement('div')
        await renderAsync(blob, staging, undefined, wordRenderOptions())
        if (!alive || controller.signal.aborted) return
        container.replaceChildren(...staging.childNodes)
        // Both DOCX reference shapes must be usable before the document is ready.
        enhanceWordCommentMarkers(container, label('doc.commentMarker'))
        applyWordFontStacks(container)
        if (alive) setWordReady(true)
      } catch (caught) {
        if (!alive || controller.signal.aborted) return
        setError(caught instanceof Error ? caught.message : String(caught))
      }
    }
    void run()
    return () => { alive = false; controller.abort() }
  }, [fileUrl, renderVersion])

  useEffect(() => {
    const holder = wordHolder.current
    if (holder === null || !wordReady || mode !== 'word') return
    const wrapper = holder.querySelector<HTMLElement>('.docx-wrapper')
    if (wrapper === null) return
    const measure = (): void => {
      const width = holder.clientWidth
      if (width <= 0) return
      // Measure the natural page independently of the current reflow state.
      // Switch only when the paper can retain almost all of its reading size;
      // narrower panes keep the reflow layout instead of shrinking the page.
      holder.dataset.wordLayout = 'paper'
      wrapper.style.zoom = ''
      const natural = wrapper.offsetWidth
      const layout = props.compactReading && fitWidth ? 'reading' : wordLayoutFor(width, !fitWidth, natural)
      holder.dataset.wordLayout = layout
      wrapper.style.zoom = fitWidth && layout === 'paper' && natural > width ? String(width / natural) : ''
    }
    measure()
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(measure)
    observer?.observe(holder)
    window.addEventListener('resize', measure)
    return () => { observer?.disconnect(); window.removeEventListener('resize', measure) }
  }, [wordReady, mode, fitWidth, renderVersion, props.visible, props.compactReading])

  useEffect(() => {
    if (props.visible && (wordReady || mode === 'simple')) readyCallback.current()
  }, [wordReady, mode, props.visible])

  const resumedScroll = useRef(false)
  useEffect(() => {
    if (resumedScroll.current || !props.visible || (!wordReady && mode !== 'simple')
      || props.savedScrollTop === undefined) return
    const scroller = props.scrollRef.current
    if (!scroller?.clientHeight) return
    scroller.scrollTop = props.savedScrollTop
    resumedScroll.current = true
  }, [wordReady, mode, props.visible, props.savedScrollTop])

  // Drop the in-flight highlight whenever the rendered DOM may be replaced:
  // session switch, view switch/re-render, and unmount.
  useEffect(() => {
    return () => { navigatorRef.current?.cleanup() }
  }, [props.sessionId, mode, renderVersion])

  // Sidebar-driven navigation against the currently displayed view, executed
  // only after that view's DOM is actually present (see navigationGateFor).
  // Every pass first syncs the watermark lifecycle (navigationWatermarkTransition):
  // a watermark minted under a previous session is dropped before the gate can
  // read it, and a fresh one is recorded only after an actual execution — so a
  // hold (or a missing view root) never marks the request handled.
  useEffect(() => {
    const synced = navigationWatermarkTransition(props.sessionId, watermarkRef.current)
    watermarkRef.current = synced
    const request = props.navigationRequest
    if (request === undefined) return
    const gate = navigationGateFor(request, mode, wordReady, synced.handledKey, props.sessionId)
    if (gate !== 'execute') return
    const root = mode === 'word' ? wordHolder.current : simpleHolder.current
    if (root === null) return
    watermarkRef.current = { session: props.sessionId, handledKey: navigationRequestKey(props.sessionId, request.seq) }
    const result = executeNavigationRequest(getNavigator(), root as unknown as NavElement, request.comment, mode)
    if (!result.ok) props.onNavigationMiss?.(commentMissStatusText(result.reason))
    else props.onCommentLocated?.(request.comment.id, result.target.rangeParagraph ?? result.target.element, mode)
  }, [props.navigationRequest, mode, wordReady, props.sessionId, props.onNavigationMiss])

  useEffect(() => {
    const quote = props.sourceQuote
    if (!quote || handledQuote.current === quote || (mode === 'word' && !wordReady)) return
    const root = mode === 'word' ? wordHolder.current : simpleHolder.current
    if (!root) return
    handledQuote.current = quote
    const result = getNavigator().navigateQuote(root as unknown as NavElement, quote.text, props.focusSourceQuote)
    if (result === 'found') { setQuoteStatus(undefined); return }
    setQuoteStatus({ request: quote, message: label(result === 'ambiguous' ? 'doc.findingAmbiguous' : 'doc.findingMissing') })
    if (props.focusSourceQuote) root.closest<HTMLElement>('[data-document-reader]')?.focus({ preventScroll: true })
  }, [props.sourceQuote, mode, wordReady, props.focusSourceQuote])

  const locateDraft = useRef<() => void>()
  const anchorRef = useRef(props.draftAnchor)
  anchorRef.current = props.draftAnchor
  const lastAnchor = useRef('')
  useEffect(() => {
    const anchor = anchorRef.current
    const root = mode === 'word' ? wordHolder.current : simpleHolder.current
    if (!anchor || !root || !props.visible || (mode === 'word' && !wordReady)) return
    const paragraphs = [...root.querySelectorAll<HTMLElement>('p:not(header p,footer p,.docx-comment-popover p)')]
    const texts = paragraphs.map(clauseText)
    const mapped = new Map<HTMLElement, string[]>()
    let selected: HTMLElement | undefined
    let message: string | undefined
    for (const r of anchor.rows) {
      const match = matchClause(texts, r.finding, Boolean(anchor.evidence?.[r.id]?.documentLevel))
      if (typeof match !== 'number') {
        if (r.id === anchor.id) message = match === 'documentLevel' ? globalLabel : unavailableLabel
        continue
      }
      const paragraph = paragraphs[match]
      mapped.set(paragraph, [...(mapped.get(paragraph) ?? []), r.id])
      if (r.id === anchor.id) selected = paragraph
    }
    anchor.report(message)
    const listeners: Array<() => void> = []
    for (const [node, ids] of mapped) {
      if (ids.length !== 1) continue
      const click = (event: MouseEvent): void => {
        if ((event.target as Element).closest('[role="button"],a,button,.cc-comment') || window.getSelection()?.toString()) return
        anchorRef.current?.pick(ids[0])
      }
      node.dataset.reviewClause = ids[0]
      node.addEventListener('click', click)
      listeners.push(() => { delete node.dataset.reviewClause; node.removeEventListener('click', click) })
    }
    let frame = 0
    let resize: ResizeObserver | undefined
    if (selected) {
      selected.dataset.currentClause = anchor.id
      const key = JSON.stringify([anchor.key, mode, renderVersion, fitWidth])
      const reveal = (): void => {
        const scroller = props.scrollRef.current
        if (!selected?.isConnected || !scroller?.clientHeight) return
        const rect = selected.getBoundingClientRect()
        const bounds = scroller.getBoundingClientRect()
        scroller.scrollTop += rect.top - bounds.top - Math.max(14, (bounds.height - rect.height) / 3)
        lastAnchor.current = key
      }
      locateDraft.current = reveal
      let width = root.clientWidth
      let height = root.scrollHeight
      const schedule = (): void => { cancelAnimationFrame(frame); frame = requestAnimationFrame(reveal) }
      if (props.savedScrollTop === undefined && lastAnchor.current !== key) schedule()
      if (props.savedScrollTop === undefined && typeof ResizeObserver !== 'undefined') {
        resize = new ResizeObserver(() => {
          if (root.clientWidth === width && root.scrollHeight === height) return
          width = root.clientWidth
          height = root.scrollHeight
          schedule()
        })
        resize.observe(root)
      }
    }
    return () => {
      cancelAnimationFrame(frame)
      resize?.disconnect()
      if (selected) delete selected.dataset.currentClause
      locateDraft.current = undefined
      listeners.forEach(remove => remove())
    }
  }, [props.draftAnchor?.key, props.visible, props.savedScrollTop, wordReady, mode, fitWidth, renderVersion])

  // Reverse navigation (document → sidebar): one delegated click listener on
  // the *current* view root only — never document-wide — so the two id spaces
  // cannot cross-fire. Enter/Space on an enhanced placeholder (or a focused
  // native bubble) flows through the exact same activateCommentFromTarget call;
  // preventDefault fires only on a hit, so Space keeps scrolling everywhere
  // else. Detached on session switch, view switch, re-render, and unmount.
  useEffect(() => {
    if (props.onCommentRefActivated === undefined) return
    const root = mode === 'word' ? wordHolder.current : simpleHolder.current
    if (root === null) return
    const onActivated = props.onCommentRefActivated
    const activate = (target: EventTarget | null): boolean =>
      activateCommentFromTarget(
        getEnvironment(),
        root as unknown as NavElement,
        target as unknown as NavNode | null,
        mode,
        onActivated,
      )
    const clickHandler = (event: MouseEvent): void => { activate(event.target) }
    const keyHandler = (event: KeyboardEvent): void => {
      if (!isCommentActivationKey(event.key)) return
      if (activate(event.target)) event.preventDefault()
    }
    root.addEventListener('click', clickHandler)
    root.addEventListener('keydown', keyHandler)
    return () => {
      root.removeEventListener('click', clickHandler)
      root.removeEventListener('keydown', keyHandler)
    }
  }, [mode, props.sessionId, renderVersion, props.onCommentRefActivated])

  return (
    <div className="ccp-reader-host">
    <DocumentReader label={props.label}
      controls={<div className="ccp-reader-actions">
        {props.draftAnchor && <button className="ccp-btn ccp-tool ccp-locate-current" type="button" style={S.linkBtn}
          title={props.locateLabel ?? focusLabel} onClick={() => locateDraft.current?.()}>{props.locateLabel ?? focusLabel}</button>}
        {props.toolbarAfter}
        <ReadingMenu>
            {props.onEngine ? <button type="button" className="ccp-btn ccp-tool" style={S.linkBtn} onClick={props.onEngine}>{label('doc.wordView')}</button> : null}
            {props.onPages && <button type="button" className="ccp-btn ccp-tool" style={S.linkBtn} title={label('pages.open')} onClick={props.onPages}>{documentPreviewLabel}</button>}
            <a className="ccp-btn ccp-tool" style={S.linkBtn} href={fileUrl} download>{label('doc.downloadWord')}</a>
            {mode === 'word' && wordReady ? <button type="button" className="ccp-btn ccp-tool" style={S.linkBtn}
              onClick={props.onToggleFit}>{label(fitWidth ? 'doc.showPaper' : 'doc.showFit')}</button> : null}
            <button type="button" className="ccp-btn ccp-tool" style={S.linkBtn} onClick={() => {
              if (error !== undefined) setRenderVersion(value => value + 1)
              else props.onToggleText(!props.textOnly)
            }} aria-pressed={mode === 'simple'}>{label(mode === 'simple' ? 'doc.wordView' : 'doc.textView')}</button>
        </ReadingMenu>
        {error !== undefined ? <>
          <span role="status" title={error} style={S.muted}>{label('doc.renderFailed')}</span>
          <button type="button" className="ccp-btn" style={S.secondaryBtn} onClick={() => setRenderVersion(value => value + 1)}>{label('doc.retryWord')}</button>
        </> : null}
      </div>}>
      <div data-review-scroll="" ref={props.scrollRef} onScroll={event => props.onScrollPosition(event.currentTarget.scrollTop)}>
      {mode === 'word' && !wordReady ? <p role="status" style={S.muted}>{label('doc.wordLoading')}</p> : null}
      <div ref={wordHolder} className={WORD_VIEW_HOLDER_CLASS} style={{ minWidth: 0, overflowX: 'auto', display: mode === 'word' ? 'block' : 'none' }} />
      {quoteStatus && quoteStatus.request === props.sourceQuote ? <p role="status" style={S.muted}>{quoteStatus.message}</p> : null}
      {mode === 'simple' ? <div ref={simpleHolder} className={SIMPLE_VIEW_HOLDER_CLASS} style={S.docFrame} dangerouslySetInnerHTML={{ __html: props.fallbackHtml }} /> : null}
      </div>
    </DocumentReader>
    </div>
  )
}

function ReviewProgress({ session }: { readonly session: SessionDetail['session'] }): React.JSX.Element {
  const current = phaseIndex(session)
  const failed = session.state === 'failed' || session.state === 'rejected' || session.automation?.status === 'failed'
  const phases: readonly string[] = [
    label(session.preflight ? 'phase.settings' : 'phase.intake'), label(session.preflight ? 'draft.title' : 'phase.analysis'),
    label(session.preflight ? 'phase.review' : 'phase.decisions'), label('phase.delivery'), label('phase.done'),
  ]
  return (
    <div aria-label={label('progress.aria')} style={{ display: 'grid', gridTemplateColumns: `repeat(${String(phases.length)}, 1fr)`, gap: 5, marginTop: 10 }}>
      {phases.map((phase, index) => {
        const done = current > index
        const active = current === index
        const color = progressBarStyle(done, active, failed)
        return (
          <div key={phase} aria-current={active ? 'step' : undefined} style={{ minWidth: 0 }}>
            <div style={{ height: 4, borderRadius: 2, background: color.bar }} />
            <div title={phase} style={{ ...S.muted, marginTop: 4, fontSize: 10, fontWeight: active ? 650 : 400, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{phase}</div>
          </div>
        )
      })}
    </div>
  )
}

const GUIDE_STEPS: Record<GuideStage, { readonly step: number; readonly phase: MessageKey; readonly text: MessageKey }> = {
  setup: { step: 1, phase: 'phase.settings', text: 'guide.setup' },
  'analysis-ready': { step: 2, phase: 'draft.title', text: 'guide.analysisReady' },
  analyzing: { step: 2, phase: 'draft.title', text: 'guide.analyzing' },
  drafting: { step: 2, phase: 'draft.title', text: 'guide.drafting' },
  'analysis-failed': { step: 2, phase: 'draft.title', text: 'guide.analysisFailed' },
  'draft-failed': { step: 2, phase: 'draft.title', text: 'guide.draftFailed' },
  review: { step: 3, phase: 'phase.review', text: 'guide.review' },
  'delivery-ready': { step: 4, phase: 'phase.delivery', text: 'guide.deliveryReady' },
  delivering: { step: 4, phase: 'phase.delivery', text: 'guide.delivering' },
  'delivery-failed': { step: 4, phase: 'phase.delivery', text: 'guide.deliveryFailed' },
  delivered: { step: 5, phase: 'phase.done', text: 'guide.delivered' },
}

function NextStepGuide(props: {
  readonly session: SessionDetail['session']
  readonly stage: GuideStage
  readonly narrow: boolean
  readonly busy: boolean
  readonly canStop: boolean
  readonly error?: string
  readonly onStop: () => void
  readonly onReanalyze: () => void
  readonly onRetryDraft: () => void
  readonly onRetryFinal: () => void
  readonly onViewDocument?: () => void
}): React.JSX.Element {
  const entry = GUIDE_STEPS[props.stage]
  const failed = props.stage === 'analysis-failed' || props.stage === 'draft-failed' || props.stage === 'delivery-failed'
  return (
    <section className="ccp-stage-card" data-tone={failed ? 'danger' : 'accent'} style={S.card}>
      <div role="status" aria-label={label('guide.label')}>
        <div className="ccp-stage-title" style={failed ? { color: token('--dsw-alias-state-error-primary', '#b03a2e') } : undefined}>
          {label('guide.step', { step: entry.step, name: label(entry.phase) })}
        </div>
        <div style={{ marginTop: 4, lineHeight: 1.5 }}>{label(entry.text)}</div>
      </div>
      <ReviewProgress session={props.session} />
      {props.error ? <p role="alert" style={{ ...S.muted, overflowWrap: 'anywhere', color: token('--dsw-alias-state-error-primary', '#b03a2e') }}>{props.error}</p> : null}
      {props.stage === 'analysis-ready' ? <button type="button" className="ccp-btn" style={{ ...S.btn, marginTop: 8 }} disabled={props.busy} onClick={props.onReanalyze}>{label('guide.startAnalysis')}</button> : null}
      {props.stage === 'analysis-failed' ? <button type="button" className="ccp-btn" style={{ ...S.btn, marginTop: 8 }} disabled={props.busy} onClick={props.onReanalyze}>{label('guide.reanalyze')}</button> : null}
      {props.stage === 'draft-failed' ? <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 8 }}>
        <button type="button" className="ccp-btn" style={S.btn} disabled={props.busy} onClick={props.onRetryDraft}>{label('guide.retryDraft')}</button>
        <button type="button" className="ccp-btn" style={S.secondaryBtn} disabled={props.busy} onClick={props.onReanalyze}>{label('guide.reanalyze')}</button>
      </div> : null}
      {props.stage === 'delivery-ready' ? <button type="button" className="ccp-btn" style={{ ...S.btn, marginTop: 8 }} disabled={props.busy} onClick={props.onRetryFinal}>{label('guide.generateFinal')}</button> : null}
      {props.stage === 'delivery-failed' ? <button type="button" className="ccp-btn" style={{ ...S.btn, marginTop: 8 }} disabled={props.busy} onClick={props.onRetryFinal}>{label('guide.retryFinal')}</button> : null}
      {props.canStop ? <button type="button" className="ccp-btn" style={{ ...S.secondaryBtn, marginTop: 8 }} onClick={props.onStop}>{label('status.stopAgent')}</button> : null}
      {props.narrow && props.onViewDocument && props.stage === 'review' ? <button type="button" className="ccp-btn" style={{ ...S.secondaryBtn, marginTop: 8 }} onClick={props.onViewDocument}>{label('guide.viewDraft')}</button> : null}
      {props.narrow && props.onViewDocument && props.stage === 'delivered' ? <button type="button" className="ccp-btn" style={{ ...S.secondaryBtn, marginTop: 8 }} onClick={props.onViewDocument}>{label('guide.viewFinal')}</button> : null}
    </section>
  )
}

type ReturnFinding = Pick<ReviewRoundSource, 'sessionId' | 'sourcePlanHash' | 'generation' | 'findingId' | 'contractName'>
type FindingFollowupEntry = NonNullable<SessionDetail['findingFollowups']>[number]

/** Shared finding detail used by the active queue and the read-only review record. */
function FindingDetail(props: {
  readonly client: ContractCopilotClient
  readonly session: SessionDetail['session']
  readonly finding: Record<string, unknown>
  readonly index: number
  readonly id: string
  readonly draft: FindingDecisionDraft
  readonly existing: FindingDecision | undefined
  readonly approved: boolean
  readonly busy: boolean
  readonly setDrafts: React.Dispatch<React.SetStateAction<DecisionDrafts>>
  readonly onLocate: (id: string, text: string) => void
  readonly sources?: FindingEvidence
  readonly suggestedQuestion?: string
  readonly savedFollowup?: FindingFollowupEntry
  readonly expandedFollowup?: string
  readonly toggleFollowup: (key: string) => void
  readonly onFollowupReview: (result: FollowupReviewResult) => void
  readonly cardRef?: React.Ref<HTMLDivElement>
  readonly tabIndex?: number
  readonly inspected?: boolean
  readonly showRemember?: boolean
  readonly followups: Map<string, FollowupDraft>
}): React.JSX.Element {
  const { session, finding, id } = props
  const plan = session.planReview
  const draft = props.draft
  const existing = props.existing
  const targetText = findingText(finding, 'target_text')
  const suggestionText = findingText(finding, 'replacement_text') ?? findingText(finding, 'recommended_text')
    ?? findingText(finding, 'suggestion') ?? findingText(finding, 'fix')
  const legalBasis = findingText(finding, 'legal_basis')
  const generation = plan ? planGeneration(plan) : 0
  const followupKey = JSON.stringify([session.id, plan?.sourcePlanHash, generation, id])
  const severity = draft.severity || findingText(finding, 'severity') || '?'
  const dispositionKey = DISPOSITION_KEYS.find(([value]) => value === draft.disposition)?.[1]
  return (
    <div ref={props.cardRef} tabIndex={props.tabIndex} className="ccp-finding-card"
      id={`ccp-finding-${id}`} data-review-finding={id} data-inspected={props.inspected}>
      <div className="ccp-finding-head">
        {targetText?.trim() ? <button type="button" className="ccp-clause-link"
          title={label('decision.locateSource')} onClick={() => props.onLocate(id, targetText)}>
          {id} · {findingTitle(finding) ?? label('decision.unnamedRisk')}
        </button> : <b>{id} · {findingTitle(finding) ?? label('decision.unnamedRisk')}</b>}
        <span className="ccp-tone" data-tone={severity === 'P0' ? 'danger' : severity === 'P1' ? 'warning' : 'neutral'}>{severity}</span>
      </div>
      {targetText !== undefined ? <div style={{ ...S.muted, marginTop: 5 }}>{label('decision.originalText', { text: targetText })}</div> : null}
      {suggestionText !== undefined ? (
        <div className="ccp-suggestion">{label('decision.suggestion', { text: suggestionText })}</div>
      ) : null}
      {session.reviewContext ? <FindingSources context={session.reviewContext} sources={props.sources} legalBasis={legalBasis} styles={S} />
        : legalBasis !== undefined ? <div style={{ ...S.muted, marginTop: 4 }}>{label('decision.legalBasis', { text: legalBasis })}</div> : null}
      {props.approved ? (
        <div className="ccp-decision-readonly">
          <span className="ccp-tone" data-tone="success">✓ {dispositionKey ? label(dispositionKey) : '—'}</span>
          <span>{label('decision.severityLabel', { severity })}</span>
          {draft.note?.trim() ? <span style={{ ...S.muted, overflowWrap: 'anywhere' }}>{label('decision.noteLabel', { note: draft.note.trim() })}</span> : null}
        </div>
      ) : (
        <>
          <div className="ccp-disposition-grid" role="group" aria-label={label('decision.dispositionAria', { findingId: id })}>
            {DISPOSITION_KEYS.map(([value, key]) => (
              <button key={value} type="button" className="ccp-choice" aria-pressed={draft.disposition === value}
                disabled={props.busy} onClick={() => {
                  props.setDrafts(previous => ({ ...previous, [id]: { ...previous[id], disposition: value } }))
                }}>{label(key)}</button>
            ))}
          </div>
          {draft.disposition === 'omit' ? <div style={{ ...S.muted, marginTop: 4 }}>{label('decision.omitHint')}</div> : null}
          <div className="ccp-decision-fields">
            <select
              aria-label={label('decision.severityAria', { findingId: id })}
              style={S.input}
              value={draft.severity ?? findingText(finding, 'severity') ?? ''}
              disabled={props.busy}
              onChange={event => {
                const severity = event.target.value
                props.setDrafts(previous => ({ ...previous, [id]: { ...previous[id], severity } }))
              }}
            >
              <option value="">{label('decision.keepSeverity')}</option>
              <option value="P0">P0</option><option value="P1">P1</option><option value="P2">P2</option>
            </select>
            <input
              aria-label={label('decision.noteAria', { findingId: id })}
              className="ccp-field"
              style={S.input}
              placeholder={label('decision.notePlaceholder')}
              value={draft.note ?? ''}
              disabled={props.busy}
              onChange={event => {
                const note = event.target.value
                props.setDrafts(previous => ({ ...previous, [id]: { ...previous[id], note } }))
              }}
            />
          </div>
        </>
      )}
      {plan && session.reviewContext && session.preflight && (session.state === 'plan_ready' || session.state === 'delivered')
        ? <FindingFollowupCard key={followupKey} client={props.client}
          draftCache={props.followups}
          expanded={props.expandedFollowup === followupKey}
          onToggle={() => props.toggleFollowup(followupKey)}
          target={{ sessionId: session.id, sourcePlanHash: plan.sourcePlanHash, generation, findingId: id }}
          saved={props.savedFollowup} suggestedQuestion={props.suggestedQuestion} busy={props.busy} styles={S} onStart={props.onFollowupReview} /> : null}
      {props.showRemember && props.approved && session.preflight && !props.busy && plan?.approvedPlanHash
        && session.reviewContext?.client && isClientPartyRole(session.intake?.partyRole)
        && existing && existing.disposition !== 'omit' && !existing.note?.trim()
        ? <RememberDecision key={JSON.stringify([session.id, plan.approvedPlanHash, existing.decidedAt, id])}
          client={props.client} sessionId={session.id} approvedPlanHash={plan.approvedPlanHash} decidedAt={existing.decidedAt} findingId={id}
          title={findingTitle(finding) ?? ''} clientName={session.reviewContext.client.name}
          contractType={session.reviewContext.contractType} partyRole={label(choiceLabels[session.intake.partyRole])} styles={S} /> : null}
    </div>
  )
}

/** Read-only review record and legacy non-preflight approval panel. */
function DecisionPanel(props: {
  readonly client: ContractCopilotClient
  readonly detail: SessionDetail
  readonly drafts: DecisionDrafts
  readonly setDrafts: React.Dispatch<React.SetStateAction<DecisionDrafts>>
  readonly onApprove: () => void
  readonly onLocate: (id: string, text: string) => void
  readonly inspectedFindingId?: string
  readonly onFollowupReview: (result: FollowupReviewResult) => void
  readonly expandedFollowup?: string
  readonly toggleFollowup: (key: string) => void
  readonly busy: boolean
  readonly returnTarget?: ReturnFinding
  readonly followups: Map<string, FollowupDraft>
}): React.JSX.Element {
  const [confirmSetAll, setConfirmSetAll] = useState(false)
  const { session } = props.detail
  const plan = session.planReview
  const returnTarget = props.returnTarget
  const returnCard = useRef<HTMLDivElement>(null)
  const returned = useRef<ReturnFinding>()
  useEffect(() => {
    if (!returnTarget || returned.current === returnTarget) return
    const card = returnCard.current
    if (!card) return
    returned.current = returnTarget
    card.scrollIntoView({ block: 'nearest' })
    card.focus({ preventScroll: true })
  }, [returnTarget])
  const approved = plan?.status === 'approved'
  const requests = decisionRequests(props.detail.findings, props.drafts)
  const hasEdit = (finding: Record<string, unknown>, index: number): boolean => {
    const draft = props.drafts[findingId(finding, index)]
    return Boolean(draft?.note?.trim())
      || (draft?.disposition !== undefined && draft.disposition !== 'accept')
      || (draft?.severity !== undefined && draft.severity !== findingText(finding, 'severity'))
  }
  const editedCount = props.detail.findings.filter(hasEdit).length
  const counts = decisionChangeCounts(props.detail.findings, props.drafts)
  const summaryWillChange = session.preflight
    && counts.omit + counts.commentOnly + counts.reportOnly + counts.severity > 0
  const decided = props.detail.findings.filter((finding, index) => props.drafts[findingId(finding, index)]?.disposition !== undefined).length
  const setAll = (): void => {
    if (editedCount > 0) { setConfirmSetAll(true); return }
    applySetAll()
  }
  const applySetAll = (): void => {
    setConfirmSetAll(false)
    props.setDrafts(Object.fromEntries(props.detail.findings.map((finding, index) => {
      const id = findingId(finding, index)
      return [id, { disposition: 'accept' as const, severity: findingText(finding, 'severity') }]
    })))
  }
  return (
    <div>
      <div className="ccp-section-head">
        <div>
          <div style={{ fontWeight: 650 }}>{label('decision.panelTitle')}</div>
          {!approved ? <div style={S.muted}>{label('decision.progress', { decided, total: props.detail.findings.length })}</div> : null}
        </div>
        {!approved ? <button type="button" className="ccp-btn" style={S.secondaryBtn} disabled={props.busy} onClick={setAll}>{label('decision.acceptAll')}</button> : null}
      </div>
      {confirmSetAll ? <div role="alertdialog" aria-label={label('decision.setAllConfirm', { count: editedCount })} style={{ ...S.card, marginBottom: 10, borderColor: token('--dsw-alias-state-warn-primary', '#d7b766') }}>
        <div style={{ fontSize: 12 }}>{label('decision.setAllConfirm', { count: editedCount })}</div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 8 }}>
          <button type="button" autoFocus className="ccp-btn" style={S.secondaryBtn} onClick={() => setConfirmSetAll(false)}>{label('list.cancel')}</button>
          <button type="button" className="ccp-btn" style={S.btn} onClick={applySetAll}>{label('decision.setAllApply')}</button>
        </div>
      </div> : null}
      {props.detail.findings.map((finding, index) => {
        const id = findingId(finding, index)
        const existing = session.planReview?.decisions[id]
        return <FindingDetail key={id} client={props.client} session={session} finding={finding} index={index} id={id}
          draft={props.drafts[id] ?? existing ?? {}} existing={existing} approved={Boolean(approved)} busy={props.busy}
          setDrafts={props.setDrafts} onLocate={props.onLocate}
          sources={props.detail.findingEvidence && Object.hasOwn(props.detail.findingEvidence, id) ? props.detail.findingEvidence[id] : undefined}
          suggestedQuestion={props.detail.suggestedQuestions && Object.hasOwn(props.detail.suggestedQuestions, id) ? props.detail.suggestedQuestions[id] : undefined}
          savedFollowup={props.detail.findingFollowups?.find(entry => entry.findingId === id)}
          expandedFollowup={props.expandedFollowup} toggleFollowup={props.toggleFollowup} onFollowupReview={props.onFollowupReview}
          followups={props.followups}
          cardRef={returnTarget?.findingId === id ? returnCard : undefined}
          tabIndex={returnTarget?.findingId === id ? -1 : undefined}
          inspected={props.inspectedFindingId === id} showRemember />
      })}
      {!approved && summaryWillChange ? <p style={{ ...S.muted, marginTop: 8 }}>{label('decision.omitSummary', counts)}</p> : null}
      {!approved ? (
        <div style={{ marginTop: 8 }}>
          <div style={{ ...S.muted, marginBottom: 6 }}>{label('decision.lockHint')}</div>
          <button type="button" className="ccp-btn" style={{ ...S.btn, width: '100%' }} disabled={requests === undefined || props.busy} onClick={props.onApprove}>
            {requests === undefined ? label('decision.approveLockedHint') : label(session.preflight ? 'decision.finalize' : 'decision.approveAndGenerate')}
          </button>
        </div>
      ) : <div style={S.successNote}>{label('decision.approvedBadge')}</div>}
    </div>
  )
}

function upsertSession(previous: SessionBrief[], next: SessionBrief): SessionBrief[] {
  return [next, ...previous.filter(candidate => candidate.id !== next.id)]
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
}

/** Short stable record identity for same-name files; the full id stays in the accessible title. */
export function recordShortId(id: string): string {
  const value = id.trim()
  if (value.length <= 16) return value
  const stamp = /-(\d{8})(\d{6})(-\d+)?$/u.exec(value)
  return stamp ? `${stamp[1]}-${stamp[2]}${stamp[3] ?? ''}` : `${value.slice(0, 8)}…${value.slice(-4)}`
}

/** Group comments by the renderer's paragraph index; unlocated notes stay separate. */
export function commentParagraphGroups(comments: readonly DocComment[]): DocComment[][] {
  const groups = new Map<string, DocComment[]>()
  for (const comment of comments) {
    const index = comment.anchor.paragraphIndex
    const key = index === undefined ? `comment:${comment.id}` : `paragraph:${String(index)}`
    const group = groups.get(key)
    if (group) group.push(comment)
    else groups.set(key, [comment])
  }
  return [...groups.values()]
}

/** A record-scoped menu; opening it never changes the selected document. */
function RecordList(props: {
  rows: SessionBrief[]
  selected?: string
  deleted: boolean
  menuId?: string
  busy: boolean
  select: (id: string) => void
  openMenu: (id: string, launcher: HTMLElement) => void
  remove: (row: SessionBrief) => void
  restore: (id: string) => void
}): React.JSX.Element {
  const seen = new Set<string>()
  const ambiguous = new Set<string>()
  for (const row of props.rows) {
    const short = recordShortId(row.id)
    if (seen.has(short)) ambiguous.add(short)
    seen.add(short)
  }
  return <>{props.rows.map(row => {
    const short = recordShortId(row.id)
    const running = row.automationStatus === 'running-analysis' || row.automationStatus === 'running-delivery' || row.state === 'applying'
    return <div key={row.id} data-record-id={row.id} style={{ position: 'relative', marginBottom: 4 }} onContextMenu={event => {
      event.preventDefault()
      const launcher = event.currentTarget.querySelector<HTMLElement>('[data-record-menu]')
      if (launcher !== null) props.openMenu(row.id, launcher)
    }}>
      <button type="button" className="ccp-record-row" aria-pressed={!props.deleted && row.id === props.selected} style={S.row}
        onClick={() => { if (!props.deleted) props.select(row.id) }}>
        <span className="ccp-file-mark" aria-hidden="true" />
        <span style={{ minWidth: 0 }}>
          <span className="ccp-record-name" title={`${row.contractName} · ${row.id}`}>{row.contractName}{row.supplementalReview ? ` · ${contextCopy.supplementalRound}` : ''}</span>
          <span className="ccp-record-meta"><CaseStatus state={row.state} />
            {row.clientName ? <span>{row.clientName}{row.partyRole ? ` · ${row.partyRole}` : ''}</span> : null}
            <time dateTime={row.updatedAt} style={S.muted}>{recordTime(row.updatedAt)}</time>
            <span className="ccp-record-identity" style={{ overflowWrap: 'anywhere' }}>
              {label('list.recordKey', { id: ambiguous.has(short) ? row.id : short })}
            </span>
          </span>
        </span>
      </button>
      <button data-record-menu className="ccp-icon-button" type="button" aria-label={label('list.more')} aria-haspopup="menu" aria-expanded={props.menuId === row.id}
        style={{ ...S.close, position: 'absolute', top: 8, right: 4 }}
        onClick={event => props.openMenu(row.id, event.currentTarget)}>⋯</button>
      {props.menuId === row.id ? <div role="menu" aria-label={label('list.more')} style={{ ...S.card, marginBottom: 4, padding: 8 }}>
        <button type="button" role="menuitem" autoFocus className="ccp-btn" style={{ ...S.secondaryBtn, width: '100%' }} disabled={props.busy || (!props.deleted && running)}
          onClick={() => props.deleted ? props.restore(row.id) : props.remove(row)}>{label(props.deleted ? 'list.restore' : 'list.remove')}</button>
        {!props.deleted && running ? <div style={{ ...S.muted, marginTop: 5 }}>{label('list.busy')}</div> : null}
      </div> : null}
    </div>
  })}</>
}

/** 选中批注在 Word 版式里对应的页：按批注覆盖的原文定位，定位不到时只留在原页。 */
function commentPageLocation(doc: DocumentView | undefined, selectedCommentId: string | undefined): { key: string; quote?: string } | undefined {
  const comment = doc?.comments.find(item => item.id === selectedCommentId)
  if (comment === undefined) return undefined
  return {
    key: `comment:${comment.id}`,
    quote: comment.anchor.status === 'exact' ? comment.anchor.quote : undefined,
  }
}

type DocumentMode = 'auto' | 'engine' | 'pages' | 'flow'

function Workbench({ client, onClose, presentation = 'dialog' }: { readonly client: ContractCopilotClient; readonly onClose: () => void; readonly presentation?: 'dialog' | 'page' }): React.JSX.Element {
  const isPage = presentation === 'page'
  const [sessions, setSessions] = useState<SessionBrief[]>([])
  const [deletedSessions, setDeletedSessions] = useState<SessionBrief[]>([])
  const [showDeleted, setShowDeleted] = useState(false)
  const [recordMenu, setRecordMenu] = useState<string | undefined>(undefined)
  const [deleteTarget, setDeleteTarget] = useState<SessionBrief | undefined>(undefined)
  const [recordBusy, setRecordBusy] = useState(false)
  const recordLauncher = useRef<HTMLElement | undefined>(undefined)
  const recordRevision = useRef(-1)
  const recordHostId = useRef<string | undefined>(undefined)
  const retiredHosts = useRef(new Set<string>())
  const listGeneration = useRef(0)
  const selectionEpoch = useRef(0)
  const mounted = useRef(true)
  const [selected, setSelected] = useState<string | undefined>(undefined)
  const [loadedDetail, setDetail] = useState<SessionDetail | undefined>(undefined)
  const selectedRow = sessions.find(row => row.id === selected)
  const listedUpdatedAt = selectedRow?.updatedAt
  const selectedDetail = loadedDetail?.session.id === selected ? loadedDetail : undefined
  const detail = selectedDetail && (!listedUpdatedAt || selectedDetail.session.updatedAt >= listedUpdatedAt) ? selectedDetail : undefined
  const [documentResult, setDocumentResult] = useState<{ key: string; value: DocumentView }>()
  const [answers, setAnswers] = useState<Record<string, string>>({})
  const [setupDrafts, setSetupDrafts] = useState(new Map<string, SetupDraft>())
  const [contextValid, setContextValid] = useState(false)
  const [notice, setNotice] = useState<string | undefined>(undefined)
  const dispatchNotice = useRef<string>()
  const [loadError, setLoadError] = useState<string | undefined>(undefined)
  const [detailError, setDetailError] = useState<string | undefined>(undefined)
  const [documentError, setDocumentError] = useState<string | undefined>(undefined)
  const [documentLoading, setDocumentLoading] = useState(false)
  const [documentRetry, setDocumentRetry] = useState(0)
  const [detailRetry, setDetailRetry] = useState(0)
  const [sourceInspectionKey, setSourceInspectionKey] = useState<string>()
  const lastDocumentPosition = useRef<{ key: string; top: number }>()
  const returnDocumentPosition = useRef<{ key: string; top: number }>()
  const documentScroll = useRef<HTMLDivElement | null>(null)
  const [fitDocumentWidth, setFitDocumentWidth] = useState(true)
  const [textOnly, setTextOnly] = useState(false)
  const [findingLocation, setFindingLocation] = useState<{ sessionId: string; planHash: string; generation: number; findingId: string; text: string }>()
  const [reviewCursor, setReviewCursor] = useState<{ plan: string; id: string; seq: number }>()
  const [pendingPlan, setPendingPlan] = useState<string>()
  const [documentMode, setDocumentMode] = useState<DocumentMode>('auto')
  const followupDrafts = useRef(new Map<string, FollowupDraft>())
  type SessionView = {
    readonly findingId?: string
    readonly documentKey: string
    readonly commentsOpen: boolean
    readonly reviewToolsOpen: boolean
    readonly commentRelation: 'current' | 'reading'
    readonly selectedCommentId?: string
    readonly expandedFollowup?: string
    readonly narrowPane: WorkbenchPane
    readonly sourceInspectionKey?: string
    readonly documentMode: DocumentMode
    readonly fitDocumentWidth: boolean
    readonly textOnly: boolean
    readonly documentTop?: number
    readonly returnPosition?: { readonly key: string; readonly top: number }
    readonly answers: Record<string, string>
  }
  const sessionViews = useRef(new SessionViewCache<SessionView>())
  const pendingSessionView = useRef<{ readonly planKey?: string; readonly value: SessionView }>()
  const [anchorNotice, setAnchorNotice] = useState<{ key: string; message: string }>()
  const reviewFocusSeq = useRef(0)
  const [recheckPath, setRecheckPath] = useState('')
  const [importing, setImporting] = useState(false)
  const importController = useRef<AbortController>()
  const commandController = useRef<AbortController>()
  const [decisionCache, setDecisionCache] = useState(new Map<string, { key: string; drafts: DecisionDrafts }>())
  const [commandBusy, setCommandBusy] = useState(false)
  const [layout, setLayout] = useState<WorkbenchTier>('narrow')
  const narrow = layout === 'narrow'
  const [recordsOpen, setRecordsOpen] = useState(false)
  const [recordWidth, setRecordWidth] = useState(230)
  const [narrowPane, setNarrowPane] = useState<WorkbenchPane>('document')
  const recordsButton = useRef<HTMLButtonElement>(null)
  const recordsSearch = useRef<HTMLInputElement>(null)
  const documentPanel = useRef<HTMLDivElement>(null)
  const [documentWidth, setDocumentWidth] = useState<number>()
  const [activeReader, setActiveReader] = useState<'engine' | 'flow'>('engine')
  const focusDocumentAfterChange = useRef(false)
  const [knowledgeOpen, setKnowledgeOpen] = useState(false)
  const [rulesRevision, setRulesRevision] = useState(0)
  const knowledgeButton = useRef<HTMLButtonElement>(null)
  const knowledgeContainer = useRef<HTMLDivElement>(null)
  const opener = useRef<HTMLElement>()
  const [offline, setOffline] = useState(false)
  const [liveUpdatesLost, setLiveUpdatesLost] = useState(false)
  const [hostChangePending, setHostChangePending] = useState(false)
  const hostChangePendingRef = useRef(false)
  const [identityUnconfirmed, setIdentityUnconfirmed] = useState(true)
  const identityUnconfirmedRef = useRef(true)
  const [restoredReading, setRestoredReading] = useState<{ key: string; top: number }>()
  const listSync = useRef(new ListSyncGate())
  const updateHostChangePending = (pending: boolean): void => {
    hostChangePendingRef.current = pending
    setHostChangePending(pending)
  }
  const commandBlocked = commandBusy || hostChangePending || identityUnconfirmed
  const [listQuery, setListQuery] = useState('')
  const [commentsOpen, setCommentsOpen] = useState(false)
  const [reviewToolsOpen, setReviewToolsOpen] = useState(false)
  const [commentRelation, setCommentRelation] = useState<'current' | 'reading'>('reading')
  const [engineCommentIntent, setEngineCommentIntent] = useState(false)
  const [expandedFollowup, setExpandedFollowup] = useState<string>()
  const [openReviewRecordKey, setOpenReviewRecordKey] = useState<string>()
  const [returnTarget, setReturnTarget] = useState<ReturnFinding>()
  const [navigationRequest, setNavigationRequest] = useState<{ comment: DocComment; seq: number } | undefined>(undefined)
  const navigationSeq = useRef(0)
  // Reverse navigation state (document → sidebar): which entry is selected and
  // how many times a marker hit demanded focus (re-clicks must re-focus).
  const [selectedCommentId, setSelectedCommentId] = useState<string | undefined>(undefined)
  const [locateSeq, setLocateSeq] = useState(0)
  const [engineGutter, setEngineGutter] = useState(false)
  const [commentFocusSeq, setCommentFocusSeq] = useState(0)
  const commentButtonRefs = useRef<CommentButtonRegistry>(new Map())
  const panelRef = useRef<HTMLDivElement | null>(null)
  // Latest selected id for the list/snapshot callbacks (registered once per
  // client): first-session adoption must not override an existing selection.
  const selectedRef = useRef<string | undefined>(undefined)
  const listIntent = useRef(0)

  /**
   * Single activation path for every way a session becomes selected — user
   * click, startReview, first-load/event adoption — so request, selection,
   * focus and button-registry state from one session never leaks into the
   * next (see sessionNavigationReset / SESSION_NAVIGATION_RESET_KEYS).
   * Re-activating the already-selected session is an idempotent no-op
   * (see shouldActivateSession).
   */
  const activateSession = (id: string | undefined, refresh = false): void => {
    if (selectedRef.current === id && !refresh) return
    selectionEpoch.current += 1
    const previousId = selectedRef.current
    if (previousId !== undefined && session?.id === previousId) {
      const scroller = documentScroll.current
      sessionViews.current.save(previousId, session && decisionPlanKey(session), {
        findingId: active?.id, documentKey: currentDocumentKey,
        commentsOpen, reviewToolsOpen, commentRelation, selectedCommentId, expandedFollowup, narrowPane,
        sourceInspectionKey, documentMode, fitDocumentWidth, textOnly,
        documentTop: scroller?.clientHeight ? scroller.scrollTop
          : lastDocumentPosition.current?.key === readingPositionKey ? lastDocumentPosition.current.top : undefined,
        returnPosition: returnDocumentPosition.current,
        answers,
      })
    }
    pendingSessionView.current = id === undefined ? undefined : sessionViews.current.peek(id)
    if (refresh) setDetailRetry(value => value + 1)
    commandController.current?.abort()
    commandController.current = undefined
    setCommandBusy(false)
    setSourceInspectionKey(undefined)
    lastDocumentPosition.current = undefined
    setEngineCommentIntent(false)
    setDocumentMode('auto')
    setFitDocumentWidth(true)
    setTextOnly(false)
    returnDocumentPosition.current = undefined
    setNotice(undefined)
    setRecheckPath('')
    selectedRef.current = id
    setSelected(id)
    setDetail(undefined)
    setDocumentResult(undefined)
    setDocumentError(undefined)
    setDetailError(undefined)
    setAnswers({})
    setContextValid(false)
    setCommentsOpen(false)
    setReviewToolsOpen(false)
    setCommentRelation('reading')
    setRestoredReading(undefined)
    const reset = sessionNavigationReset()
    setNavigationRequest(reset.navigationRequest)
    setFindingLocation(undefined)
    setReviewCursor(undefined)
    setPendingPlan(undefined)
    setAnchorNotice(undefined)
    setExpandedFollowup(undefined)
    setReturnTarget(undefined)
    setSelectedCommentId(reset.selectedCommentId)
    setCommentFocusSeq(reset.commentFocusSeq)
    commentButtonRefs.current.clear()
  }

  useLayoutEffect(() => {
    const node = documentPanel.current
    if (!node) return
    const measure = (): void => {
      if (node.clientWidth > 0) setDocumentWidth(node.clientWidth)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  /** List/snapshot refresh: adopt the first session only while nothing is selected. */
  const adoptFirstSession = (data: WorkbenchState, snapshot = false): 'adopted' | 'new-host' | 'stale' => {
    if (data.hostId !== undefined && data.hostId !== recordHostId.current) {
      if (retiredHosts.current.has(data.hostId)) return 'stale'
      if (recordHostId.current !== undefined && !snapshot) return 'new-host'
      if (recordHostId.current !== undefined) {
        retiredHosts.current.add(recordHostId.current)
        importController.current?.abort()
        setSetupDrafts(new Map())
        setDecisionCache(new Map())
        followupDrafts.current.clear()
        setDeleteTarget(undefined)
        setRecordMenu(undefined)
        setShowDeleted(false)
        setKnowledgeOpen(false)
        setRecordsOpen(false)
        setListQuery('')
        activateSession(undefined, true)
        sessionViews.current.clear()
      }
      recordHostId.current = data.hostId
      client.setExpectedHostId(data.hostId)
      recordRevision.current = -1
      listGeneration.current += 1
    }
    if (data.revision !== undefined && data.revision < recordRevision.current) return 'stale'
    if (data.revision !== undefined) recordRevision.current = data.revision
    setSessions(data.sessions)
    setDeletedSessions(data.deletedSessions ?? [])
    if (selectedRef.current === undefined || data.deletedSessionIds?.includes(selectedRef.current) || data.deletedSessions?.some(row => row.id === selectedRef.current) || data.sessions.length === 0) {
      activateSession(data.sessions[0]?.id)
    }
    return 'adopted'
  }

  const latestWorkbench = useRef({ adoptFirstSession, activateSession })
  latestWorkbench.current = { adoptFirstSession, activateSession }

  useLayoutEffect(() => {
    client.setWriteGuard(() => hostChangePendingRef.current || identityUnconfirmedRef.current)
    client.setExpectedHostId(recordHostId.current)
    return () => { client.setWriteGuard(undefined); client.setExpectedHostId(undefined) }
  }, [client])

  useEffect(() => { mounted.current = true; return () => {
    mounted.current = false
    commandController.current?.abort()
    importController.current?.abort()
  } }, [])

  useEffect(() => {
    const root = panelRef.current
    if (root === null) return
    const update = (): void => setLayout(workbenchTier(root.getBoundingClientRect().width))
    const watches = [NARROW_BREAKPOINT_PX, RECORD_DOCK_BREAKPOINT_PX].map(threshold =>
      createNarrowWatch({ element: root, threshold, win: window }))
    watches.forEach(watch => watch.subscribe(update))
    update()
    return () => watches.forEach(watch => watch.dispose())
  }, [])

  useEffect(() => {
    panelRef.current?.focus()
  }, [])

  const openKnowledge = (): void => {
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : undefined
    setKnowledgeOpen(true)
  }
  const closeKnowledge = (): void => {
    setKnowledgeOpen(false)
    setRulesRevision(revision => revision + 1)
  }
  useEffect(() => {
    if (knowledgeOpen) {
      knowledgeContainer.current?.focus()
    } else if (opener.current) {
      const target = opener.current
      opener.current = undefined
      if (target.isConnected && target.getClientRects().length) target.focus()
      else knowledgeButton.current?.focus()
    }
  }, [knowledgeOpen])

  const onOverlayKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'Escape') {
      if (knowledgeOpen) {
        event.stopPropagation()
        closeKnowledge()
        return
      }
      if (recordMenu !== undefined || deleteTarget !== undefined) {
        event.stopPropagation()
        setRecordMenu(undefined)
        setDeleteTarget(undefined)
        recordLauncher.current?.focus()
        return
      }
      if (recordsOpen && selected !== undefined) {
        event.stopPropagation()
        setRecordsOpen(false)
        recordsButton.current?.focus()
        return
      }
      if (escapeClosesDialog(commandBusy)) {
        event.stopPropagation()
        onClose()
      }
      return
    }
    if (isPage || event.key !== 'Tab') return
    const root = panelRef.current
    if (root === null) return
    const focusables = Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR))
      .filter(element => element.getAttribute('aria-disabled') !== 'true' && element.getClientRects().length > 0)
    const active = document.activeElement
    const current = active === null ? -1 : focusables.indexOf(active as HTMLElement)
    const target = focusables[wrapIndex(focusables.length, current, event.shiftKey)]
    if (target !== undefined) {
      event.preventDefault()
      target.focus()
    }
  }

  useEffect(() => {
    let alive = true
    const sync = listSync.current
    const loadList = async (): Promise<void> => {
      const request = sync.begin()
      const generation = listGeneration.current
      try {
        const data = await client.state()
        if (!alive || !sync.canReportFailure(request) || generation !== listGeneration.current) return
        if (hostChangePendingRef.current && (data.hostId === undefined || data.hostId === recordHostId.current)) return
        const adoption = latestWorkbench.current.adoptFirstSession(data)
        // A new Host's poll is not accepted until SSE confirms it. Keep the old view and say
        // so; stale/retired responses leave the current state untouched.
        if (adoption === 'new-host') {
          updateHostChangePending(true)
          identityUnconfirmedRef.current = true
          setIdentityUnconfirmed(true)
          return
        }
        if (adoption === 'stale') return
        sync.accept(request)
        updateHostChangePending(false)
        const confirmed = data.hostId !== undefined && data.hostId === recordHostId.current
        identityUnconfirmedRef.current = !confirmed
        setIdentityUnconfirmed(!confirmed)
        setOffline(false)
        setLoadError(undefined)
      } catch (caught) {
        if (!alive || !sync.canReportFailure(request) || generation !== listGeneration.current) return
        identityUnconfirmedRef.current = true
        setIdentityUnconfirmed(true)
        setOffline(true); setLoadError(label('notice.connectionFailed',{ message: errorMessage(caught) }))
      }
    }
    void loadList()
    const events = new EventSource(client.eventsUrl())
    let needsFreshSnapshot = false
    events.addEventListener('error', () => {
      needsFreshSnapshot = true
      if (alive) {
        identityUnconfirmedRef.current = true
        setIdentityUnconfirmed(true)
        setOffline(true); setLiveUpdatesLost(true)
      }
    })
    events.addEventListener('snapshot', (event) => {
      const request = sync.begin()
      const data = JSON.parse((event as MessageEvent<string>).data) as WorkbenchState
      if (!alive) return
      if (hostChangePendingRef.current && (data.hostId === undefined || data.hostId === recordHostId.current)) return
      const previousHost = recordHostId.current
      const adoption = latestWorkbench.current.adoptFirstSession(data, true)
      if (adoption !== 'adopted') return
      sync.accept(request)
      const confirmed = data.hostId !== undefined && data.hostId === recordHostId.current
      identityUnconfirmedRef.current = !confirmed
      setIdentityUnconfirmed(!confirmed)
      setOffline(false)
      setLiveUpdatesLost(false)
      updateHostChangePending(false)
      setLoadError(undefined)
      const changedHost = data.hostId !== undefined && data.hostId !== previousHost
      if (needsFreshSnapshot) {
        needsFreshSnapshot = false
        if (!changedHost) latestWorkbench.current.activateSession(selectedRef.current, true)
      }
    })
    events.addEventListener('session', (event) => {
      const session = JSON.parse((event as MessageEvent<string>).data) as SessionBrief & { revision?: number; hostId?: string }
      if (alive && (session.hostId === undefined || session.hostId === recordHostId.current) && (session.revision === undefined || session.revision >= recordRevision.current)) {
        if (session.revision !== undefined) recordRevision.current = session.revision
        setSessions(previous => upsertSession(previous, session))
      }
    })
    const timer = setInterval(() => { void loadList() }, 10_000)
    return () => { alive = false; clearInterval(timer); events.close() }
  }, [client])

  useEffect(() => {
    if (selected === undefined) { setDetail(undefined); setDocumentResult(undefined); return }
    let alive = true
    const epoch = selectionEpoch.current
    let sequence = 0
    const controller = new AbortController()
    const load = async (): Promise<void> => {
      const request = ++sequence
      try {
        const nextDetail = await client.detail(selected, controller.signal)
        if (!alive || epoch !== selectionEpoch.current || request !== sequence || selectedRef.current !== selected || nextDetail.session.id !== selected) return
        if (listedUpdatedAt && nextDetail.session.updatedAt < listedUpdatedAt) return
        setSetupDrafts(previous => {
          const cached = previous.get(selected)
          if (!cached || cached.key === setupDraftKey(nextDetail.session)) return previous
          const updated = new Map(previous)
          updated.delete(selected)
          return updated
        })
        setDetail(nextDetail)
        const nextHash = decisionPlanKey(nextDetail.session)
        setDecisionCache(previous => {
          const cached = previous.get(selected)
          if (!cached || cached.key === nextHash) return previous
          const updated = new Map(previous)
          updated.delete(selected)
          return updated
        })
        setDetailError(undefined)
      } catch (caught) {
        if (alive && epoch === selectionEpoch.current && request === sequence && selectedRef.current === selected && !controller.signal.aborted) { setDetail(undefined); setDetailError(label('notice.detailFailed',{ message: errorMessage(caught) })) }
      }
    }
    void load()
    const timer = setInterval(() => { void load() }, 5_000)
    return () => { alive = false; clearInterval(timer); controller.abort() }
  }, [client, selected, listedUpdatedAt, detailRetry])

  const documentSession = selectedDetail?.session
  const displayedPlan = documentSession?.planReview
  const matchingDraft = documentSession?.preflight && documentSession.draft?.sourcePlanHash === displayedPlan?.sourcePlanHash
    ? documentSession.draft : undefined
  const visibleDraftId = matchingDraft?.id
  const defaultVariant = documentSession?.outputs.reviewedDocx && (!documentSession.preflight || documentSession.state === 'delivered')
    ? 'reviewed' : matchingDraft && ['ready', 'partial'].includes(matchingDraft.status) ? 'draft' : 'source'
  const documentFile = defaultVariant === 'reviewed' ? documentSession?.outputs.hashes?.reviewed ?? documentSession?.outputs.reviewedDocx
    : defaultVariant === 'draft' ? `${String(visibleDraftId)}:${String(displayedPlan?.sourcePlanHash)}`
      : documentSession?.preflight?.sourceHash ?? documentSession?.contractPath
  const currentDocumentKey = JSON.stringify([selected, defaultVariant, visibleDraftId, documentFile])
  const sourceView = sourceInspectionKey === currentDocumentKey && defaultVariant !== 'source'
  const expectedVariant = sourceView ? 'source' : defaultVariant
  const readingPositionKey = sourceView ? JSON.stringify([currentDocumentKey, documentSession?.preflight?.sourceHash, 'source']) : currentDocumentKey
  const documentKey = JSON.stringify([currentDocumentKey, sourceView, documentRetry])
  const doc = documentSession && documentResult?.key === documentKey ? documentResult.value : undefined
  const sourceQuote = doc && expectedVariant === 'source'
    && findingLocation && displayedPlan && findingLocation.sessionId === selected
    && findingLocation.planHash === displayedPlan.sourcePlanHash && findingLocation.generation === planGeneration(displayedPlan)
    ? findingLocation : undefined

  useEffect(() => {
    if (selected === undefined || documentSession?.id !== selected) return
    const epoch = selectionEpoch.current
    const controller = new AbortController()
    let alive = true
    setDocumentLoading(true)
    setDocumentError(undefined)
    setNavigationRequest(undefined)
    setSelectedCommentId(undefined)
    setCommentFocusSeq(0)
    void client.document(selected, controller.signal, sourceView).then(next => {
      if (!alive || epoch !== selectionEpoch.current || selectedRef.current !== selected) return
      const variant = next.variant ?? (next.reviewedDocx ? 'reviewed' : 'source')
      const expectedDigest = expectedVariant === 'source' ? documentSession.preflight?.sourceHash
        : expectedVariant === 'reviewed' ? documentSession.outputs.hashes?.reviewed : undefined
      if (variant !== expectedVariant || (variant === 'draft' && (!next.draftId || next.draftId !== visibleDraftId))
        || (expectedDigest && next.documentSha256 !== expectedDigest)) {
        setDocumentError(label('doc.requestFailed'))
        return
      }
      setDocumentResult({ key: documentKey, value: next })
    }).catch((caught: unknown) => {
      if (!alive || epoch !== selectionEpoch.current || controller.signal.aborted) return
      const key = caught instanceof WorkbenchRpcError && caught.code === 'contract-copilot/document-missing'
        ? expectedVariant === 'source' ? 'doc.missing' : 'doc.reviewMissing'
        : caught instanceof WorkbenchRpcError && caught.code === 'contract-copilot/document-unreadable'
          ? 'doc.unreadable' : 'doc.requestFailed'
      setDocumentError(key === 'doc.requestFailed' && caught instanceof WorkbenchRpcError
        && caught.code.startsWith('contract-copilot/') ? caught.description : label(key))
    }).finally(() => { if (alive) setDocumentLoading(false) })
    return () => { alive = false; controller.abort() }
  }, [client, selected, documentKey])

  const showCurrentDocument = (): void => {
    const position = returnDocumentPosition.current
    setRestoredReading(position?.key === currentDocumentKey ? position : undefined)
    setFindingLocation(undefined)
    setSourceInspectionKey(undefined)
    setNarrowPane('document')
    focusDocumentAfterChange.current = true
  }

  const restoreDocumentPosition = (): void => {
    const position = returnDocumentPosition.current
    const scroller = documentScroll.current
    if (!position || sourceView || !scroller?.clientHeight) return
    returnDocumentPosition.current = undefined
    if (position.key === currentDocumentKey) scroller.scrollTop = position.top
  }

  const removeRecord = async (target: SessionBrief): Promise<void> => {
    const intent = ++listIntent.current
    setRecordBusy(true)
    listGeneration.current += 1
    try {
      const state = await client.remove(target.id, target.updatedAt)
      if (!mounted.current) return
      const adoption = adoptFirstSession(state)
      if (intent !== listIntent.current) return
      setDeleteTarget(undefined)
      setNotice(label(adoption === 'adopted' ? 'list.removed' : 'list.changed'))
    } catch (caught) {
      if (mounted.current && intent === listIntent.current) setNotice(errorMessage(caught))
    } finally { if (mounted.current) setRecordBusy(false) }
  }

  const restoreRecord = async (id: string): Promise<void> => {
    const intent = ++listIntent.current
    setRecordBusy(true)
    listGeneration.current += 1
    try {
      const state = await client.restore(id)
      if (!mounted.current) return
      const adoption = adoptFirstSession(state)
      if (intent !== listIntent.current) return
      setRecordMenu(undefined)
      setShowDeleted(false)
      if (adoption === 'adopted' && !state.deletedSessionIds?.includes(id)) activateSession(id)
      setNotice(label(adoption === 'adopted' ? 'list.restored' : 'list.changed'))
    } catch (caught) {
      if (mounted.current && intent === listIntent.current) setNotice(errorMessage(caught))
    } finally { if (mounted.current) setRecordBusy(false) }
  }

  useEffect(() => {
    if (automationNoticeSettled(detail?.session.automation?.status)) {
      setNotice(current => current === dispatchNotice.current ? undefined : current)
    }
  }, [detail?.session.automation?.status])

  // Keep focus on the selected comment when it opens beside the document.
  useEffect(() => {
    if (!commentsOpen || selectedCommentId === undefined || commentFocusSeq === 0) return
    if (narrow && narrowPane !== 'document') return
    const button = commentButtonRefs.current.get(selectedCommentId)
    button?.scrollIntoView({ block: 'nearest' })
    button?.focus({ preventScroll: true })
  }, [selectedCommentId, commentFocusSeq, narrowPane, narrow, commentsOpen])

  const missing = detail?.session.intakeMissing ?? []
  const session = detail?.session
  const planKey = session && decisionPlanKey(session)
  const cachedDecisions = session && decisionCache.get(session.id)
  const persistedDecisions = session?.planReview?.decisions ?? NO_DECISIONS
  const decisionDrafts = cachedDecisions?.key === planKey && cachedDecisions
    ? cachedDecisions.drafts : persistedDecisions
  const setDecisionDrafts: React.Dispatch<React.SetStateAction<DecisionDrafts>> = update => {
    if (!session || !planKey || session.id !== selectedRef.current || session.planReview?.status !== 'awaiting-decisions') return
    setDecisionCache(previous => {
      const cached = previous.get(session.id)
      const drafts = cached?.key === planKey ? cached.drafts : persistedDecisions
      const updated = new Map(previous)
      // Re-inserting moves the record to the end; the oldest entry is evicted first.
      updated.delete(session.id)
      updated.set(session.id, { key: planKey, drafts: typeof update === 'function' ? update(drafts) : update })
      if (updated.size > 50) {
        const oldest = updated.keys().next().value
        if (oldest !== undefined) updated.delete(oldest)
      }
      return updated
    })
  }
  const preflight = session?.preflight
  const setupKey = session && setupDraftKey(session)
  const cachedSetup = session && setupDrafts.get(session.id)
  const setupDraft = cachedSetup?.key === setupKey ? cachedSetup : undefined
  const reviewContext = setupDraft?.context ?? EMPTY_CONTEXT
  const setupFields: Record<string, string> = { ...preflight?.settings, ...setupDraft?.fields }
  const amendSetup = (update: (previous: SetupDraft) => SetupDraft): void => {
    if (!session || !setupKey || selectedRef.current !== session.id) return
    const id = session.id
    setSetupDrafts(previous => {
      const cached = previous.get(id)
      const draft = cached?.key === setupKey ? cached : { key: setupKey, fields: {}, context: EMPTY_CONTEXT }
      const next = new Map(previous)
      next.delete(id)
      next.set(id, update(draft))
      if (next.size > 30) {
        const oldest = next.keys().next().value
        if (oldest !== undefined) next.delete(oldest)
      }
      return next
    })
  }
  const draft = session?.draft?.sourcePlanHash === session?.planReview?.sourcePlanHash ? session?.draft : undefined
  const needsDraft = Boolean(preflight || session?.draft)
  const draftReadable = Boolean(draft?.id) && (draft?.status === 'ready' || draft?.status === 'partial')
  const busyAgent = session?.automation?.status === 'running-analysis' || session?.automation?.status === 'running-delivery'
  const finalApproved = session?.planReview?.status === 'approved'
  const pendingDeliverables = session?.state === 'plan_ready' && !finalApproved && draftReadable ? draft : undefined
  const finalDeliverables = Boolean(session?.outputs.reviewedDocx && (!preflight || (finalApproved && session.state === 'delivered')))
  const delivered = session?.state === 'delivered'
  const canRetryFinal = finalApproved && !busyAgent && session?.state === 'plan_ready'
  const failedFinal = Boolean(preflight && canRetryFinal && session?.automation?.status === 'failed')
  const stage = detail === undefined ? undefined : guideStage(detail.session)
  const analysisAvailable = session !== undefined && !busyAgent
    && (['created', 'intake_done', 'failed', 'rejected', 'partial'].includes(session.state)
      || (session.state === 'plan_ready' && !finalApproved && draft?.status === 'failed') || failedFinal)
  const needsSetup = Boolean(preflight && session?.state === 'created' && !session.intake)
  const priorFinding = detail && returnTarget?.sessionId === selected ? returnTarget : undefined
  const priorPlan = detail?.session.planReview
  const priorPlanMatches = priorFinding && priorPlan?.sourcePlanHash === priorFinding.sourcePlanHash
    && planGeneration(priorPlan) === priorFinding.generation
    && detail?.findings.some((finding, index) => findingId(finding, index) === priorFinding.findingId)
  const reviewing = Boolean(stage === 'review' && planKey && session?.planReview?.status === 'awaiting-decisions' && pendingDeliverables)
  const queue = reviewing && detail ? reviewQueueRows(detail.findings, decisionDrafts) : []
  const cursor = reviewCursor?.plan === planKey ? reviewCursor : undefined
  const selectedItem = cursor?.id ?? (priorPlanMatches ? priorFinding?.findingId : undefined)
  const active = queue.find(r => r.id === selectedItem) ?? queue[0]
  const decided = queue.filter(r => r.decided).length
  const pendingOnly = pendingPlan !== undefined && pendingPlan === planKey
  const changed = hasUnsavedDecisions(decisionDrafts, persistedDecisions)
  const focusToken = cursor?.seq ? String(cursor.seq) : priorPlanMatches ? priorFinding?.findingId : undefined
  const pick = (id: string, pane: 'operations' | 'document' = 'operations'): void => {
    if (!planKey || !queue.some(r => r.id === id)) return
    setRestoredReading(undefined)
    setReviewCursor({ plan: planKey, id, seq: ++reviewFocusSeq.current })
    setSourceInspectionKey(undefined)
    setFindingLocation(undefined)
    setNavigationRequest(undefined)
    setSelectedCommentId(undefined)
    setEngineCommentIntent(false)
    setCommentsOpen(false)
    setReviewToolsOpen(false)
    setCommentRelation('reading')
    setNarrowPane(pane)
    returnDocumentPosition.current = undefined
    // A fresh pick supersedes the saved reading position: when the document pane is
    // hidden (narrow layout) the reveal must still run once it becomes visible.
    lastDocumentPosition.current = undefined
  }
  const indexProps = { rows: queue, active, pendingOnly, pick, filter: (flag: boolean) => setPendingPlan(flag ? planKey : undefined) }
  const currentInspection = findingLocation && displayedPlan && findingLocation.sessionId === selected
    && findingLocation.planHash === displayedPlan.sourcePlanHash && findingLocation.generation === planGeneration(displayedPlan)
    ? findingLocation : undefined
  const returnToReviewFinding = (id: string): void => {
    if (reviewing) { pick(id); return }
    if (session && displayedPlan) {
      setReturnTarget({ sessionId: session.id, contractName: session.contractName, findingId: id,
        sourcePlanHash: displayedPlan.sourcePlanHash, generation: planGeneration(displayedPlan) })
    }
    setSourceInspectionKey(undefined)
    setFindingLocation(undefined)
    setCommentsOpen(false)
    setNarrowPane('operations')
  }
  const anchorKey = JSON.stringify([currentDocumentKey, planKey, active?.id, focusToken])
  const pageView = documentMode === 'pages' && Boolean(documentSession?.preflight)
  useLayoutEffect(() => {
    const desired = documentMode === 'auto' ? ((documentWidth ?? 520) >= 520 ? 'engine' : 'flow') : documentMode
    if (desired === 'pages' || desired === activeReader) return
    const scroller = documentScroll.current
    if (!readersShareLayout(activeReader, desired)) { lastDocumentPosition.current = undefined; setRestoredReading(undefined) }
    else if (!pageView && scroller?.clientHeight && lastDocumentPosition.current?.key === readingPositionKey) {
      setRestoredReading({ key: readingPositionKey, top: scroller.scrollTop })
    }
    setActiveReader(desired)
  }, [documentMode, documentWidth, activeReader, pageView, readingPositionKey])
  const engineView = !pageView && activeReader === 'engine'
  const selectedComment = doc?.comments.find(comment => comment.id === selectedCommentId)
  const target: EngineTarget | undefined = sourceQuote ? { kind: 'quote', quote: sourceQuote.text }
    : engineCommentIntent && selectedComment ? { kind: 'comment', comment: selectedComment }
    : active && expectedVariant === 'draft' ? {
      kind: 'change', id: active.id, finding: active.finding,
      documentLevel: Boolean(detail?.findingEvidence?.[active.id]?.documentLevel) || active.finding.action === 'report-only',
    } : undefined
  const engineLocation = target && { key: JSON.stringify([documentKey, planKey, target.kind,
    target.kind === 'comment' ? target.comment.id : target.kind === 'quote' ? target.quote : anchorKey, locateSeq]), target }

  useEffect(() => {
    const cached = pendingSessionView.current
    if (!cached || selected === undefined || detail?.session.id !== selected) return
    pendingSessionView.current = undefined
    const validFinding = cached.value.findingId === undefined || queue.some(row => row.id === cached.value.findingId)
    const resumeSource = cached.value.sourceInspectionKey === currentDocumentKey && defaultVariant !== 'source'
    if (cached.planKey !== planKey || !validFinding || cached.value.documentKey !== currentDocumentKey
      || !documentVersionIsVerifiable(documentSession, resumeSource ? 'source' : defaultVariant)) {
      dispatchNotice.current = label('notice.viewChanged')
      setNotice(dispatchNotice.current)
      return
    }
    if (cached.value.documentTop !== undefined) {
      const key = resumeSource ? JSON.stringify([currentDocumentKey, documentSession?.preflight?.sourceHash, 'source']) : currentDocumentKey
      setRestoredReading({ key, top: cached.value.documentTop })
    }
    if (cached.value.findingId !== undefined) {
      setReviewCursor({ plan: planKey!, id: cached.value.findingId, seq: ++reviewFocusSeq.current })
    }
    setCommentsOpen(cached.value.commentsOpen)
    setReviewToolsOpen(cached.value.reviewToolsOpen)
    setCommentRelation(cached.value.commentRelation)
    setSelectedCommentId(cached.value.selectedCommentId)
    setExpandedFollowup(cached.value.expandedFollowup)
    setNarrowPane(cached.value.narrowPane)
    setAnswers(cached.value.answers)
    if (resumeSource) {
      setSourceInspectionKey(currentDocumentKey)
      returnDocumentPosition.current = cached.value.returnPosition
    }
    setDocumentMode(cached.value.documentMode)
    setFitDocumentWidth(cached.value.fitDocumentWidth)
    setTextOnly(cached.value.textOnly)
  }, [detail, planKey, queue, currentDocumentKey, selected])
  const acceptedNotice = (signal: AbortSignal, message: string): string => {
    if (!signal.aborted) dispatchNotice.current = message
    return message
  }

  // Commands and their completion messages belong to the selection that initiated them.
  const sessionCommand = async (
    action: (id: string, signal: AbortSignal) => Promise<string>,
    failureKey: 'notice.analysisStartFailed' | 'notice.approveFailed' | 'notice.stopFailed' | 'notice.retryFailed' | 'notice.recheckFailed',
  ): Promise<void> => {
    if (hostChangePendingRef.current || identityUnconfirmedRef.current) {
      dispatchNotice.current = label(hostChangePendingRef.current ? 'notice.hostChangePending' : 'notice.identityUnconfirmed')
      setNotice(dispatchNotice.current)
      return
    }
    if (!selected || selected !== selectedRef.current || session?.id !== selected || commandController.current) return
    const controller = new AbortController()
    commandController.current = controller
    dispatchNotice.current = undefined
    setNotice(undefined)
    setCommandBusy(true)
    try {
      const message = await action(selected, controller.signal)
      if (!controller.signal.aborted && mounted.current) setNotice(message)
    } catch (caught) {
      if (!controller.signal.aborted && mounted.current) setNotice(label(failureKey, { message: errorMessage(caught) }))
    } finally {
      if (commandController.current === controller && mounted.current) {
        commandController.current = undefined
        setDetail(undefined)
        setCommandBusy(false)
        setDetailRetry(value => value + 1)
      }
    }
  }

  const runAnalysis = (): Promise<void> => sessionCommand(async (id, signal) => {
    if (needsSetup && preflight && session) {
      if (!contextValid || !reviewContext.contractType) throw new Error(contextCopy.contextInvalid)
      const fields: Record<string, string> = {}
      for (const field of [...requiredSetup, ...optionalSetup]) {
        if (field === 'clientName' && reviewContext.clientId) continue
        const value = setupFields[field]?.trim()
        if (value) fields[field] = value
      }
      await client.runDraftReview(id, { expectedUpdatedAt: session.updatedAt, sourceHash: preflight.sourceHash, fields, context: { ...reviewContext, contractType: reviewContext.contractType } }, signal)
      return acceptedNotice(signal, label('setup.started'))
    }
    if (preflight) {
      await client.runAnalysis(id, signal)
      return acceptedNotice(signal, label('setup.resumed'))
    }
    if (missing.some(item => (answers[item.field] ?? '').trim() === '')) return label('notice.intakeMissing')
    if (missing.length > 0) await client.submitAnswers(id, answers, signal)
    signal.throwIfAborted()
    await client.runAnalysis(id, signal)
    return acceptedNotice(signal, label('notice.analysisStarted'))
  }, 'notice.analysisStartFailed')

  const approveAndDeliver = (): Promise<void> => sessionCommand(async (id, signal) => {
    if (session?.state !== 'plan_ready' || detail?.session.planReview?.status !== 'awaiting-decisions' || busyAgent || (needsDraft && !draftReadable)) return label('draft.pending')
    const requests = decisionRequests(detail.findings, decisionDrafts)
    if (!requests) return label('notice.decisionsMissing')
    const result = await client.approvePlan(id, detail.session.planReview.sourcePlanHash, requests, signal, draft?.id)
    signal.throwIfAborted()
    try { await client.runDelivery(id, signal) }
    catch (error) {
      return label('output.dispatchFailed') + ' ' + errorMessage(error)
    }
    return acceptedNotice(signal, label('notice.planLocked', { approved: result.approvedFindings, omitted: result.omittedFindings }))
  }, 'notice.approveFailed')

  const cancelAgent = (): Promise<void> => sessionCommand(async (id, signal) => {
    await client.cancel(id, signal)
    return label('notice.agentStopped')
  }, 'notice.stopFailed')

  const retryDelivery = (): Promise<void> => sessionCommand(async (id, signal) => {
    await client.runDelivery(id, signal)
    return acceptedNotice(signal, label('notice.retryStarted'))
  }, 'notice.retryFailed')

  const retryDraft = (): Promise<void> => sessionCommand(async (id, signal) => {
    if (!session?.planReview) return label('draft.pending')
    await client.renderDraft(id, session.planReview.sourcePlanHash, signal)
    return acceptedNotice(signal, label('draft.retrying'))
  }, 'notice.retryFailed')

  const startReview = async (file: File): Promise<void> => {
    if (importController.current) return
    const intent = ++listIntent.current
    const controller = new AbortController()
    importController.current = controller
    setImporting(true)
    setNotice(undefined)
    try {
      const result = await client.startFile(file, controller.signal)
      if (controller.signal.aborted || !mounted.current || listIntent.current !== intent) return
      listGeneration.current += 1
      activateSession(result.sessionId)
      setShowDeleted(false)
      setRecordsOpen(false)
      setNarrowPane('document')
      focusDocumentAfterChange.current = true
    } catch (caught) {
      if (!controller.signal.aborted && mounted.current && listIntent.current === intent) {
        setNotice(caught instanceof WorkbenchRpcError && caught.code === 'invalid-docx'
          ? label('newReview.invalid') : label('notice.createFailed', { message: errorMessage(caught) }))
      }
    } finally {
      if (importController.current === controller && mounted.current) {
        importController.current = undefined
        setImporting(false)
      }
    }
  }

  const submitRecheck = (): Promise<void> => sessionCommand(async (id, signal) => {
    const result = await client.recheck(id, recheckPath.trim(), signal)
    if (!signal.aborted) setRecheckPath('')
    return result.hint
  }, 'notice.recheckFailed')

  const stats = detail?.session.outputs.stats
  const comments: DocComment[] = doc?.comments ?? []

  const selectSession = (id: string): void => {
    listIntent.current += 1
    importController.current?.abort()
    activateSession(id)
  }

  /** Comment-list click: read the note without guessing or changing the current risk. */
  const openComment = (comment: DocComment): void => {
    setEngineCommentIntent(true)
    setNarrowPane('document')
    setCommentsOpen(true)
    setReviewToolsOpen(false)
    setCommentRelation('reading')
    const next = commentOpenUpdate(navigationSeq.current, comment)
    navigationSeq.current = next.navigationRequest.seq
    setNavigationRequest(next.navigationRequest)
    setSelectedCommentId(next.selectedCommentId)
    setLocateSeq(value => value + 1)
  }

  const linkComment = (findingId: string | undefined): void => {
    if (findingId === undefined || !planKey || !queue.some(row => row.id === findingId)) return
    setCommentRelation('current')
    if (cursor?.id !== findingId) setReviewCursor({ plan: planKey, id: findingId, seq: ++reviewFocusSeq.current })
  }

  const linkFromWord = (refId: string, marker: NavNode | null, rendered: 'word' | 'simple'): void => {
    const comment = doc?.comments.find(item => item.id === refId)
    const paragraph = marker instanceof Element ? marker.closest<HTMLElement>('p:not(header p,footer p,.docx-comment-popover p)') : null
    const root = paragraph?.closest(rendered === 'word' ? '.ccp-docx-word' : '.ccp-docx-simple')
    if (!reviewing || expectedVariant !== 'draft' || !doc || !comment || !paragraph || !root || !detail) return
    const text = clauseText(paragraph)
    const paragraphs = [...root.querySelectorAll<HTMLElement>('p:not(header p,footer p,.docx-comment-popover p)')]
    const linkedId = linkedCommentFindingAtClause(detail.findings, comment, doc.comments, text)
    const finding = detail.findings.find(item => item.id === linkedId)
    if (!finding) return
    const match = matchClause(paragraphs.map(clauseText), finding, false)
    if (typeof match !== 'number' || paragraphs[match] !== paragraph) return
    linkComment(linkedId)
  }

  /** Body marker click: link only a same-draft, same-paragraph, same-text finding. */
  const handleCommentRefActivated = useCallback((view: 'word' | 'simple', refId: string, target: NavNode | null): void => {
    if (!doc) return
    const comment = findDocCommentByRefId(doc.comments, view, refId)
    if (comment === undefined) return
    setNavigationRequest(undefined)
    setSelectedCommentId(comment.id)
    setCommentFocusSeq(value => value + 1)
    setCommentsOpen(true)
    setReviewToolsOpen(false)
    setNarrowPane('document')
    const paragraph = target instanceof Element ? target.closest('p[data-review-clause]') as HTMLElement | null : null
    const linkedId = reviewing && expectedVariant === 'draft' && paragraph
      ? linkedCommentFindingAtClause(detail?.findings ?? [], comment, doc.comments, clauseText(paragraph)) : undefined
    const linked = linkedId !== undefined && linkedId === paragraph?.dataset.reviewClause
    setCommentRelation(linked ? 'current' : 'reading')
    if (linked && planKey) {
      setSourceInspectionKey(undefined)
      setReviewCursor({ plan: planKey, id: linkedId, seq: ++reviewFocusSeq.current })
      returnDocumentPosition.current = undefined
    }
  }, [doc, detail?.findings, planKey, reviewing, expectedVariant])

  // Keep a selected/restored older record visible beyond the recent-list projection.
  const activeRows: SessionBrief[] = detail !== undefined && detail.session.id === selected && !sessions.some(row => row.id === selected)
    ? [{ id: detail.session.id, contractName: detail.session.contractName, state: detail.session.state,
      updatedAt: detail.session.updatedAt, automationStatus: detail.session.automation?.status,
      clientName: detail.session.reviewContext?.client?.name ?? detail.session.intake?.clientName,
      partyRole: detail.session.intake?.partyRole }, ...sessions]
    : sessions

  const filePicker = (name: string): React.JSX.Element => <>
    <label className="ccp-upload" style={S.btn}>
      <span aria-hidden="true">＋</span>{name}
      <input type="file" aria-label={name} accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        disabled={importing || identityUnconfirmed || hostChangePending} onChange={event => {
          const file = event.currentTarget.files?.[0]
          event.currentTarget.value = ''
          if (file) void startReview(file)
        }} />
    </label>
    {importing ? <span className="ccp-upload-state" role="status">{label('newReview.opening')}</span> : null}
  </>

  const listNeedle = listQuery.trim().toLocaleLowerCase()
  const visibleRows = (showDeleted ? deletedSessions : activeRows)
    .filter(row => listNeedle === '' || row.contractName.toLocaleLowerCase().includes(listNeedle))

  const canShowComments = comments.length > 0
  const showingComments = canShowComments && commentsOpen
  const commentSeenSeparately = reviewing && showingComments && commentRelation === 'reading'
  const commentsInDocument = narrow || (engineView && !engineGutter) || delivered
  const reviewPicker = reviewing ? <ReviewPicker {...indexProps} /> : null
  const activeLocationLabel = active
    ? active.finding.action === 'report-only' || detail?.findingEvidence?.[active.id]?.documentLevel
      ? globalLabel : `${findingText(active.finding, 'clause') ?? active.id} ↗`
    : undefined
  const toggleReviewTools = (): void => {
    if (!reviewToolsOpen) {
      setNavigationRequest(undefined)
      setSelectedCommentId(undefined)
      setCommentsOpen(false)
    }
    setReviewToolsOpen(!reviewToolsOpen)
    setNarrowPane('operations')
  }
  const reviewToolsButton = <button type="button" className="ccp-sub" aria-expanded={reviewToolsOpen}
    onClick={toggleReviewTools}>{reviewToolsOpen ? label('decision.returnToFinding') : label('desk.tools')}</button>
  const closeComments = (): void => {
    if (reviewing && active) { pick(active.id, 'document'); return }
    setNavigationRequest(undefined)
    setSelectedCommentId(undefined)
    setEngineCommentIntent(false)
    setCommentsOpen(false)
  }
  const switchReader = (mode: DocumentMode): void => {
    const scroller = documentScroll.current
    const to = mode === 'auto' ? ((documentWidth ?? 520) >= 520 ? 'engine' : 'flow') : mode
    if (!readersShareLayout(activeReader, to)) { lastDocumentPosition.current = undefined; setRestoredReading(undefined) }
    else if (scroller?.clientHeight) setRestoredReading({ key: readingPositionKey, top: scroller.scrollTop })
    setDocumentMode(mode)
  }
  const readerAfter = <>
    {canShowComments ? <button type="button" className="ccp-sub" aria-pressed={showingComments}
      onClick={() => {
        if (showingComments) closeComments()
        else {
          setReviewToolsOpen(false)
          setCommentsOpen(true)
        }
      }}>{showingComments ? label('comments.close') : label('comments.open', { count: comments.length })}</button> : null}
    {reviewing && !narrow ? reviewToolsButton : null}
  </>
  const showRecords = recordsOpen || selected === undefined
  const recordsDocked = !reviewing && recordsOpen && selected !== undefined && layout === 'dock'
  const recordsOnly = showRecords && !recordsDocked
  const showDocument = !recordsOnly && (!narrow || narrowPane === 'document')
  const showOperations = !recordsOnly && (!narrow || narrowPane === 'operations')
  const operationsLabel = label(delivered ? 'pane.results' : needsSetup ? 'pane.settings' : 'comments.review')
  const activeTitle = session?.contractName ?? activeRows.find(row => row.id === selected)?.contractName
  const activeState = session?.state ?? selectedRow?.state

  const showOperationsPane = (): void => {
    if (sourceView && currentInspection && reviewing) { pick(currentInspection.findingId); return }
    setNarrowPane('operations')
    panelRef.current?.querySelector<HTMLButtonElement>('#ccp-tab-operations')?.focus({ preventScroll: true })
  }

  useEffect(() => {
    if (recordsOpen && !knowledgeOpen) recordsSearch.current?.focus({ preventScroll: true })
  }, [recordsOpen])

  useEffect(() => {
    if (!showDocument || !focusDocumentAfterChange.current) return
    focusDocumentAfterChange.current = false
    documentPanel.current?.focus({ preventScroll: true })
  })

  const renderComments = (): React.JSX.Element => {
    const { selectedGroup, otherGroups } = splitSelectedCommentGroup(comments, selectedCommentId)
    const entries = sidebarCommentEntries(selectedGroup, selectedCommentId)
    const selectedEntry = entries.find(entry => entry.selected)
    const sameParagraph = entries.filter(entry => !entry.selected)
    const renderEntry = (entry: (typeof entries)[number]): React.JSX.Element => <article key={entry.comment.id}
      aria-label={entry.selected ? label('comments.selected') : undefined}
      style={entry.selected ? { ...S.commentBlock, marginBottom: 0, overflowWrap: 'anywhere' } : undefined}>
      <button type="button" className="ccp-comment-entry"
        ref={node => upsertCommentButtonRef(commentButtonRefs.current, entry.comment.id, node)} {...entry.attributes}
        style={commentRowStyle(entry.selected)} aria-label={entry.ariaLabel} onClick={() => openComment(entry.comment)}>
        <div style={{ fontWeight: 550 }}>{authorShortName(entry.comment.author)}</div>
        {entry.selected && entry.comment.date
          ? <div style={S.muted}><time dateTime={entry.comment.date}>{recordTime(entry.comment.date)}</time></div>
          : null}
        {!entry.selected ? <div style={S.muted}>{commentBodyExcerpt(entry.comment.text)}</div> : null}
      </button>
      {entry.selected ? <div className="ccp-selected-comment">{entry.comment.text}</div> : null}
    </article>
    return <section aria-label={label('comments.open', { count: comments.length })} data-review-comments
      data-comment-relation={commentRelation} style={{
        ...S.card, background: token('--dsw-alias-bg-layer-2', '#fff'), marginBottom: narrow ? 8 : 0,
      }}>
      {selectedEntry ? <div className="ccp-comment-current">
        <div className="ccp-comment-caption">{commentRelation === 'current' ? label('comments.currentFinding') : label('comments.readingOnly')}</div>
        {renderEntry(selectedEntry)}
      </div> : <p style={S.muted}>{label('comments.choose')}</p>}
      {sameParagraph.length && !(engineView && engineGutter) ? <details className="ccp-same-paragraph">
        <summary>{label('comments.sameParagraph', { count: sameParagraph.length })}</summary>
        <div style={{ display: 'grid', gap: 4 }}>{sameParagraph.map(renderEntry)}</div>
      </details> : null}
      {otherGroups.length && !(engineView && engineGutter) ? <details className="ccp-all-comments" open={selectedEntry ? undefined : true}>
        <summary>{label(selectedEntry ? 'comments.others' : 'comments.open', { count: otherGroups.reduce((sum, group) => sum + group.length, 0) })}</summary>
        <div style={{ display: 'grid', gap: 8 }}>{otherGroups.map(group => <div key={group[0]?.id} className="ccp-comment-group">
          <div className="ccp-comment-caption">{group[0]?.anchor.paragraphIndex === undefined
            ? label('comments.unlocated') : label('comments.paragraph', { index: group[0].anchor.paragraphIndex + 1 })}</div>
          <div style={{ display: 'grid', gap: 4 }}>{sidebarCommentEntries(group, selectedCommentId).map(renderEntry)}</div>
        </div>)}</div>
      </details> : null}
    </section>
  }

  /** Render one workbench section by manifest id; shared by wide columns and narrow tabs. */
  const renderSection = (id: WorkbenchSectionId): React.JSX.Element | null => {
    switch (id) {
      case 'tasks':
        return (
          <div key={id} className="ccp-record-list">
            <div className="ccp-record-controls">
              <input ref={recordsSearch} type="search" aria-label={label('list.search')} className="ccp-field" style={S.input} placeholder={label('list.search')} value={listQuery} onChange={event => setListQuery(event.target.value)} />
              <div className="ccp-record-import">{filePicker(label('newReview.file'))}</div>
            </div>
            <div className="ccp-record-filters">
              <div className="ccp-segments" data-side={showDeleted ? 'second' : 'first'}>
                <button type="button" className="ccp-segment" aria-pressed={!showDeleted} onClick={() => { listIntent.current++; setShowDeleted(false); setRecordMenu(undefined); setDeleteTarget(undefined) }}>{label('list.active')}</button>
                <button type="button" className="ccp-segment" aria-pressed={showDeleted} onClick={() => { listIntent.current++; setShowDeleted(true); setRecordMenu(undefined); setDeleteTarget(undefined) }}>{label('list.deleted')}</button>
              </div>
              <span style={{ ...S.muted, marginLeft: 'auto' }}>{label('list.count', { count: visibleRows.length })}</span>
            </div>
            {!showDeleted && sessions.length >= 30 ? <div style={{ ...S.muted, marginBottom: 8 }}>{label('list.capped')}</div> : null}
            {deleteTarget !== undefined ? <div role="alertdialog" aria-label={label('list.removePrompt', { name: deleteTarget.contractName })} style={S.card}>
              <div>{label('list.removePrompt', { name: deleteTarget.contractName })}</div>
              <div style={{ ...S.muted, marginTop: 6 }}>{label('list.removeHint')}</div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 8 }}>
                <button autoFocus type="button" className="ccp-btn" style={S.secondaryBtn} disabled={recordBusy} onClick={() => { setDeleteTarget(undefined); recordLauncher.current?.focus() }}>{label('list.cancel')}</button>
                <button type="button" className="ccp-btn" style={S.btn} disabled={recordBusy || identityUnconfirmed || hostChangePending}
                  onClick={() => { void removeRecord(deleteTarget) }}>{label('list.remove')}</button>
              </div>
            </div> : null}
            {visibleRows.length === 0 ? <div style={S.muted}>{listNeedle !== '' ? label('list.noMatch', { query: listQuery.trim() }) : showDeleted ? label('list.deletedEmpty') : label('newReview.empty')}</div> : null}
            <RecordList rows={visibleRows} selected={selected} deleted={showDeleted} menuId={recordMenu}
              busy={recordBusy || identityUnconfirmed || hostChangePending}
              select={id => {
                setRecordMenu(undefined)
                selectSession(id)
                setRecordsOpen(false)
                setNarrowPane('document')
                focusDocumentAfterChange.current = true
              }}
              openMenu={(id, launcher) => { recordLauncher.current = launcher; setRecordMenu(current => current === id ? undefined : id); setDeleteTarget(undefined) }}
              remove={row => { setDeleteTarget(row); setRecordMenu(undefined) }} restore={id => { void restoreRecord(id) }} />
          </div>
        )
      case 'document':
        return (
          <div key={id} style={{ ...S.paneColumn, maxWidth: '100%' }}>
            {sourceView ? <div className="ccp-source-bar" role="status">
              <div className="ccp-source-bar-copy">
                <strong>{label('decision.sourceInspecting', { findingId: currentInspection?.findingId ?? '' })}</strong>
                {currentInspection ? <span className="ccp-muted">{findingTitle(detail?.findings.find((finding, index) => findingId(finding, index) === currentInspection.findingId) ?? {}) ?? ''}</span> : null}
              </div>
              <div className="ccp-source-bar-actions">
                {currentInspection ? <button type="button" className="ccp-btn" style={S.btn}
                  onClick={() => returnToReviewFinding(currentInspection.findingId)}>{label('decision.returnToFinding')}</button> : null}
                <button type="button" className="ccp-btn" style={S.secondaryBtn}
                  onClick={showCurrentDocument}>{label('doc.backToReview')}</button>
              </div>
            </div> : null}
            {commentsInDocument && showingComments ? <div style={{ flexShrink: 0, maxHeight: 'min(22vh, 160px)', overflow: 'auto', overscrollBehavior: 'contain' }}>
              {renderComments()}
            </div> : null}
            <div data-review-document-scroll="" style={{ ...S.paneColumn, padding: 0 }}>
              {preflight && needsSetup ? <section style={S.card}>
                <strong>{label('setup.firstRead')}</strong>
                <p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', maxHeight: '9em', overflowY: 'auto' }}>{preflight.excerpt}</p>
                {preflight.partyA || preflight.partyB ? <div>{label('setup.parties')}
                  {preflight.partyA ? <div>{label('setup.partyA')} · {preflight.partyA}</div> : null}
                  {preflight.partyB ? <div>{label('setup.partyB')} · {preflight.partyB}</div> : null}
                </div> : null}
                {narrow ? <button type="button" style={S.secondaryBtn} onClick={showOperationsPane}>{label('setup.next')}</button> : null}
              </section> : null}
              {doc !== undefined && selected !== undefined ? (
                engineView ? <div className="ccp-reader-host"><DocumentReader
                  label={label(expectedVariant === 'reviewed' ? 'doc.reviewed' : expectedVariant === 'draft' ? 'doc.draft' : 'doc.source')}
                  controls={<div className="ccp-reader-actions">
                    {active && !sourceView ? <button className="ccp-sub ccp-locate-current" type="button"
                      onClick={() => pick(active.id, 'document')}>{activeLocationLabel ?? focusLabel}</button> : null}
                    {readerAfter}
                    <ReadingMenu>
                      <button className="ccp-sub" type="button" onClick={() => setFitDocumentWidth(value => !value)}>
                        {label(fitDocumentWidth ? 'doc.showPaper' : 'doc.showFit')}
                      </button>
                      <button className="ccp-sub" type="button" onClick={() => switchReader('flow')}>{label('pages.flow')}</button>
                      {preflight ? <button className="ccp-sub" type="button" onClick={() => switchReader('pages')}>{label('engine.checkPagination')}</button> : null}
                      <a className="ccp-sub" download href={client.downloadUrl(selected, expectedVariant === 'draft' ? 'draft-reviewed' : expectedVariant, doc.draftId, doc.documentSha256)}>{label('doc.downloadWord')}</a>
                    </ReadingMenu>
                  </div>}>
                  <WordEnginePane key={documentKey}
                  url={client.downloadUrl(selected, expectedVariant === 'draft' ? 'draft-reviewed' : expectedVariant, doc.draftId, doc.documentSha256)}
                  fitWidth={fitDocumentWidth} visible={showDocument && !knowledgeOpen} location={engineLocation}
                  comments={comments} findings={reviewing && expectedVariant === 'draft' ? detail?.findings : undefined}
                  onLocateResult={(request, result) => {
                    if (engineLocation?.key !== request.key) return
                    setAnchorNotice(result.status === 'found' ? undefined : { key: anchorKey, message: label(
                      result.status === 'documentLevel' ? 'desk.whole' : result.status === 'ambiguous' ? 'engine.ambiguous' : 'engine.missing') })
                    if (request.target.kind === 'comment' && result.status === 'found') linkComment(result.linkedFinding)
                  }}
                  scrollRef={documentScroll} savedScrollTop={restoredReading?.key === readingPositionKey ? restoredReading.top
                    : lastDocumentPosition.current?.key === readingPositionKey ? lastDocumentPosition.current.top : undefined}
                  onScrollPosition={top => { if (doc && documentScroll.current?.clientHeight) lastDocumentPosition.current = { key: readingPositionKey, top } }}
                  onSelectComment={id => {
                    const comment = doc.comments.find(item => item.id === id)
                    if (comment) { openComment(comment); setCommentFocusSeq(value => value + 1) }
                  }}
                  onGutterChange={setEngineGutter} onUseContinuous={() => switchReader('flow')}>
                </WordEnginePane>
                </DocumentReader></div> :
                pageView ? <ReviewPages key={documentKey} version={documentSession!.updatedAt} client={client} sessionId={selected} variant={expectedVariant} draftId={doc.draftId}
                  location={active && expectedVariant === 'draft' ? { key: anchorKey,
                    quote: detail?.findingEvidence?.[active.id]?.documentLevel || active.finding.action === 'report-only' ? undefined
                      : findingText(active.finding,'replacement_text') ?? findingText(active.finding,'target_text') }
                    : commentPageLocation(doc, selectedCommentId)}
                  onClose={() => switchReader('auto')} onFlow={() => switchReader('flow')} /> :
                <WordPane key={documentKey} client={client} sessionId={selected} variant={expectedVariant}
                  draftId={doc.draftId} documentSha256={doc.documentSha256} fallbackHtml={doc.html}
                  label={label(expectedVariant === 'reviewed' ? 'doc.reviewed' : expectedVariant === 'draft' ? 'doc.draft' : 'doc.source')}
                  onPages={preflight ? () => switchReader('pages') : undefined} onEngine={() => switchReader('engine')}
                  draftAnchor={expectedVariant === 'draft' && active ? {
                    key: anchorKey, id: active.id, rows: queue,
                    evidence: detail?.findingEvidence, pick,
                    report: message => setAnchorNotice(message ? { key: anchorKey, message } : undefined),
                  } : undefined}
                  visible={showDocument && !knowledgeOpen}
                  compactReading={documentMode === 'auto' && (documentWidth ?? 520) < 520}
                  toolbarAfter={readerAfter} locateLabel={activeLocationLabel}
                  fitWidth={fitDocumentWidth} onToggleFit={() => setFitDocumentWidth(value => !value)} onReady={restoreDocumentPosition}
                  savedScrollTop={restoredReading?.key === readingPositionKey ? restoredReading.top
                    : lastDocumentPosition.current?.key === readingPositionKey ? lastDocumentPosition.current.top : undefined}
                  textOnly={textOnly} onToggleText={setTextOnly}
                  scrollRef={documentScroll} onScrollPosition={top => {
                    if (doc && documentScroll.current?.clientHeight) lastDocumentPosition.current = { key: readingPositionKey, top }
                  }}
                  sourceQuote={sourceQuote} focusSourceQuote={narrow} navigationRequest={navigationRequest} onNavigationMiss={setNotice}
                  onCommentLocated={linkFromWord} onCommentRefActivated={handleCommentRefActivated} />
              ) : documentError !== undefined ? <div role="alert" style={{ ...S.card, overflowWrap: 'anywhere' }}>
                <strong>{label('doc.unavailable')}</strong><p>{documentError}</p>
                {expectedVariant === 'source' ? <div style={S.muted}>{detail?.session.contractPath}</div> : null}
                <button type="button" className="ccp-btn" style={{ ...S.secondaryBtn, marginTop: 10 }} onClick={() => setDocumentRetry(value => value + 1)}>{label('doc.retry')}</button>
              </div> : <div role="status" style={S.muted}>{label(documentLoading || selected ? 'doc.loading' : 'doc.selectPrompt')}</div>}
            </div>
          </div>
        )
      case 'status':
        if (delivered && preflight && finalDeliverables) return null
        // The guide already carries name, state, progress and errors for workbench-first records.
        if (preflight && stats === undefined) return null
        return (
          <div key={id} data-review-session={session?.id} style={S.card}>
            {preflight ? null : <div style={{ marginTop: 6 }}><span style={S.pill}>{detail === undefined ? '—' : label(STATE_KEYS[detail.session.state])}</span></div>}
            {session && !stage ? <strong style={{ display: 'block', overflowWrap: 'anywhere' }}>{session.contractName}</strong> : null}
            {session?.automation && !stage ? <div style={{ marginTop: 7, fontSize: 12 }}>{label(AUTOMATION_KEYS[session.automation.status])}</div> : null}
            {detail?.session.automation?.error !== undefined && !stage ? <div role="alert" style={{ ...S.muted, color: token('--dsw-alias-state-error-primary', '#b03a2e'), marginTop: 5 }}>{detail.session.automation.error}</div> : null}
            {detail !== undefined && !stage ? <ReviewProgress session={detail.session} /> : null}
            {stats !== undefined ? <div style={{ marginTop: 8, ...S.muted }}>{label('status.stats', { applied: stats.applied, failed: stats.failed, reportOnly: stats.reportOnly })}</div> : null}
            {!preflight && analysisAvailable && !needsSetup && missing.length === 0 ? (
                <button type="button" className="ccp-btn" style={{ ...(canRetryFinal ? S.secondaryBtn : S.btn), marginTop: 9, width: '100%' }} disabled={commandBlocked} onClick={() => { void runAnalysis() }}>{label('status.startAnalysis')}</button>
              ) : null}
            {!stage && busyAgent ? (
              <button type="button" className="ccp-btn" style={{ ...S.secondaryBtn, marginTop: 9, width: '100%', color: token('--dsw-alias-state-error-primary', '#a53a2d'), borderColor: token('--dsw-alias-state-error-primary', '#d9aaa3') }} disabled={commandBlocked} onClick={() => { void cancelAgent() }}>{label('status.stopAgent')}</button>
            ) : null}
            {!preflight && canRetryFinal ? (
                <button type="button" className="ccp-btn" style={{ ...S.btn, marginTop: 9, width: '100%' }} disabled={commandBlocked} onClick={() => { void retryDelivery() }}>{label('status.regenerate')}</button>
              ) : null}
          </div>
        )
      case 'deliverables': {
        if (!session) return null
        const pending = pendingDeliverables
        if (!pending && !finalDeliverables) return null
        const files = <div className="ccp-delivery-files">
          <FileLink href={client.downloadUrl(session.id, pending ? 'draft-reviewed' : 'reviewed', pending?.id)} primary={!pending}>
            {label(pending ? 'draft.contract' : 'output.reviewedDocx')}
          </FileLink>
          {pending || session.outputs.reportDocx ? <FileLink href={client.downloadUrl(session.id, pending ? 'draft-report' : 'report', pending?.id)}>
            {label(pending ? 'draft.report' : 'output.reportDocx')}
          </FileLink> : null}
        </div>
        const actions = <>
          {narrow || sourceView ? <button type="button" className="ccp-btn ccp-tool" style={S.linkBtn} onClick={showCurrentDocument}>{label('output.viewContract')}</button> : null}
          {pending?.status === 'partial' ? <button type="button" className="ccp-btn" style={S.secondaryBtn} disabled={commandBlocked || busyAgent} onClick={() => { void retryDraft() }}>{label('guide.retryDraft')}</button> : null}
          {pending?.status === 'partial' ? <button type="button" className="ccp-btn" style={S.linkBtn} disabled={commandBlocked || busyAgent} onClick={() => { void runAnalysis() }}>{label('guide.reanalyze')}</button> : null}
        </>
        const draftStats = pending?.stats ? <p className="ccp-draft-stats" style={S.muted}>{label('status.stats', pending.stats)}</p> : null
        if (pending?.status === 'ready' && !pending.message) {
          return <section key={`${id}:${pending.id}`} className="ccp-draft-strip" aria-label={label('output.pending')}>
            <div className="ccp-draft-strip-head">
              <span className="ccp-stage-title">{label('output.pending')}</span>
              <span className="ccp-tone" data-tone="warning">{label('decision.awaitingApproval')}</span>
            </div>
            <div className="ccp-draft-files">
              <FileLink href={client.downloadUrl(session.id, 'draft-reviewed', pending.id)}>{label('draft.revisedShort')}</FileLink>
              <FileLink href={client.downloadUrl(session.id, 'draft-report', pending.id)}>{label('draft.reportShort')}</FileLink>
            </div>
            {narrow || sourceView ? <div className="ccp-file-actions"><button type="button" className="ccp-btn ccp-tool" style={S.linkBtn} onClick={showCurrentDocument}>{label('output.viewContract')}</button></div> : null}
          </section>
        }
        const title = label(pending ? 'output.pending' : 'output.deliverables')
        return <section key={id} className="ccp-stage-card" style={S.card} aria-label={title}>
          <div className="ccp-section-head">
            <strong className="ccp-stage-title">{title}</strong>
            {delivered && narrow ? <CaseStatus state="delivered" /> : null}
          </div>
          {pending?.status === 'partial' ? <p role="status" style={S.muted}>{label('draft.partial')}</p> : null}
          {pending?.message ? <p style={S.muted}>{pending.message}</p> : null}
          <div className="ccp-output-actions">
            {draftStats}
            {files}
            <div className="ccp-file-actions">{actions}</div>
          </div>
        </section>
      }
      case 'recheck':
        if (detail?.session.state !== 'delivered') return null
        if (preflight) return <details key={id} className="ccp-disclosure" style={S.card}>
          <summary>{label('recheck.title')}</summary>
          <div style={{ marginTop: 8 }}>{filePicker(label('recheck.newFile'))}</div>
        </details>
        return (
          <div key={id} style={S.card}>
            <div style={{ ...S.muted, marginBottom: 6 }}>{label('recheck.title')}</div>
            <input aria-label={label('recheck.pathAria')} className="ccp-field" style={S.input} placeholder={label('recheck.placeholder')} value={recheckPath} onChange={event => setRecheckPath(event.target.value)} />
            <button type="button" className="ccp-btn" style={{ ...S.btn, marginTop: 6 }} onClick={() => { void submitRecheck() }} disabled={recheckPath.trim() === ''}>{label('recheck.submit')}</button>
          </div>
        )
      case 'intake':
        if (preflight) {
          if (session?.intake && !needsSetup) {
            const intake = session.intake
            const frozen: Partial<Record<SetupField, string>> = {
              ...intake, reviewerAuthor: intake.reviewer.author, reviewerOrganization: intake.reviewer.organization,
              reviewerDepartment: intake.reviewer.department,
            }
            return <details key={id} className="ccp-disclosure" style={S.card}><summary>{label('setup.frozen')}</summary>
              <dl>{[...requiredSetup, ...optionalSetup].map(field => {
                const value = frozen[field]
                if (!value) return null
                return <div key={field} style={{ marginTop: 6 }}><dt style={S.muted}>{label(`setup.${field}`)}</dt>
                  <dd style={{ margin: 0, overflowWrap: 'anywhere' }}>{setupChoices[field]?.includes(value) ? label(choiceLabels[value]) : value}</dd></div>
              })}</dl>
              {session.reviewContext ? <FrozenReviewContext context={session.reviewContext} styles={S} /> : null}
            </details>
          }
          if (!analysisAvailable || !needsSetup) return null
          return <ReviewSetup key={setupKey} fields={setupFields} change={(field, value) => amendSetup(draft => ({ ...draft, fields: { ...draft.fields, [field]: value } }))}
            confirm={() => { void runAnalysis() }} busy={commandBlocked} sourceReady={doc?.variant === 'source'}
            context={reviewContext} contextChange={context => amendSetup(draft => ({ ...draft, context }))} contextValid={contextValid} setContextValid={setContextValid} openKnowledge={openKnowledge} rulesRevision={rulesRevision} client={client}
            summary={narrow ? <div style={{ marginBottom: 12, padding: 8, border: `1px solid ${token('--dsw-alias-border-l2', '#e5e3dd')}`, borderRadius: 6 }}>
              {preflight.partyA || preflight.partyB ? <div style={{ ...S.muted, marginBottom: 4, overflowWrap: 'anywhere' }}>
                {preflight.partyA ? <div>{label('setup.partyA')} · {preflight.partyA}</div> : null}
                {preflight.partyB ? <div>{label('setup.partyB')} · {preflight.partyB}</div> : null}
              </div> : null}
              <details>
                <summary>{label('setup.firstRead')}</summary>
                <p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', maxHeight: '7em', overflowY: 'auto', margin: 0 }}>{preflight.excerpt}</p>
              </details>
            </div> : undefined} />
        }
        if (missing.length === 0) return null
        return (
          <div key={id} style={S.intakeCard}>
            <div style={{ fontSize: 12, fontWeight: 650, marginBottom: 8, color: token('--dsw-alias-label-primary', '#1d1d1b') }}>{label('intake.requiredTitle', { count: missing.length })}</div>
            {missing.map(item => (
              <div key={item.field} style={S.field}>
                <div style={{ ...S.muted, marginBottom: 4 }}>{item.question}</div>
                {item.options !== undefined && item.options.length > 0 ? item.options.map(option => (
                  <label key={option} style={{ ...S.opt, background: answers[item.field] === option ? token('--dsw-alias-interactive-bg-active', '#eef2fb') : 'transparent' }}>
                    <input type="radio" name={item.field} checked={answers[item.field] === option} onChange={() => setAnswers({ ...answers, [item.field]: option })} /> {option}
                  </label>
                )) : <input aria-label={item.question} className="ccp-field" style={S.input} value={answers[item.field] ?? ''} onChange={event => setAnswers({ ...answers, [item.field]: event.target.value })} />}
              </div>
            ))}
            <button type="button" className="ccp-btn" style={{ ...S.btn, width: '100%' }} disabled={commandBlocked || missing.some(item => (answers[item.field] ?? '').trim() === '')} onClick={() => { void runAnalysis() }}>{label('intake.submitAndAnalyze')}</button>
          </div>
        )
      case 'decisions': {
        if (detail?.session.planReview === undefined) return null
        if (detail.session.planReview.status !== 'approved' && (detail.session.state !== 'plan_ready' || (needsDraft && !draftReadable))) return null
        const { session: review } = detail
        const plan = detail.session.planReview
        const locate = (findingId: string, text: string): void => {
          setRestoredReading(undefined)
          setNavigationRequest(undefined)
          setSelectedCommentId(undefined)
          setEngineCommentIntent(false)
          setCommentsOpen(false)
          setFindingLocation({ sessionId: review.id, planHash: plan.sourcePlanHash, generation: planGeneration(plan), findingId, text })
          setLocateSeq(value => value + 1)
          if (defaultVariant !== 'source' && !sourceView) {
            const lastPosition = lastDocumentPosition.current
            const scroller = documentScroll.current
            const top = scroller && scroller.clientHeight > 0 ? scroller.scrollTop
              : lastPosition?.key === currentDocumentKey ? lastPosition.top : 0
            returnDocumentPosition.current = { key: currentDocumentKey, top }
            setSourceInspectionKey(currentDocumentKey)
          }
          setNarrowPane('document')
        }
        const followup = {
          expandedFollowup,
          toggleFollowup: (key: string) => setExpandedFollowup(previous => previous === key ? undefined : key),
          onFollowupReview: (result: FollowupReviewResult) => {
            if (selectedRef.current !== review.id) return
            selectSession(result.sessionId)
            setNarrowPane('operations')
            if (result.retryAvailable) setNotice(contextCopy.followupDispatchRetry)
          },
        }
        if (reviewing) return <ReviewDesk key={planKey} {...indexProps} client={client} detail={detail} styles={S}
          drafts={decisionDrafts} setDrafts={setDecisionDrafts} busy={commandBlocked || busyAgent}
          readingComment={commentSeenSeparately} onReturnToFinding={() => { if (active) pick(active.id) }}
          onApprove={() => { void approveAndDeliver() }} onLocate={locate} {...followup} followups={followupDrafts.current}
          focusId={focusToken} notice={anchorNotice?.key === anchorKey ? anchorNotice.message : undefined}
          toolsOpen={reviewToolsOpen} onToolsOpen={setReviewToolsOpen}
          picker={active || narrow || pageView || !doc ? <div className="ccp-desk-nav"
            data-tools={narrow || pageView || !doc || undefined}>
            {reviewPicker}
            {narrow || pageView || !doc ? reviewToolsButton : null}
          </div> : undefined}
          commentPanel={!commentsInDocument && showingComments ? renderComments() : undefined} selectedCommentId={selectedCommentId}
          commentText={!commentsInDocument && showingComments && commentRelation === 'current' ? selectedComment?.text : undefined}
          reminder={<>{detail.roundSource || priorFinding ? renderSection('guide') : null}{draft?.status === 'partial' || draft?.message ? renderSection('deliverables') : null}</>}
          extra={<>{renderSection('guide')}{renderSection('deliverables')}{renderSection('intake')}{renderSection('history')}</>} />
        const decisions = <DecisionPanel client={client} detail={detail} drafts={decisionDrafts} setDrafts={setDecisionDrafts} onApprove={() => { void approveAndDeliver() }}
            inspectedFindingId={sourceQuote?.findingId} onLocate={locate} {...followup}
            busy={commandBlocked || busyAgent} returnTarget={priorPlanMatches ? priorFinding : undefined} followups={followupDrafts.current} />
        if (!delivered) return <div key={id}>{decisions}</div>
        const clientProfile = review.reviewContext?.client
        const approvedPlanHash = plan.approvedPlanHash
        const reviewRecordOpen = Boolean(priorPlanMatches || (planKey && openReviewRecordKey === planKey))
        return <div key={id}>
          {plan.status === 'approved' && approvedPlanHash && review.preflight && clientProfile && review.reviewContext && isClientPartyRole(review.intake?.partyRole)
            ? <ReviewExperiencePanel key={JSON.stringify([review.id, approvedPlanHash, planGeneration(plan)])}
              client={client} target={{ sessionId: review.id, approvedPlanHash }}
              clientName={clientProfile.name} contractType={review.reviewContext.contractType}
              partyRole={label(choiceLabels[review.intake.partyRole])} busy={commandBlocked || busyAgent} styles={S} /> : null}
          <details className="ccp-disclosure" style={S.card} open={reviewRecordOpen}>
            <summary onClick={event => {
              event.preventDefault()
              if (priorPlanMatches) setReturnTarget(undefined)
              setOpenReviewRecordKey(reviewRecordOpen ? undefined : planKey)
            }}>{label('decision.reviewRecord')}</summary>
            {decisions}
          </details>
        </div>
      }
      case 'guide':
        if (detail === undefined || stage === undefined) return null
        if (delivered && finalDeliverables && !detail.roundSource && !priorFinding) return null
        return <div key={id}>
          {detail.roundSource ? <div style={{ ...S.card, overflowWrap: 'anywhere' }}>
            <strong>{contextCopy.supplementalRound} · {detail.roundSource.findingId}</strong>
            <div style={S.muted}>{detail.roundSource.contractName}</div>
            {detail.roundSource.anchor?.risk ? <div style={S.muted}>{detail.roundSource.anchor.risk}</div> : null}
            <button type="button" style={S.secondaryBtn} onClick={() => {
              const source = detail.roundSource
              if (!source) return
              selectSession(source.sessionId)
              setReturnTarget(source)
              setNarrowPane('operations')
            }}>{contextCopy.returnToPriorReview}</button>
          </div> : null}
          {priorFinding && !priorPlanMatches ? <p role="status" style={S.muted}>{label('output.priorFindingChanged')}</p> : null}
          {!reviewing && (!delivered || !finalDeliverables) ? <NextStepGuide session={detail.session} stage={stage} narrow={narrow} busy={commandBlocked || busyAgent}
            canStop={busyAgent} error={detail.session.automation?.error ?? (stage === 'draft-failed' ? detail.session.draft?.message : undefined)} onStop={() => { void cancelAgent() }}
            onReanalyze={() => { void runAnalysis() }} onRetryDraft={() => { void retryDraft() }} onRetryFinal={() => { void retryDelivery() }}
            onViewDocument={pendingDeliverables || finalDeliverables ? undefined : showCurrentDocument} /> : null}
        </div>
      case 'history':
        if (detail === undefined || detail.session.historyTail.length === 0) return null
        return (
          <details key={id} className="ccp-disclosure" style={S.card}>
            <summary style={{ ...S.muted, marginBottom: 7 }}>{label('history.recentTitle')}</summary>
            {[...detail.session.historyTail].reverse().map((entry, index) => (
              <div key={`${entry.at}-${String(index)}`} style={{ display: 'grid', gridTemplateColumns: '8px 1fr', columnGap: 7, marginBottom: 7 }}>
                <span aria-hidden="true" style={historyDotStyle(index === 0)} />
                <div style={{ fontSize: 12 }}>
                  <div>{entry.tool === 'contract_copilot_followup_review' ? contextCopy.followupReviewHistory
                    : TOOL_KEYS[entry.tool] !== undefined ? label(TOOL_KEYS[entry.tool]) : entry.tool}</div>
                  <div style={S.muted}>{label(STATE_KEYS[entry.from])} → {label(STATE_KEYS[entry.to])} · {new Date(entry.at).toLocaleString()}</div>
                </div>
              </div>
            ))}
          </details>
        )
    }
  }

  return (
    <div style={isPage ? { height: '100%', minHeight: 0, display: 'flex', flexDirection: 'column' } : S.overlay} onClick={isPage ? undefined : onClose} onKeyDown={onOverlayKeyDown}>
      <style>{insDelCss + workbenchVisualCss}</style>
      <div
        ref={panelRef}
        className="ccp-workbench"
        role={isPage ? 'region' : 'dialog'}
        aria-modal={isPage ? undefined : true}
        aria-label={label('workbench.dialogAria')}
        tabIndex={-1}
        style={isPage ? { ...S.panel, width: '100%', height: '100%', minHeight: 0, minWidth: 0, border: 0, borderRadius: 0, boxShadow: 'none' } : S.panel}
        data-review-layout={layout} data-reviewing={reviewing && !recordsOnly && !knowledgeOpen}
        onClick={event => event.stopPropagation()}
      >
        <div className="ccp-head" style={isPage ? { ...S.head, paddingInlineStart: 'max(18px, var(--dsh-frame-leading-clearance, 0px))' } : S.head}>
          <div className="ccp-heading">
            <div className="ccp-identity"><span className="ccp-title" style={S.title} title={knowledgeOpen || recordsOnly ? undefined : activeTitle}>
              {knowledgeOpen ? contextCopy.knowledge : recordsOnly ? label('list.active') : activeTitle ?? label('workbench.railLabel')}
            </span>
            {reviewing && !recordsOnly && !knowledgeOpen && <div className="ccp-meta">{[
              session?.reviewContext?.client?.name || session?.intake?.clientName,
              session?.intake?.partyRole, pendingLabel, displayedPlan ? label('desk.round') + ' ' + Math.max(1, planGeneration(displayedPlan)) : '',
            ].filter(Boolean).join('　·　')}</div>}</div>
            {!reviewing && !knowledgeOpen && !recordsOnly && activeState ? <span className="ccp-head-state"><CaseStatus state={activeState} /></span> : null}
          </div>
          <div className="ccp-head-actions">
            {reviewing && !recordsOnly && !knowledgeOpen && <div className="ccp-count" role="status" title={changed ? label('decision.unsavedHint') : undefined}>
              <span>{label('decision.progress', { decided, total: queue.length })}{changed ? ' · ' + label('decision.unsaved') : ''}</span>
              <div className="ccp-review-meter"><span data-ccp-review-progress={decided} style={{width: (queue.length ? decided / queue.length * 100 : 100) + '%'}} /></div>
            </div>}
            {!knowledgeOpen && selected !== undefined ? <button ref={recordsButton} type="button" className="ccp-btn ccp-tool"
              aria-expanded={showRecords} aria-controls="ccp-records" style={S.linkBtn}
              onClick={() => setRecordsOpen(open => !open)}>
              {label(recordsOnly ? 'list.backToContract' : recordsDocked ? 'list.hideRecords' : narrow ? 'list.recordsShort' : 'list.active')}
            </button> : null}
            <button ref={knowledgeButton} type="button" className="ccp-btn ccp-tool" style={S.linkBtn} onClick={knowledgeOpen ? closeKnowledge : openKnowledge}>
              {knowledgeOpen ? contextCopy.backToReview : narrow ? label('knowledge.recordsShort') : contextCopy.knowledge}
            </button>
            <button aria-label={label('workbench.closeAria')} type="button" className="ccp-icon-button" style={S.close} onClick={onClose}>✕</button>
          </div>
        </div>
        {knowledgeOpen ? <div ref={knowledgeContainer} className="ccp-knowledge-body" tabIndex={-1} style={{ ...S.narrowPanel, outline: 'none' }}><ReviewRuleLibrary client={client} styles={S} /></div> : null}
        <div style={knowledgeOpen ? { display: 'none' } : S.paneColumn}>
        {loadError !== undefined ? <div role="alert" style={S.errorStrip}>{loadError}</div> : null}
        {detailError !== undefined ? <div role="alert" style={S.errorStrip}>{detailError}</div> : null}
        {loadError === undefined && (offline || hostChangePending || liveUpdatesLost)
          ? <div role="status" style={S.offlineStrip}>{label(offline ? 'offline.banner' : hostChangePending ? 'offline.hostChangePending' : 'offline.liveUpdatesPaused')}</div>
          : null}
        {narrow && !recordsOnly ? <div className="ccp-nav-strip" style={S.tabList}>
          {reviewing ? <span className="ccp-narrow-progress" role="status">{label('decision.progress', { decided, total: queue.length })}{changed ? ' · ' + label('decision.unsaved') : ''}</span> : <span />}
          <div className="ccp-segments"
          data-side={narrowPane === 'document' ? 'first' : 'second'} role="tablist" aria-label={label('pane.group')}
          onKeyDown={event => {
            if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
            event.preventDefault()
            const next = adjacentPaneId(narrowPane, event.key === 'ArrowLeft' ? -1 : 1)
            setNarrowPane(next)
            event.currentTarget.querySelector<HTMLElement>(`#ccp-tab-${next}`)?.focus()
          }}>
          {NARROW_TABS.map(tab => <button key={tab.id} type="button" role="tab" className="ccp-segment"
            id={`ccp-tab-${tab.id}`} aria-selected={narrowPane === tab.id}
            aria-controls={`ccp-panel-${tab.id}`} tabIndex={narrowPane === tab.id ? 0 : -1}
            onClick={() => setNarrowPane(tab.id)}>
            {tab.id === 'document' ? label('pane.document') : operationsLabel}
          </button>)}
        </div></div> : null}
        <div className="ccp-workbench-body" style={narrow ? S.bodyNarrow : S.body}>
          <div id="ccp-records" aria-label={label('list.active')} role="region" hidden={!showRecords}
            style={{ ...S.list, flex: recordsDocked ? `0 0 ${recordWidth}px` : 1 }}>{showRecords ? renderSection('tasks') : null}</div>
          {recordsDocked ? <Splitter width={recordWidth} onChange={setRecordWidth} min={180} max={300} initial={230} label={label('pane.resizeRecords')} /> : null}
          {reviewing && !recordsOnly && <ReviewIndex {...indexProps} />}
          <div ref={documentPanel} data-review-document="" id="ccp-panel-document" tabIndex={-1}
            role={narrow ? 'tabpanel' : 'region'} aria-labelledby={narrow && !recordsOnly ? 'ccp-tab-document' : undefined}
            aria-label={narrow ? undefined : label('pane.document')}
            style={showDocument ? S.doc : { display: 'none' }}>
            {renderSection('document')}
          </div>
          <div id="ccp-panel-operations" role={narrow ? 'tabpanel' : 'region'} data-review-operations=""
            aria-labelledby={narrow && !recordsOnly ? 'ccp-tab-operations' : undefined} aria-label={narrow ? undefined : operationsLabel}
            style={showOperations ? { ...S.paneColumn, ...(narrow ? {} : S.side), flex: narrow ? 1 : reviewing ? '0 0 clamp(320px, 34%, 370px)' : '0 0 clamp(268px, 28%, 320px)' } : { display: 'none' }}>
            <div style={S.paneColumn}>
              {reviewing ? renderSection('decisions') : <div key={selected} style={S.narrowPanel}>
                {!commentsInDocument && showingComments ? renderComments() : null}
                {(delivered ? DELIVERY_SECTIONS : OPERATIONS_SECTIONS).map(sectionId => renderSection(sectionId))}
              </div>}
            </div>
          </div>
        </div>
        {notice !== undefined ? <div className="ccp-notice" role="status" style={S.noticeStrip}>{notice}</div> : null}
        </div>
      </div>
    </div>
  )
}

/** Time of day for today's records; month, day and time for older ones. */
function recordTime(iso: string): string {
  const date = new Date(iso)
  const now = new Date()
  const time = date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
  if (date.toDateString() === now.toDateString()) return time
  const day = date.toLocaleDateString([], date.getFullYear() === now.getFullYear()
    ? { month: 'numeric', day: 'numeric' } : { year: 'numeric', month: 'numeric', day: 'numeric' })
  return `${day} ${time}`
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
