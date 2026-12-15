/** Values shared by the workbench form and the Host's review-input validation. */
export const CONTRACT_TYPES = [
  'sale', 'lease', 'service', 'ip', 'guarantee', 'lending-gift', 'internet',
  'marriage-family', 'employment', 'real-estate', 'construction', 'corporate-investment', 'other',
] as const
export type ContractType = (typeof CONTRACT_TYPES)[number]
export const CONTRACT_TYPE_NAMES = {
  sale: '买卖合同',
  lease: '租赁合同',
  service: '服务类合同',
  ip: '知识产权类合同',
  guarantee: '担保类合同',
  'lending-gift': '借贷与赠与合同',
  internet: '互联网协议',
  'marriage-family': '婚姻家事类合同',
  employment: '劳动用工类合同',
  'real-estate': '房地产类合同',
  construction: '建设工程类合同',
  'corporate-investment': '公司投资类合同',
  other: '其他／待细分',
} satisfies Record<ContractType, string>

export const MATERIAL_KINDS = ['chat', 'email', 'approval', 'business', 'other'] as const
export type MaterialKind = (typeof MATERIAL_KINDS)[number]
export const MATERIAL_STATUSES = ['confirmed', 'our-request', 'their-proposal', 'unverified'] as const
export type MaterialStatus = (typeof MATERIAL_STATUSES)[number]
export const MATERIAL_INPUTS = ['paste', 'text-file', 'screenshot'] as const
export type MaterialInput = (typeof MATERIAL_INPUTS)[number]

export const MAX_REVIEW_MATERIALS = 8
export const MAX_FOLLOWUP_MATERIALS = 4
export const MAX_QUESTION_CHARS = 500
export const MAX_ANSWER_CHARS = 2500
export const MAX_MATERIAL_CHARS = 4_000
export const MAX_CONTEXT_CHARS = 12_000
export const MAX_CONTEXT_IMAGE_BYTES = 5 * 1024 * 1024
export const MAX_REVIEW_RULE_SELECTIONS = 8
export const MAX_SCOPE_NAME_CHARS = 200

export type ReviewMaterialInput = {
  readonly kind: MaterialKind
  readonly status: MaterialStatus
  readonly origin: MaterialInput
  readonly source: string
  readonly text: string
  readonly transcriptionChecked?: boolean
}

export const CLIENT_PARTY_ROLES = ['甲方', '乙方'] as const
export type ClientPartyRole = (typeof CLIENT_PARTY_ROLES)[number]
export function isClientPartyRole(value: unknown): value is ClientPartyRole {
  return value === '甲方' || value === '乙方'
}

export type ReviewClient = {
  readonly id: string
  readonly name: string
  readonly background: string
}
export type ReviewClientInput = Omit<ReviewClient, 'id'>
export type ReviewClientBinding = { readonly clientId: string; readonly partyRole: ClientPartyRole }
export type ReviewDecisionSource = {
  readonly sessionId: string
  readonly findingId: string
  readonly approvedPlanHash: string
  readonly decisionAt: string
  readonly confirmedAt: string
  readonly reviewer: string
  readonly generation?: number
  readonly contractName?: string
  readonly findingTitle?: string
}

export type ReviewRuleScope = 'client' | 'industry'
export type ReviewRuleInput = {
  readonly scope: ReviewRuleScope
  readonly scopeName: string
  readonly contractType: ContractType
  readonly title: string
  readonly preferred: string
  readonly fallback: string
  readonly escalation: string
  readonly source: string
  readonly active: boolean
}

export type ReviewRuleSelection = { readonly id: string; readonly revision: number }
export type ReviewRule = ReviewRuleInput & ReviewRuleSelection & {
  readonly binding?: ReviewClientBinding
  readonly decisionSource?: ReviewDecisionSource
}
export type SaveReviewedRuleInput = {
  readonly sessionId: string
  readonly approvedPlanHash: string
  readonly decidedAt: string
  readonly findingId: string
  readonly title: string
  readonly preferred: string
  readonly fallback: string
  readonly escalation: string
  readonly confirmed: true
}
export type SaveReviewRuleInput = {
  readonly rule: ReviewRuleInput
  readonly previous?: ReviewRuleSelection
  readonly bindClient?: ReviewClientBinding
}

export type ReviewContextInput = {
  readonly contractType: ContractType
  readonly industry: string
  readonly clientId?: string
  readonly materials: readonly ReviewMaterialInput[]
  readonly rules: readonly ReviewRuleSelection[]
}

export type ReviewMaterial = ReviewMaterialInput & { readonly id: string }
export type ReviewContextSnapshot = Omit<ReviewContextInput, 'materials' | 'rules' | 'clientId'> & {
  readonly materials: readonly ReviewMaterial[]
  readonly followupMaterials?: readonly ReviewMaterial[]
  readonly rules: readonly ReviewRule[]
  readonly client?: ReviewClient
}

export function reviewMaterials(context: ReviewContextSnapshot): readonly ReviewMaterial[] {
  return context.followupMaterials ? [...context.materials, ...context.followupMaterials] : context.materials
}

/** Model references point only to inputs frozen for this round. */
export type FindingEvidence = {
  readonly materialIds: readonly string[]
  readonly rules: readonly ReviewRuleSelection[]
  readonly documentLevel?: true
}

export function reviewRuleMatches(rule: ReviewRule, scope: {
  contractType: ContractType | ''
  clientName: string
  industry: string
  clientId?: string
  partyRole?: string
}): boolean {
  if (!rule.active || rule.contractType !== scope.contractType) return false
  if (rule.scope === 'industry') return sameReviewScope(rule.scopeName, scope.industry)
  if (rule.binding) return rule.binding.clientId === scope.clientId && rule.binding.partyRole === scope.partyRole
  return scope.clientId === undefined && sameReviewScope(rule.scopeName, scope.clientName)
}

export function sameReviewScope(left: string, right: string): boolean {
  const normalize = (value: string) => value.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase()
  const name = normalize(left)
  return name !== '' && name === normalize(right)
}

/**
 * One counting rule for the browser preview and the Host check: raw code-unit
 * length, with no trimming, so whitespace-heavy material cannot pass the form
 * and then be refused on submit.
 */
export function reviewContextChars(value: {
  readonly industry: string
  readonly client?: Pick<ReviewClient, 'name' | 'background'>
  readonly materials: readonly ReviewMaterialInput[]
  readonly followupMaterials?: readonly ReviewMaterialInput[]
  readonly rules: readonly { readonly scopeName: string; readonly title: string; readonly preferred: string; readonly fallback: string; readonly escalation: string; readonly source: string }[]
}): number {
  return value.industry.length + (value.client ? value.client.name.length + value.client.background.length : 0)
    + [...value.materials, ...(value.followupMaterials ?? [])].reduce((sum, item) => sum + item.source.length + item.text.length, 0)
    + value.rules.reduce((sum, rule) => sum + rule.scopeName.length + rule.title.length + rule.preferred.length
      + rule.fallback.length + rule.escalation.length + rule.source.length, 0)
}
