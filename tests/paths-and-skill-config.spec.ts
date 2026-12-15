/**
 * paths / skill-config 单测：
 * - normalizeContractKey 与 Python _normalize_lookup_key 行为一致
 *   （用 Python 一次性复刻确认期望值）
 * - resolveConfig 在 skillRoot 无效时立刻抛错（misconfiguration fails loud）
 */

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { mkdirSync, writeFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ANALYSIS_CONTRACT_TEXT_DEFAULT_CHARS, ANALYSIS_CONTRACT_TEXT_HARD_MAX_CHARS, resolveConfig } from '../src/config.ts'
import { expandHome, normalizeContractKey } from '../src/paths.ts'

describe('normalizeContractKey', () => {
  // 这些期望值是从 Python re.sub(r'[\W_]+', '', s, flags=re.UNICODE).strip().lower() 一次性复刻得到的。
  const cases: Array<[string, string]> = [
    ['合同 V2.docx', '合同v2docx'],
    ['Sale_Contract 2024.docx', 'salecontract2024docx'],
    ['合同-A 终稿.docx', '合同a终稿docx'],
    ['（特殊）合同 ★.docx', '特殊合同docx'],
    ['Sale.docx', 'saledocx'],
    ['重复 重复 重 复.docx', '重复重复重复docx'],
    ['', ''],
    ['   ', ''],
  ]
  it.each(cases)('"%s" -> "%s"', (input, expected) => {
    expect(normalizeContractKey(input)).toBe(expected)
  })

  it('等价输入产生相同 key（命中 review_memory 时归一）', () => {
    expect(normalizeContractKey('Sale Contract.docx')).toBe(normalizeContractKey('Sale-Contract.docx'))
    expect(normalizeContractKey('sale.docx')).toBe(normalizeContractKey('SALE.DOCX'))
  })
})

import { readReviewGuidance } from '../src/skill-config.ts'

describe('readReviewGuidance 合同类型路由', () => {
  let skill: string
  const generic = '## 三、框架\n通用框架\n\n## 九、工作流\n通用工作流'
  const sale = '### 1) 买卖合同（`references/contract-types/01-sale/`）\n\n- 动产买卖合同'
  const lease = '### 2) 租赁合同（`references/contract-types/02-lease/`）\n\n- 房产租赁合同'
  const saleRow = '| 买卖合同 | 标的权属 -> 交付验收 |'
  const routing = (saleSection = sale, leaseSection = lease) =>
    `## 二、固定 12 类全量映射\n\n${saleSection}\n\n${leaseSection}\n\n## 三、起草路由速查\n\n| 买卖合同 | 起草交付包 |\n`
  const priority = `## 二、12 类合同的优先审查顺序\n\n${saleRow}\n| 租赁合同 | 租期 |\n\n## 三、其他\n`

  beforeEach(() => {
    skill = mkdtempSync(path.join(tmpdir(), 'cc-guidance-'))
    mkdirSync(path.join(skill, 'references'))
    writeFileSync(path.join(skill, 'SKILL.md'), '## 三、框架\n通用框架\n\n## 四、其他\n\n## 九、工作流\n通用工作流\n\n## 十、其他\n')
    writeFileSync(path.join(skill, 'references', 'contract-routing.md'), routing())
    writeFileSync(path.join(skill, 'references', 'priority-clauses.md'), priority)
  })

  afterEach(() => rmSync(skill, { recursive: true, force: true }))

  it('不传类型时保持通用指导逐字节一致', () => {
    expect(readReviewGuidance(skill)).toBe(generic)
  })

  it('只附加所选类别小节和表格行', () => {
    const result = readReviewGuidance(skill, 'sale')
    expect(result).toContain('动产买卖合同')
    expect(result).toContain(saleRow)
    expect(result).not.toContain('### 2) 租赁合同')
    expect(result).not.toContain('| 租赁合同 | 租期 |')
    expect(result).not.toContain('起草交付包')
  })

  it('other 只返回通用指导', () => {
    expect(readReviewGuidance(skill, 'other')).toBe(generic)
  })

  it('缺少路由文件时回退', () => {
    rmSync(path.join(skill, 'references', 'contract-routing.md'))
    expect(readReviewGuidance(skill, 'sale')).toBe(generic)
  })

  it('旧版缺少优先审查文件时回退', () => {
    rmSync(path.join(skill, 'references', 'priority-clauses.md'))
    expect(readReviewGuidance(skill, 'sale')).toBe(generic)
  })

  it('缺少类别小节或表格行时回退', () => {
    writeFileSync(path.join(skill, 'references', 'contract-routing.md'), routing('', lease))
    expect(readReviewGuidance(skill, 'sale')).toBe(generic)
    writeFileSync(path.join(skill, 'references', 'contract-routing.md'), routing())
    writeFileSync(path.join(skill, 'references', 'priority-clauses.md'), priority.replace(saleRow, ''))
    expect(readReviewGuidance(skill, 'sale')).toBe(generic)
  })

  it.each(['contract-routing.md', 'priority-clauses.md'])('参考文件 %s 超过 256 KiB 时回退', (filename) => {
    writeFileSync(path.join(skill, 'references', filename), 'x'.repeat(256 * 1024 + 1))
    expect(readReviewGuidance(skill, 'sale')).toBe(generic)
  })

  it('参考文件不是普通文件时回退', () => {
    rmSync(path.join(skill, 'references', 'priority-clauses.md'))
    mkdirSync(path.join(skill, 'references', 'priority-clauses.md'))
    expect(readReviewGuidance(skill, 'sale')).toBe(generic)
  })

  it('类别片段超限时整体回退', () => {
    writeFileSync(path.join(skill, 'references', 'contract-routing.md'), routing(`${sale}\n${'长'.repeat(4_000)}`))
    expect(readReviewGuidance(skill, 'sale')).toBe(generic)
  })

  it('不引入其他超长类别小节', () => {
    writeFileSync(path.join(skill, 'references', 'contract-routing.md'), routing(sale, `${lease}\n${'伪'.repeat(10_000)}`))
    const result = readReviewGuidance(skill, 'sale')
    expect(result).toContain(saleRow)
    expect(result).not.toContain('伪')
  })
})

describe('expandHome', () => {
  it('展开 "~" 与 "~/x"', () => {
    expect(expandHome('~')).toBe(process.env.HOME)
    expect(expandHome('~/sessions')).toBe(path.join(process.env.HOME ?? '', 'sessions'))
  })

  it('不修改绝对路径', () => {
    expect(expandHome('/tmp/foo')).toBe('/tmp/foo')
    expect(expandHome('relative/path')).toBe('relative/path')
  })
})

describe('resolveConfig', () => {
  let dir: string

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'cc-config-'))
  })

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  it('skillRoot 指向无效目录时立刻抛错', () => {
    expect(() => resolveConfig({
      skillRoot: path.join(dir, 'no-such-skill'),
      pythonExecutable: 'python3',
      sessionsDir: dir,
      injectProgress: true,
    })).toThrow(/skillRoot 配置无效/)
  })

  it('skillRoot 指向真实 skill 目录时通过校验', () => {
    // skillRoot 必须存在 scripts/review/apply_review_plan.py；用临时假 skill 占位
    // 只要此文件存在就放行；resolveConfig 只校验这一个文件存在，不查内容。
    const skill = mkdtempSync(path.join(tmpdir(), 'cc-fake-skill-'))
    const scriptsReview = path.join(skill, 'scripts', 'review')
    require('node:fs').mkdirSync(scriptsReview, { recursive: true })
    require('node:fs').writeFileSync(path.join(scriptsReview, 'apply_review_plan.py'), '', 'utf8')

    try {
      const cfg = resolveConfig({
        skillRoot: skill,
        pythonExecutable: '',
        sessionsDir: '',
        injectProgress: false,
      })
      expect(cfg.skillRoot).toBe(skill)
      expect(cfg.pythonExecutable).toBe('python3')
      expect(cfg.sessionsDir).toBe(path.join(process.env.HOME ?? '', '.dsh/contract-copilot/sessions'))
      expect(cfg.injectProgress).toBe(false)
    } finally {
      rmSync(skill, { recursive: true, force: true })
    }
  })

  it('injectProgress 默认 true 行为（resolveConfig 用 !== false 收敛）', () => {
    const skill = mkdtempSync(path.join(tmpdir(), 'cc-fake-skill2-'))
    const scriptsReview = path.join(skill, 'scripts', 'review')
    require('node:fs').mkdirSync(scriptsReview, { recursive: true })
    require('node:fs').writeFileSync(path.join(scriptsReview, 'apply_review_plan.py'), '', 'utf8')
    try {
      // 显式 undefined 也走默认 true
      const cfg = resolveConfig({
        skillRoot: skill,
        pythonExecutable: 'python3',
        sessionsDir: '~/x',
        injectProgress: undefined as unknown as boolean,
      })
      expect(cfg.injectProgress).toBe(true)
    } finally {
      rmSync(skill, { recursive: true, force: true })
    }
  })

  // workbench.analysisContractTextMaxChars：分析回合合同正文注入上限，
  // 属于部署相关配置 → 在加载边界（resolveConfig）校验，非法即抛错。
  function fakeSkill(): string {
    const skill = mkdtempSync(path.join(tmpdir(), 'cc-fake-skill3-'))
    const scriptsReview = path.join(skill, 'scripts', 'review')
    mkdirSync(scriptsReview, { recursive: true })
    writeFileSync(path.join(scriptsReview, 'apply_review_plan.py'), '', 'utf8')
    return skill
  }

  function resolveWithLimit(rawLimit: unknown) {
    const skill = fakeSkill()
    try {
      return resolveConfig({
        skillRoot: skill,
        pythonExecutable: 'python3',
        sessionsDir: skill,
        injectProgress: true,
        workbench: { analysisContractTextMaxChars: rawLimit } as never,
      })
    } finally {
      rmSync(skill, { recursive: true, force: true })
    }
  }

  it('analysisContractTextMaxChars 缺省走协议默认值', () => {
    const cfg = resolveWithLimit(undefined)
    expect(cfg.workbench.analysisContractTextMaxChars).toBe(ANALYSIS_CONTRACT_TEXT_DEFAULT_CHARS)
  })

  it('analysisContractTextMaxChars 合法自定义值透传', () => {
    const cfg = resolveWithLimit(12_345)
    expect(cfg.workbench.analysisContractTextMaxChars).toBe(12_345)
  })

  it.each([0, -100, 1.5, Number.NaN, ANALYSIS_CONTRACT_TEXT_HARD_MAX_CHARS + 1])(
    'analysisContractTextMaxChars 非法值 %p 在加载边界抛错',
    (rawLimit) => {
      expect(() => resolveWithLimit(rawLimit)).toThrow(/analysisContractTextMaxChars/)
    },
  )
})
