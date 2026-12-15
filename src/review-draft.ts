import { createHash, randomUUID } from 'node:crypto'
import { closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { PluginConfig } from './config.ts'
import { extractDocxParts } from './docx-view.ts'
import { runApplyCli } from './python-bridge.ts'
import type { SessionStore } from './session.ts'
import type { ApplyOutputs, ContractSession, IntakeData, ReviewDraft } from './session-types.ts'
import { MAX_CONTRACT_BYTES } from './workbench-protocol.ts'

const MAX_ARTIFACT_BYTES = 32 * 1024 * 1024

export class ReviewDraftError extends Error {
  constructor(readonly code: string, message: string) { super(message) }
}

function digest(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex')
}

function readRegularFile(file: string, maxBytes: number): Buffer {
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const stat = fstatSync(fd)
    if (!stat.isFile() || stat.size <= 0 || stat.size > maxBytes) throw new Error('invalid file')
    const bytes = readFileSync(fd)
    if (bytes.length !== stat.size) throw new Error('file changed during read')
    return bytes
  } finally {
    closeSync(fd)
  }
}

function draftChanged(): ReviewDraftError {
  return new ReviewDraftError('draft-changed', '待审批稿尚未就绪或已变化，请重新生成并打开当前稿件。')
}

function readMatching(file: string, expected: string, maxBytes: number, failure: () => ReviewDraftError): Buffer {
  try {
    const bytes = readRegularFile(file, maxBytes)
    if (digest(bytes) === expected) return bytes
  } catch {}
  throw failure()
}

export function readReviewSourceBytes(session: ContractSession): Buffer {
  if (!session.preflight) throw new ReviewDraftError('source-unconfirmed', '请先选择并读取合同。')
  return readMatching(session.contractPath, session.preflight.sourceHash, MAX_CONTRACT_BYTES,
    () => new ReviewDraftError('source-changed', '合同副本已变化或不可读，请重新选择合同。'))
}

export function readReviewDocument(files: ApplyOutputs, kind: 'reviewed' | 'report', variant: 'draft' | 'delivery'): Buffer {
  const file = kind === 'reviewed' ? files.reviewedDocx : files.reportDocx
  const hash = files.hashes?.[kind]
  const failure = variant === 'draft' ? draftChanged
    : () => new ReviewDraftError('delivery-changed', '正式稿文件已变化或不可读，请检查保留的文件。')
  if (!file || !hash) throw failure()
  return readMatching(file, hash, MAX_ARTIFACT_BYTES, failure)
}

export function assertDraftApproval(session: ContractSession, draftId: unknown): void {
  if (!session.preflight) return
  const draft = currentDraft(session)
  if (!draft || draft.id !== draftId || (draft.status !== 'ready' && draft.status !== 'partial')) throw draftChanged()
  readReviewDocument(draft, 'reviewed', 'draft')
  readReviewDocument(draft, 'report', 'draft')
  readReviewSourceBytes(session)
  if (session.planReview?.status === 'awaiting-decisions' && session.planPath) {
    readMatching(session.planPath, draft.sourcePlanHash, MAX_ARTIFACT_BYTES, draftChanged)
  }
}

export function currentDraft(session: ContractSession): ReviewDraft | undefined {
  const draft = session.draft
  return session.preflight && draft?.sourcePlanHash === session.planReview?.sourcePlanHash ? draft : undefined
}

/** One run owns its inputs, private Skill settings and two fresh output paths. */
export async function renderReviewDocuments(
  config: PluginConfig,
  intake: IntakeData,
  contractName: string,
  root: string,
  source: Buffer,
  plan: Buffer,
  mode: 'draft' | 'delivery',
  signal: AbortSignal,
): Promise<{ result: Awaited<ReturnType<typeof runApplyCli>>; outputs?: ApplyOutputs }> {
  const scratch = path.join(root, 'work')
  const inputDocx = path.join(scratch, '原合同.docx')
  const planPath = path.join(scratch, 'review-plan.json')
  const profile = path.join(scratch, 'reviewer_profile.json')
  const memory = path.join(scratch, 'review_memory.json')
  const name = Array.from(contractName).slice(0, 45).join('')
  const suffix = mode === 'draft' ? '（待审批）' : ''
  const reviewedDocx = path.join(root, `${name}_修订稿${suffix}.docx`)
  const reportDocx = path.join(root, `${name}_审查意见书${suffix}.docx`)
  const archive = path.join(root, 'archive')
  mkdirSync(root, { mode: 0o700 })
  try {
    mkdirSync(scratch, { mode: 0o700 })
    writeFileSync(inputDocx, source, { mode: 0o600 })
    writeFileSync(planPath, plan, { mode: 0o600 })
    writeFileSync(profile, JSON.stringify({ ...intake.reviewer, confirmed: true }), { mode: 0o600 })
    writeFileSync(memory, '{}', { mode: 0o600 })
    const runSignal = AbortSignal.any([signal, AbortSignal.timeout(120_000)])
    const result = await runApplyCli({
      skillRoot: config.skillRoot,
      pythonExecutable: config.pythonExecutable,
      inputDocx, planPath, outputDocx: reviewedDocx, reportDocx,
      ...(mode === 'draft' ? { noArchive: true } : { archiveDir: archive }),
      clientName: intake.clientName,
      partyRole: intake.partyRole,
      reviewIntensity: intake.reviewIntensity,
      editPolicy: intake.editPolicy,
      author: intake.reviewer.author,
      organization: intake.reviewer.organization,
      department: intake.reviewer.department,
      environment: {
        CONTRACT_COPILOT_CONFIG_DIR: scratch,
        CONTRACT_COPILOT_REVIEWER_PROFILE: profile,
        CONTRACT_COPILOT_REVIEWER_PROFILE_EXAMPLE: profile,
        CONTRACT_COPILOT_REVIEW_MEMORY: memory,
        CONTRACT_COPILOT_REVIEW_MEMORY_EXAMPLE: memory,
        TMPDIR: scratch,
        PYTHONDONTWRITEBYTECODE: '1',
      },
      signal: runSignal,
    })
    runSignal.throwIfAborted()
    if (result.kind !== 'success' && !(result.kind === 'partial' && mode === 'draft')) return { result }
    const reviewed = readRegularFile(reviewedDocx, MAX_ARTIFACT_BYTES)
    const report = readRegularFile(reportDocx, MAX_ARTIFACT_BYTES)
    for (const bytes of [reviewed, report]) {
      if (!extractDocxParts(bytes, config.pythonExecutable).documentXml.trim()) throw new Error('review document lacks a body')
    }
    const archiveDir = result.parsed.archiveDir
    return { result, outputs: {
      reviewedDocx, reportDocx,
      ...(mode === 'delivery' && archiveDir && path.dirname(archiveDir) === realpathSync(archive) && lstatSync(archiveDir).isDirectory()
        ? { archiveDir } : {}),
      stats: result.parsed.stats,
      hashes: { reviewed: digest(reviewed), report: digest(report) },
    } }
  } finally {
    removeReviewRun(scratch)
    if (mode === 'draft') {
      const stem = path.basename(reviewedDocx, '.docx')
      removeReviewRun(path.join(root, `${stem}_审查报告.md`))
      removeReviewRun(path.join(root, `${stem}_执行日志.json`))
    }
  }
}

export function removeReviewRun(directory: string): void {
  try { rmSync(directory, { recursive: true, force: true }) } catch { /* A locked file must not hide the run result. */ }
}

export function prepareDraft(
  config: PluginConfig,
  store: SessionStore,
  session: ContractSession,
  sourcePlanHash: string,
  signal: AbortSignal,
): Promise<void> {
  const intake = session.intake
  if (session.state !== 'plan_ready' || session.planReview?.status !== 'awaiting-decisions'
    || sourcePlanHash !== session.planReview.sourcePlanHash || !session.planPath || !intake) {
    throw draftChanged()
  }
  const source = readReviewSourceBytes(session)
  const plan = readMatching(session.planPath, sourcePlanHash, MAX_ARTIFACT_BYTES, draftChanged)
  const id = randomUUID()
  const draft = { id, sourcePlanHash, status: 'rendering' } as const
  const root = path.join(store.artifactsDir(session.id), `draft-${id}`)
  store.save({ ...session, draft })
  return render(intake)

  async function render(confirmedIntake: IntakeData): Promise<void> {
    const current = (): ContractSession | undefined => {
      const latest = store.get(session.id)
      return latest?.state === 'plan_ready' && latest.draft?.id === id
        && latest.planReview?.sourcePlanHash === sourcePlanHash ? latest : undefined
    }
    let keep = false
    try {
      const { result, outputs } = await renderReviewDocuments(config, confirmedIntake, session.contractName, root, source, plan, 'draft', signal)
      const latest = current()
      if (!latest) return
      signal.throwIfAborted()
      readReviewSourceBytes(latest)
      readMatching(latest.planPath!, sourcePlanHash, MAX_ARTIFACT_BYTES, draftChanged)
      if (outputs) {
        store.save({ ...latest, draft: { ...draft, ...outputs, status: result.kind === 'partial' ? 'partial' : 'ready' } })
        keep = true
      } else {
        const message = result.kind === 'rejected'
          ? '审查稿未通过完整性检查，请补齐计划依据后重新分析。'
          : '暂时无法生成待审批稿，请重试或重新分析。'
        store.save({ ...latest, draft: { ...draft, status: 'failed', message } })
      }
    } catch (error) {
      const latest = current()
      if (latest) {
        const message = signal.aborted ? '已停止生成待审批稿。'
          : error instanceof ReviewDraftError ? error.message : '暂时无法生成待审批稿，请重试或重新分析。'
        store.save({ ...latest, draft: { ...draft, status: 'failed', message } })
      }
    } finally {
      if (!keep) removeReviewRun(root)
    }
  }
}
