import type { ReviewRule } from './review-context-types.ts'
import type { FindingDisposition } from './session-types.ts'

/** Minimal, version-checked source for a confirmed knowledge entry. */
export type ReviewRuleDecision = {
  readonly contractName: string
  readonly findingId: string
  readonly clause?: string
  readonly risk?: string
  readonly disposition: Exclude<FindingDisposition, 'omit'>
  readonly decidedAt: string
}

export type ReviewExperienceCandidate = {
  readonly id: string
  readonly findingId: string
  readonly title: string
  readonly preferred: string
  readonly decisionNote: string
  readonly rationale?: string
  readonly status: 'pending' | 'saved' | 'case-only' | 'dismissed'
  readonly savedRule?: Pick<ReviewRule, 'id' | 'revision' | 'title' | 'active'>
  /** Whether the reviewer must compare this candidate with the shared rule set. */
  readonly matches?: boolean
}

export type ReviewExperienceResult = {
  readonly candidates: readonly ReviewExperienceCandidate[]
  readonly skipped?: readonly SkippedExperienceEntry[]
  /** Unique rule versions needed to compare all candidates in this response. */
  readonly rules?: readonly Pick<ReviewRule, 'id' | 'revision' | 'title' | 'preferred' | 'fallback' | 'escalation'>[]
}

export type ReviewExperienceSkipCode =
  | 'case-fact'
  | 'temporary-concession'
  | 'pending-verification'
  | 'vague'
  | 'non-substantive'
  | 'case-only'

export type SkippedExperienceEntry = {
  readonly findingId: string
  readonly title: string
  readonly note: string
  readonly reason: ReviewExperienceSkipCode
  readonly explanation: string
}


export type ReviewExperienceDecision = {
  readonly sessionId: string
  readonly approvedPlanHash: string
  readonly candidateId: string
} & (
  | { readonly action: 'save'; readonly title: string; readonly preferred: string
      readonly reviewedMatches?: readonly { readonly id: string; readonly revision: number }[]
      readonly fallback: string; readonly escalation: string; readonly confirmed: true }
  | { readonly action: 'case-only' | 'dismiss' }
)
