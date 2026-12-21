/** Authenticated browser adapter for the Contract Copilot Host data plane. */

import type { ConnectionRpcResult } from '@deepseek-ai/dsh-client-connection/client'
import { MAX_CONTEXT_IMAGE_BYTES, type ReviewClient, type ReviewClientInput, type ReviewRule, type SaveReviewRuleInput, type SaveReviewedRuleInput } from '../review-context-types.ts'
import {
  WORKBENCH_CONTEXT_IMAGE_PATH,
  WORKBENCH_DOWNLOAD_PATH,
  WORKBENCH_IMPORT_PATH,
  MAX_CONTRACT_BYTES,
  WORKBENCH_EVENTS_PATH,
  WORKBENCH_RPC_CHANNEL,
  WORKBENCH_RPC_PREFIX,
  type DocumentView,
  type ApprovePlanResult,
  type FindingDecisionRequest,
  type FollowupTarget,
  type SaveFindingFollowupRequest,
  type RecheckResult,
  type SessionDetail,
  type StartReviewResult,
  type WorkbenchRpcEndpoint,
  type WorkbenchRpcMap,
  type WorkbenchState,
} from '../workbench-protocol.ts'

interface WorkbenchRpc {
  call(
    channel: string,
    endpoint: string,
    payload: unknown,
    signal?: AbortSignal,
  ): Promise<ConnectionRpcResult<unknown>>
}

/** Client Connection subset used by the workbench. */
export interface WorkbenchConnection {
  readonly rpc: WorkbenchRpc
}

/** Convert a Host RPC failure into one stable browser error. */
export class WorkbenchRpcError extends Error {
  constructor(readonly code: string, readonly description: string, readonly endpoint: string) { super(`${code}: ${description}`) }
}

function rpcError(endpoint: string, result: Extract<ConnectionRpcResult<unknown>, { readonly ok: false }>): Error {
  return new WorkbenchRpcError(result.error.code, result.error.message, endpoint)
}

/** Typed client over the Connection-owned authenticated transport. */
export class ContractCopilotClient {
  private writeGuard?: () => boolean
  private expectedHostId?: string

  constructor(private readonly connection: WorkbenchConnection) {}

  /** Hold all writes while a new Host is unconfirmed. */
  setWriteGuard(guard: (() => boolean) | undefined): void {
    this.writeGuard = guard
  }

  setExpectedHostId(hostId: string | undefined): void {
    this.expectedHostId = hostId
  }

  state(signal?: AbortSignal): Promise<WorkbenchState> {
    return this.call('state', {}, signal)
  }

  detail(sessionId: string, signal?: AbortSignal): Promise<SessionDetail> {
    return this.call('detail', { sessionId }, signal)
  }

  document(sessionId: string, signal?: AbortSignal, source = false): Promise<DocumentView> {
    return this.call('document', source ? { sessionId, source } : { sessionId }, signal)
  }

  remove(sessionId: string, expectedUpdatedAt: string, signal?: AbortSignal): Promise<WorkbenchState> {
    return this.call('remove', { sessionId, expectedUpdatedAt }, signal)
  }

  restore(sessionId: string, signal?: AbortSignal): Promise<WorkbenchState> {
    return this.call('restore', { sessionId }, signal)
  }

  submitAnswers(sessionId: string, fields: Record<string, string>, signal?: AbortSignal): Promise<{ readonly ok: true }> {
    return this.call('answers', { sessionId, fields }, signal)
  }

  listReviewClients(signal?: AbortSignal): Promise<readonly ReviewClient[]> {
    return this.call('review-clients', {}, signal)
  }

  createReviewClient(input: ReviewClientInput, signal?: AbortSignal): Promise<ReviewClient> {
    return this.call('create-review-client', input, signal)
  }

  saveReviewedRule(input: SaveReviewedRuleInput, signal?: AbortSignal): Promise<ReviewRule> {
    return this.call('save-reviewed-rule', input, signal)
  }

  reviewExperience(input: WorkbenchRpcMap['review-experience']['input'], signal?: AbortSignal): Promise<WorkbenchRpcMap['review-experience']['output']> {
    return this.call('review-experience', input, signal)
  }

  decideReviewExperience(input: WorkbenchRpcMap['decide-review-experience']['input'], signal?: AbortSignal): Promise<WorkbenchRpcMap['decide-review-experience']['output']> {
    return this.call('decide-review-experience', input, signal)
  }

  saveFindingFollowup(input: SaveFindingFollowupRequest, signal?: AbortSignal): Promise<WorkbenchRpcMap['save-finding-followup']['output']> {
    return this.call('save-finding-followup', input, signal)
  }

  startFollowupReview(input: FollowupTarget, signal?: AbortSignal): Promise<WorkbenchRpcMap['start-followup-review']['output']> {
    return this.call('start-followup-review', input, signal)
  }

  listReviewRules(signal?: AbortSignal): Promise<readonly ReviewRule[]> {
    return this.call('review-rules', {}, signal)
  }

  reviewRuleSource(rule: WorkbenchRpcMap['review-rule-source']['input'], signal?: AbortSignal): Promise<WorkbenchRpcMap['review-rule-source']['output']> {
    return this.call('review-rule-source', { id: rule.id, revision: rule.revision }, signal)
  }

  saveReviewRule(input: SaveReviewRuleInput, signal?: AbortSignal): Promise<ReviewRule> {
    return this.call('save-review-rule', input, signal)
  }

  async readContextImage(file: File, signal?: AbortSignal): Promise<string> {
    const endpoint = 'read-context-image'
    const mime = file.type || (/\.png$/i.test(file.name) ? 'image/png'
      : /\.jpe?g$/i.test(file.name) ? 'image/jpeg' : '')
    if (file.size === 0 || file.size > MAX_CONTEXT_IMAGE_BYTES || !['image/png', 'image/jpeg'].includes(mime)) {
      throw new WorkbenchRpcError('invalid-context-image', 'Choose a PNG or JPEG of up to 5 MiB.', endpoint)
    }
    const response = await fetch(WORKBENCH_CONTEXT_IMAGE_PATH, {
      method: 'POST', credentials: 'same-origin', signal, body: file, headers: { 'Content-Type': mime },
    })
    const result = await response.json().catch(() => undefined) as ConnectionRpcResult<{ readonly text: string }> | undefined
    if (result?.ok === false) throw rpcError(endpoint, result)
    if (!response.ok || result?.ok !== true || typeof result.value?.text !== 'string' || !result.value.text.trim()) {
      throw new WorkbenchRpcError('context-image-unavailable', 'Local text recognition did not return a result.', endpoint)
    }
    return result.value.text
  }

  approvePlan(
    sessionId: string,
    sourcePlanHash: string,
    decisions: FindingDecisionRequest[],
    signal?: AbortSignal,
    draftId?: string,
  ): Promise<ApprovePlanResult> {
    return this.call('approve', { sessionId, sourcePlanHash, decisions, ...(draftId && { draftId }) }, signal)
  }

  startReview(contractPath: string, signal?: AbortSignal): Promise<StartReviewResult> {
    return this.call('start', { contractPath }, signal)
  }

  async startFile(file: File, signal?: AbortSignal): Promise<StartReviewResult> {
    this.assertWriteAllowed('import-docx')
    if (!/\.docx$/i.test(file.name) || file.size === 0 || file.size > MAX_CONTRACT_BYTES) {
      throw new WorkbenchRpcError('invalid-docx', 'Select a non-empty DOCX of up to 8 MiB.', 'import-docx')
    }
    const response = await fetch(WORKBENCH_IMPORT_PATH, {
      method: 'POST', credentials: 'same-origin', signal, body: file,
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'x-cc-file-name': encodeURIComponent(file.name),
        ...(this.expectedHostId === undefined ? {} : { 'x-cc-expected-host': this.expectedHostId }),
      },
    })
    const result = await response.json() as { ok: true; value: StartReviewResult } | { ok: false; error: { code: string; message: string } }
    if (!result.ok) throw new WorkbenchRpcError(result.error.code, result.error.message, 'import-docx')
    if (!response.ok || !result.value?.sessionId) throw new Error(`DOCX import: HTTP ${response.status}`)
    return result.value
  }

  recheck(sessionId: string, newContractPath: string, signal?: AbortSignal): Promise<RecheckResult> {
    return this.call('recheck', { sessionId, newContractPath }, signal)
  }

  runAnalysis(sessionId: string, signal?: AbortSignal): Promise<WorkbenchRpcMap['run-analysis']['output']> {
    return this.call('run-analysis', { sessionId }, signal)
  }

  runDraftReview(sessionId: string, setup: NonNullable<WorkbenchRpcMap['run-analysis']['input']['setup']>, signal?: AbortSignal): Promise<WorkbenchRpcMap['run-analysis']['output']> {
    return this.call('run-analysis', { sessionId, setup }, signal)
  }

  renderDraft(sessionId: string, sourcePlanHash: string, signal?: AbortSignal): Promise<WorkbenchRpcMap['render-draft']['output']> {
    return this.call('render-draft', { sessionId, sourcePlanHash }, signal)
  }

  runDelivery(sessionId: string, signal?: AbortSignal): Promise<WorkbenchRpcMap['run-delivery']['output']> {
    return this.call('run-delivery', { sessionId }, signal)
  }

  cancel(sessionId: string, signal?: AbortSignal): Promise<{ readonly accepted: true }> {
    return this.call('cancel', { sessionId }, signal)
  }

  /** Same-origin EventSource URL protected by the Connection browser cookie. */
  eventsUrl(): string {
    return WORKBENCH_EVENTS_PATH
  }

  /** Same-origin download URL protected by the Connection browser cookie. */
  downloadUrl(sessionId: string, kind: 'reviewed' | 'report' | 'source' | 'draft-reviewed' | 'draft-report', draftId?: string, documentSha256?: string): string {
    const url = new URL(WORKBENCH_DOWNLOAD_PATH, hostBase())
    url.searchParams.set('sessionId', sessionId)
    url.searchParams.set('kind', kind)
    if (this.expectedHostId !== undefined) url.searchParams.set('expectedHostId', this.expectedHostId)
    if (documentSha256 !== undefined) url.searchParams.set('documentSha256', documentSha256)
    if (kind === 'draft-reviewed' || kind === 'draft-report') {
      if (!draftId) throw new Error('Missing draft ID')
      url.searchParams.set('draftId', draftId)
    }
    return url.toString()
  }

  private async call<Endpoint extends WorkbenchRpcEndpoint>(
    endpoint: Endpoint,
    payload: WorkbenchRpcMap[Endpoint]['input'],
    signal?: AbortSignal,
  ): Promise<WorkbenchRpcMap[Endpoint]['output']> {
    if (!READ_ONLY_ENDPOINTS.has(endpoint)) this.assertWriteAllowed(endpoint)
    const requestPayload = endpoint === 'state' || this.expectedHostId === undefined ? payload
      : { ...payload, expectedHostId: this.expectedHostId }
    const result = await this.connection.rpc.call(WORKBENCH_RPC_CHANNEL, `${WORKBENCH_RPC_PREFIX}${endpoint}`, requestPayload, signal)
    if (!result.ok) throw rpcError(endpoint, result)
    return result.value as WorkbenchRpcMap[Endpoint]['output']
  }

  private assertWriteAllowed(endpoint: string): void {
    if (this.writeGuard?.()) {
      throw new WorkbenchRpcError('host-change-pending', 'A new workbench Host is awaiting confirmation. No changes were sent.', endpoint)
    }
  }
}

const READ_ONLY_ENDPOINTS = new Set<WorkbenchRpcEndpoint>([
  'state', 'detail', 'document', 'review-clients', 'review-rules', 'review-experience', 'review-rule-source',
])

function hostBase(): string {
  const origin = (globalThis as { readonly location?: { readonly origin?: string } }).location?.origin
  return origin !== undefined && origin !== 'null' ? origin : 'http://dsh.internal'
}
