/** Browser/Host protocol for the authenticated Contract Copilot workbench. */

import type {
  ApplyOutputs,
  AutomationState,
  ContractSession,
  DecisionOption,
  FindingDisposition,
  FindingFollowup,
  ReviewRoundSource,
  HistoryEntry,
  PlanReview,
  ReviewDraft,
  ReviewPreflight,
  SessionState,
} from './session-types.ts'
import type { FindingEvidence, ReviewClient, ReviewClientInput, ReviewContextInput, ReviewContextSnapshot, ReviewRule, SaveReviewedRuleInput, SaveReviewRuleInput } from './review-context-types.ts'
import type { ReviewExperienceDecision, ReviewExperienceResult, ReviewRuleDecision } from './review-experience-types.ts'

/** Connection's authenticated shared channel, with plugin-owned exact endpoints. */
export const WORKBENCH_RPC_CHANNEL = '/api'
export const WORKBENCH_RPC_PREFIX = 'contract-copilot.'
export const WORKBENCH_RPC_ENDPOINTS = [
  'state', 'detail', 'document', 'answers', 'approve', 'run-analysis',
  'run-delivery', 'cancel', 'start', 'recheck', 'remove', 'restore', 'render-draft',
  'review-rules', 'save-review-rule', 'review-clients', 'create-review-client', 'save-reviewed-rule',
  'save-finding-followup', 'start-followup-review',
  'review-experience', 'decide-review-experience', 'review-rule-source',
] as const

/** Authenticated exact Fetch route for SessionStore change events. */
export const WORKBENCH_EVENTS_PATH = '/api/contract-copilot.events'

/** Authenticated exact Fetch route for source and delivery DOCX files. */
export const WORKBENCH_DOWNLOAD_PATH = '/api/contract-copilot.download'
export const WORKBENCH_PAGES_PATH = '/api/contract-copilot.pages'
export const WORKBENCH_IMPORT_PATH = '/api/contract-copilot.import-docx'
export const WORKBENCH_CONTEXT_IMAGE_PATH = '/api/contract-copilot.read-context-image'

/** Same-origin static prefix for the lazily loaded Word engine and its assets. */
export const WORKBENCH_ENGINE_PATH = '/api/contract-copilot.engine/'
export const MAX_CONTRACT_BYTES = 8 * 1024 * 1024

/** JSON operations exposed to the browser workbench. */
export type WorkbenchRpcEndpoint = (typeof WORKBENCH_RPC_ENDPOINTS)[number]

/** Session row rendered in the workbench queue. */
export interface SessionBrief {
  readonly id: string
  readonly contractName: string
  readonly state: SessionState
  readonly updatedAt: string
  readonly reviewStage?: GuideStage
  readonly automationStatus?: AutomationState['status']
  readonly supplementalReview?: true
  readonly clientName?: string
  readonly partyRole?: string
}

/** Authenticated state response. */
export interface WorkbenchState {
  readonly sessions: SessionBrief[]
  readonly deletedSessions?: SessionBrief[]
  /** Complete tombstone identities; display rows may be capped. */
  readonly deletedSessionIds?: string[]
  /** Monotonic within one Host lifetime; prevents late list reads from undoing removal. */
  readonly revision?: number
  readonly hostId?: string
}

/** Session fields the workbench may display. */
export interface SessionView {
  readonly id: string
  readonly contractName: string
  readonly contractPath: string
  readonly state: SessionState
  readonly intake?: ContractSession['intake']
  readonly intakeMissing?: DecisionOption[]
  readonly planReview?: PlanReview
  readonly preflight?: ReviewPreflight
  readonly reviewContext?: ReviewContextSnapshot
  readonly draft?: Omit<ReviewDraft, 'reviewedDocx' | 'reportDocx' | 'hashes'>
  readonly automation?: AutomationState
  readonly outputs: ApplyOutputs
  readonly updatedAt: string
  readonly historyTail: HistoryEntry[]
}

/** Where a workbench-first review stands and what the lawyer should do next. */
export type GuideStage =
  | 'setup'
  | 'analysis-ready'
  | 'analyzing'
  | 'drafting'
  | 'review'
  | 'analysis-failed'
  | 'draft-failed'
  | 'delivery-ready'
  | 'delivering'
  | 'delivery-failed'
  | 'delivered'

/** Return the current guide stage; legacy records keep their original sections. */
export function guideStage(session: Pick<SessionView, 'state' | 'automation' | 'draft' | 'preflight' | 'planReview'>): GuideStage | undefined {
  if (!session.preflight) return undefined
  const status = session.automation?.status
  const approved = session.planReview?.status === 'approved'
  const draft = session.draft?.sourcePlanHash === session.planReview?.sourcePlanHash
    ? session.draft?.status
    : undefined
  if (status === 'running-analysis') return 'analyzing'
  switch (session.state) {
    case 'created': return 'setup'
    case 'intake_done': return status === 'failed' ? 'analysis-failed' : 'analysis-ready'
    case 'plan_ready':
      if (approved) return status === 'running-delivery' ? 'delivering' : status === 'failed' ? 'delivery-failed' : 'delivery-ready'
      if (draft === 'rendering') return 'drafting'
      if (draft === 'ready' || draft === 'partial') return 'review'
      return 'draft-failed'
    case 'applying':
    case 'applied':
      return 'delivering'
    case 'partial':
    case 'rejected':
    case 'failed': return 'analysis-failed'
    case 'delivered': return 'delivered'
  }
}

/** Session details and review findings. */
export interface SessionDetail {
  readonly session: SessionView
  readonly findings: Array<Record<string, unknown>>
  readonly findingEvidence?: Readonly<Record<string, FindingEvidence>>
  readonly suggestedQuestions?: Readonly<Record<string, string>>
  readonly findingFollowups?: readonly (FindingFollowup & { readonly roundId?: string })[]
  readonly roundSource?: ReviewRoundSource
}

/**
 * Deterministic reason why a comment's body range could not be wrapped in an
 * exact marker. Enumerated so clients can branch without parsing prose.
 */
export type CommentAnchorFallbackReason =
  /** No range markers at all (point comment with only a reference mark). */
  | 'range-missing'
  /** commentRangeStart without a matching commentRangeEnd. */
  | 'range-unclosed'
  /** Start and end exist but never pair inside one renderable paragraph. */
  | 'range-crosses-paragraph'
  /** Range markers live inside w:ins/w:del blocks the simple renderer cannot mark. */
  | 'range-in-tracked-change'
  /** Comment body exists in comments.xml but is never referenced in document.xml. */
  | 'orphan-comment'

/**
 * Resolved body location for one Word comment. `exact` guarantees the simple
 * HTML contains a `data-cc-anchor` range marker for `anchorId`; `fallback`
 * carries an explainable reason and, when a reference bubble exists, its
 * rendered paragraph index.
 */
export type CommentAnchor =
  | {
      readonly status: 'exact'
      readonly paragraphIndex: number
      /** Decoded plain text covered by the comment range (for text matching). */
      readonly quote: string
    }
  | {
      readonly status: 'fallback'
      readonly reason: CommentAnchorFallbackReason
      readonly paragraphIndex?: number
    }

/** One Word comment extracted from the DOCX package. */
export interface DocComment {
  /** OOXML w:id. Present in the source file but not stable across re-saves. */
  readonly id: string
  readonly author: string
  readonly date?: string
  readonly text: string
  /**
   * Stable content-derived anchor id (format `ccm-<hex>[ suffixed '-N' for
   * identical duplicates]) shared by this entry and its body markers.
   */
  readonly anchorId: string
  readonly anchor: CommentAnchor
}

/** Host-rendered document fallback plus delivery paths. */
export interface DocumentView {
  readonly label: string
  readonly html: string
  readonly comments: DocComment[]
  readonly reviewedDocx?: string
  readonly reportDocx?: string
  readonly variant?: 'source' | 'draft' | 'reviewed'
  readonly draftId?: string
  readonly documentSha256?: string
}

/** Result of starting a review from the workbench. */
export interface StartReviewResult {
  readonly sessionId: string
  readonly contractName: string
  readonly missing: DecisionOption[]
  readonly nextStep: string
}

/** Result of pointing a delivered review at a new draft. */
export interface RecheckResult {
  readonly ok: true
  readonly hint: string
}

/** Browser input for one lawyer finding decision. */
export interface FindingDecisionRequest {
  readonly findingId: string
  readonly disposition: FindingDisposition
  readonly severity?: string
  readonly note?: string
}

/** Result of projecting an approved plan to disk. */
export interface ApprovePlanResult {
  readonly ok: true
  readonly approvedPlanHash: string
  readonly approvedFindings: number
  readonly omittedFindings: number
}

/** Accepted dedicated-Agent command. Completion arrives through session events. */
export interface AgentDispatchResult {
  readonly accepted: true
  readonly dshSessionId: string
  readonly phase: 'analysis' | 'delivery'
}

/** Endpoint payload and result pairs used by both Host and Client adapters. */
export interface FollowupTarget {
  readonly sessionId: string
  readonly findingId: string
  readonly sourcePlanHash: string
  readonly generation: number
  readonly expectedRevision: number
}

export interface SaveFindingFollowupRequest extends FollowupTarget {
  readonly question: string
  readonly answer?: { readonly source: string; readonly text: string; readonly confirmed: true }
}

export interface FollowupReviewResult {
  readonly sessionId: string
  readonly started: boolean
  readonly retryAvailable?: true
}

export interface WorkbenchRpcMap {
  readonly 'review-rule-source': { readonly input: Pick<ReviewRule, 'id' | 'revision'>; readonly output: ReviewRuleDecision }
  readonly 'review-experience': { readonly input: { readonly sessionId: string; readonly approvedPlanHash: string }; readonly output: ReviewExperienceResult }
  readonly 'decide-review-experience': { readonly input: ReviewExperienceDecision; readonly output: ReviewExperienceResult }
  readonly 'save-finding-followup': { readonly input: SaveFindingFollowupRequest; readonly output: FindingFollowup }
  readonly 'start-followup-review': { readonly input: FollowupTarget; readonly output: FollowupReviewResult }
  readonly 'review-clients': { readonly input: Record<string, never>; readonly output: readonly ReviewClient[] }
  readonly 'create-review-client': { readonly input: ReviewClientInput; readonly output: ReviewClient }
  readonly 'save-reviewed-rule': { readonly input: SaveReviewedRuleInput; readonly output: ReviewRule }
  readonly 'review-rules': { readonly input: Record<string, never>; readonly output: readonly ReviewRule[] }
  readonly 'save-review-rule': { readonly input: SaveReviewRuleInput; readonly output: ReviewRule }
  readonly remove: {
    readonly input: { readonly sessionId: string; readonly expectedUpdatedAt: string }
    readonly output: WorkbenchState
  }
  readonly restore: {
    readonly input: { readonly sessionId: string }
    readonly output: WorkbenchState
  }
  readonly state: { readonly input: Record<string, never>; readonly output: WorkbenchState }
  readonly detail: { readonly input: { readonly sessionId: string }; readonly output: SessionDetail }
  readonly document: { readonly input: { readonly sessionId: string; readonly source?: boolean }; readonly output: DocumentView }
  readonly answers: {
    readonly input: { readonly sessionId: string; readonly fields: Record<string, string> }
    readonly output: { readonly ok: true }
  }
  readonly approve: {
    readonly input: {
      readonly sessionId: string
      readonly sourcePlanHash: string
      readonly draftId?: string
      readonly decisions: FindingDecisionRequest[]
    }
    readonly output: ApprovePlanResult
  }
  readonly 'run-analysis': {
    readonly input: {
      readonly sessionId: string
      readonly setup?: {
        readonly expectedUpdatedAt: string
        readonly sourceHash: string
        readonly fields: Record<string, string>
        readonly context?: ReviewContextInput
      }
    }
    readonly output: AgentDispatchResult
  }
  readonly 'render-draft': {
    readonly input: { readonly sessionId: string; readonly sourcePlanHash: string }
    readonly output: { readonly accepted: true }
  }
  readonly 'run-delivery': {
    readonly input: { readonly sessionId: string }
    readonly output: AgentDispatchResult
  }
  readonly cancel: {
    readonly input: { readonly sessionId: string }
    readonly output: { readonly accepted: true }
  }
  readonly start: { readonly input: { readonly contractPath: string }; readonly output: StartReviewResult }
  readonly recheck: {
    readonly input: { readonly sessionId: string; readonly newContractPath: string }
    readonly output: RecheckResult
  }
}
