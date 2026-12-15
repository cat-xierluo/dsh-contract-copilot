/**
 * 读取 contract-copilot skill 的本地配置（只读；写者始终是 Python）。
 *
 * - config/reviewer_profile.json：审查人身份（author/organization 必需才非交互可跑）
 * - config/review_memory.json：按合同名命中的历史审查上下文（§3.2.1 沿用规则）
 */

import { existsSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { CONTRACT_TYPE_NAMES, type ContractType } from './review-context-types.ts'

export interface ReviewerProfile {
  author?: string
  initials?: string
  organization?: string
  department?: string
  confirmed?: boolean
}

export interface ReviewMemoryRecord {
  contract_name?: string
  client_name?: string
  party_role?: string
  review_intensity?: string
  edit_policy?: string
}

export interface ReviewMemory {
  contracts?: Record<string, ReviewMemoryRecord>
  clients?: Record<string, ReviewMemoryRecord>
}

function readJson(file: string): Record<string, unknown> | undefined {
  if (!existsSync(file)) return undefined
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>
  } catch (error) {
    throw new Error(`contract-copilot: 配置文件损坏（${file}），请修复或删除后重试`, { cause: error })
  }
}

/** 读审查人配置；文件不存在返回空对象。author+organization 齐全才算可用。 */
export function readReviewerProfile(skillRoot: string): ReviewerProfile {
  const raw = readJson(path.join(skillRoot, 'config', 'reviewer_profile.json'))
  return raw === undefined ? {} : raw as ReviewerProfile
}

/** 读审查记忆；文件不存在返回空对象。 */
export function readReviewMemory(skillRoot: string): ReviewMemory {
  const raw = readJson(path.join(skillRoot, 'config', 'review_memory.json'))
  return raw === undefined ? {} : raw as ReviewMemory
}

/** 按归一化合同 key 查历史命中。 */
export function findContractMemory(memory: ReviewMemory, contractKey: string): ReviewMemoryRecord | undefined {
  return memory.contracts?.[contractKey]
}

const ROUTING_SLUGS: Record<Exclude<ContractType, 'other'>, string> = {
  sale: '01-sale',
  lease: '02-lease',
  service: '03-service',
  ip: '04-ip',
  guarantee: '05-guarantee',
  'lending-gift': '06-lending-gift',
  internet: '07-internet',
  'marriage-family': '08-marriage-family',
  employment: '09-employment',
  'real-estate': '10-real-estate',
  construction: '11-construction',
  'corporate-investment': '12-corporate-investment',
}

function readBoundedReference(file: string): string | undefined {
  const stat = statSync(file)
  if (!stat.isFile() || stat.size > 256 * 1024) return undefined
  return readFileSync(file, 'utf8')
}

export function readReviewGuidance(skillRoot: string, contractType?: ContractType): string {
  const text = readFileSync(path.join(skillRoot, 'SKILL.md'), 'utf8')
  const framework = text.match(/^## 三、[^\r\n]*[\s\S]*?(?=^## 四、)/m)?.[0]
  const workflow = text.match(/^## 九、[^\r\n]*[\s\S]*?(?=^## 十、)/m)?.[0]
  if (!framework || !workflow || framework.length + workflow.length > 16_000) {
    throw new Error('合同审查 Skill 的规则章节无法核对，请检查已配置版本。')
  }
  const guidance = `${framework.trim()}\n\n${workflow.trim()}`
  if (!contractType || contractType === 'other') return guidance

  try {
    const routing = readBoundedReference(path.join(skillRoot, 'references', 'contract-routing.md'))
    const priority = readBoundedReference(path.join(skillRoot, 'references', 'priority-clauses.md'))
    if (routing === undefined || priority === undefined) return guidance
    const mapping = routing.match(/^## 二、固定 12 类全量映射[^\r\n]*[\s\S]*?(?=^## |(?![\s\S]))/m)?.[0]
    const table = priority.match(/^## 二、12 类合同的优先审查顺序[^\r\n]*[\s\S]*?(?=^## |(?![\s\S]))/m)?.[0]
    const slug = ROUTING_SLUGS[contractType]
    const section = mapping?.split(/(?=^### )/m).find((part) =>
      part.startsWith('### ') && part.split(/\r?\n/, 1)[0]?.includes(`references/contract-types/${slug}/`))
    const row = table?.split(/\r?\n/).find((line) => line.startsWith(`| ${CONTRACT_TYPE_NAMES[contractType]} |`))
    if (!section || !row) return guidance
    const extra = `所选合同大类的 Skill 路由与优先审查顺序（仅供参考，按交易实质核对）\n\n${section.trim()}\n\n${row}`
    return extra.length <= 4_000 ? `${guidance}\n\n${extra}` : guidance
  } catch {
    return guidance
  }
}
