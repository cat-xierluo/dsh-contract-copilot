import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildLongFixture, longDocumentModel, readZipEntries } from './review-015-long-fixture.mjs'

const root = mkdtempSync(join(tmpdir(), 'cc015-long-fixture-'))
const built = buildLongFixture(join(root, 'fixture'))
const entries = name => readZipEntries(readFileSync(built.files[name]))
const text = name => entries(name).get('word/document.xml').toString('utf8')

function tagsOf(xml, tag) {
  return xml.match(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`, 'gu')) ?? []
}

function visibleText(xml) {
  return (xml.match(/<w:t\b[^>]*>([\s\S]*?)<\/w:t>/gu) ?? [])
    .map(item => item.replace(/<[^>]+>/gu, '')).join('')
}

function fullText(xml) {
  const runs = xml.match(/<w:(?:t|delText)\b[^>]*>([\s\S]*?)<\/w:(?:t|delText)>/gu) ?? []
  return runs.map(item => item.replace(/<[^>]+>/gu, '')).join('')
}

function countOccurrences(haystack, needle) {
  if (needle === '') return 0
  let count = 0
  let index = haystack.indexOf(needle)
  while (index >= 0) {
    count += 1
    index = haystack.indexOf(needle, index + needle.length)
  }
  return count
}

/** 极简 XML 良构校验：标签配对与属性引号闭合。 */
function assertWellFormed(xml, label) {
  const stack = []
  const pattern = /<\/?([A-Za-z_][\w.:-]*)((?:"[^"]*"|'[^']*'|[^>"'])*)(\/?)>|<\?[\s\S]*?\?>|<!--[\s\S]*?-->/gu
  let cursor = 0
  let match
  while ((match = pattern.exec(xml)) !== null) {
    if (match.index > cursor) {
      const chunk = xml.slice(cursor, match.index)
      assert.equal(chunk.includes('<'), false, `${label}: 未闭合的标签起始符`)
    }
    cursor = match.index + match[0].length
    if (match[0].startsWith('<?') || match[0].startsWith('<!--')) continue
    if (match[0].startsWith('</')) {
      const open = stack.pop()
      assert.equal(open, match[1], `${label}: 标签配对错误，期望 ${open}，实际 ${match[1]}`)
    } else if (!match[0].endsWith('/>')) {
      stack.push(match[1])
    }
  }
  assert.equal(stack.length, 0, `${label}: 存在未闭合标签 ${stack.join(',')}`)
}

test.after(() => rmSync(root, { recursive: true, force: true }))

test('同一内容连续构建两次，四个文件字节一致', () => {
  const second = buildLongFixture(join(root, 'fixture-again'))
  for (const name of ['source', 'reviewed', 'report', 'plan']) {
    assert.equal(second.meta.files[name].sha256, built.meta.files[name].sha256, `${name} 摘要不一致`)
    assert.equal(second.meta.files[name].bytes, built.meta.files[name].bytes, `${name} 字节数不一致`)
    assert.equal(readFileSync(second.files[name]).equals(readFileSync(built.files[name])), true, `${name} 文件内容不一致`)
  }
})

test('原件不含任何修订，待复核稿含插删与批注', () => {
  const source = text('source')
  assert.equal(source.includes('<w:ins '), false)
  assert.equal(source.includes('<w:del '), false)
  assert.equal(source.includes('<w:commentReference'), false)
  const reviewed = text('reviewed')
  assert.equal(reviewed.includes('<w:ins '), true)
  assert.equal(reviewed.includes('<w:del '), true)
  assert.equal((reviewed.match(/<w:commentReference/gu) ?? []).length, 12)
})

test('批注 12 条且 id 覆盖 0-11，脚注 3 条正文脚注', () => {
  const comments = entries('reviewed').get('word/comments.xml').toString('utf8')
  const ids = (comments.match(/<w:comment w:id="(\d+)"/gu) ?? []).map(item => Number(item.match(/\d+/u)[0]))
  assert.equal(ids.length, 12)
  assert.deepEqual([...ids].sort((left, right) => left - right), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11])
  const footnotes = entries('reviewed').get('word/footnotes.xml').toString('utf8')
  const noteIds = (footnotes.match(/<w:footnote\b[^>]*w:id="(-?\d+)"/gu) ?? []).map(item => Number(item.match(/-?\d+/u)[0]))
  assert.deepEqual(noteIds, [-1, 0, 1, 2, 3])
  for (const note of built.meta.footnotes) {
    assert.equal(footnotes.includes(escapeForXml(note)), true, `脚注正文缺失：${note}`)
  }
})

function escapeForXml(text) {
  return text.replace(/&/gu, '&amp;').replace(/</gu, '&lt;').replace(/>/gu, '&gt;')
}

test('附件一表格带重复表头且数据行为 24 行', () => {
  const tables = tagsOf(text('reviewed'), 'w:tbl')
  assert.equal(tables.length >= 3, true)
  const sla = tables[1]
  assert.equal(sla.includes('<w:tblHeader/>'), true)
  const rows = tagsOf(sla, 'w:tr')
  assert.equal(rows.length, 25, '附件一应为表头加 24 行数据')
  const header = tagsOf(rows[0], 'w:tc')
  assert.equal(header.length, 4)
  assert.equal(header.every(cell => cell.includes('TableHeaderText')), true)
})

test('计划结构与既有夹具同构，风险项与修订对应', () => {
  const plan = JSON.parse(readFileSync(built.files.plan, 'utf8'))
  assert.deepEqual(Object.keys(plan), ['meta', 'summary', 'findings'])
  assert.deepEqual(Object.keys(plan.meta), ['contract_name', 'project_name', 'reviewer_department', 'review_version'])
  assert.equal(plan.findings.length, 5)
  assert.deepEqual(plan.findings.map(finding => finding.id), ['R001', 'R002', 'R003', 'R004', 'R005'])
  const reportOnly = plan.findings.find(finding => finding.id === 'R005')
  assert.equal(reportOnly.action, 'report-only')
  assert.equal(reportOnly.target_text, '')
  for (const finding of plan.findings) {
    for (const key of ['severity', 'risk_level', 'action', 'clause', 'severity_reason',
      'suggestion', 'comment', 'legal_basis', 'title', 'description']) {
      assert.equal(typeof finding[key], 'string', `${finding.id} 缺少 ${key}`)
    }
    assert.equal(typeof finding.force_edit, 'boolean', `${finding.id} 缺少 force_edit`)
  }
})

test('R001-R003 目标串在原件与待复核稿纯文本中唯一出现', () => {
  const plan = JSON.parse(readFileSync(built.files.plan, 'utf8'))
  const sourceFull = fullText(text('source'))
  const reviewedFull = fullText(text('reviewed'))
  const reviewedVisible = visibleText(text('reviewed'))
  for (const id of ['R001', 'R002', 'R003']) {
    const finding = plan.findings.find(item => item.id === id)
    assert.equal(countOccurrences(sourceFull, finding.target_text), 1, `${id} 在原件中不唯一`)
    assert.equal(countOccurrences(reviewedFull, finding.target_text), 1, `${id} 在待复核稿中不唯一`)
    assert.equal(countOccurrences(reviewedVisible, finding.target_text), 0, `${id} 原句在修订后仍可见`)
    assert.equal(countOccurrences(reviewedVisible, finding.replacement_text), 1, `${id} 替换文本缺失或不唯一`)
  }
})

test('R004 目标串唯一且落在附件一表格内', () => {
  const plan = JSON.parse(readFileSync(built.files.plan, 'utf8'))
  const finding = plan.findings.find(item => item.id === 'R004')
  assert.equal(countOccurrences(fullText(text('source')), finding.target_text), 1)
  assert.equal(countOccurrences(fullText(text('reviewed')), finding.target_text), 1)
  const sla = tagsOf(text('reviewed'), 'w:tbl')[1]
  assert.equal(fullText(sla).includes(finding.target_text), true, 'R004 目标串不在附件一表格内')
  assert.equal(visibleText(sla).includes(finding.replacement_text), true, 'R004 替换句未出现在表格可见文本中')
  const body = fullText(text('source'))
  assert.equal(body.indexOf(finding.target_text) > 0, true)
})

test('R004 目标段落带真实修订标记且前后可互换', () => {
  const plan = JSON.parse(readFileSync(built.files.plan, 'utf8'))
  const finding = plan.findings.find(item => item.id === 'R004')
  const reviewed = text('reviewed')
  const cellStart = reviewed.lastIndexOf('<w:tc>', reviewed.indexOf(finding.target_text))
  const cell = reviewed.slice(cellStart, reviewed.indexOf('</w:tc>', cellStart) + 7)
  // 原文读数：去掉插入内容后剩余的文本（含删除文本）；改后读数：去掉删除内容后的文本。
  const withoutIns = cell.replace(/<w:ins\b[^>]*>[\s\S]*?<\/w:ins>/gu, '')
  const withoutDel = cell.replace(/<w:del\b[^>]*>[\s\S]*?<\/w:del>/gu, '')
  const before = (withoutIns.match(/<w:(?:t|delText)\b[^>]*>[\s\S]*?<\/w:(?:t|delText)>/gu) ?? [])
    .map(item => item.replace(/<[^>]+>/gu, '')).join('')
  const after = (withoutDel.match(/<w:t\b[^>]*>[\s\S]*?<\/w:t>/gu) ?? [])
    .map(item => item.replace(/<[^>]+>/gu, '')).join('')
  const marked = cell.includes('<w:del ') && cell.includes('<w:ins ')
  assert.equal(marked, true, 'R004 单元格段落缺少修订标记')
  assert.equal(before.includes(finding.target_text), true, 'R004 原文读数缺少目标句')
  assert.equal(before.includes('99.95'), true, 'R004 原文读数缺少 99.95')
  assert.equal(after.includes(finding.replacement_text), true, 'R004 修订读数缺少替换句')
  assert.equal(after.includes('99.99'), true, 'R004 修订读数缺少 99.99')
  assert.equal(before.replace(finding.target_text, finding.replacement_text), after)
  const revisionIds = [...cell.matchAll(/<w:(?:ins|del) w:id="(\d+)"/gu)].map(item => Number(item[1]))
  assert.equal(revisionIds.length, 2)
  assert.equal(new Set(revisionIds).size, 2, '修订 id 冲突')
  const allIds = [...reviewed.matchAll(/<w:(?:ins|del) w:id="(\d+)"/gu)].map(item => Number(item[1]))
  assert.equal(new Set(allIds).size, allIds.length, '全文修订 id 存在冲突')
  assert.equal(countOccurrences(fullText(reviewed), '99.95'), 1)
  assert.equal(countOccurrences(fullText(reviewed), '99.99'), 1)
  assert.equal(countOccurrences(fullText(text('source')), '99.95'), 1)
  assert.equal(countOccurrences(fullText(text('source')), '99.99'), 0)
})

test('三个替换目标段落同时包含插入与删除', () => {
  const reviewed = text('reviewed')
  for (const marker of ['合同签署后三十日内支付全款。', '软件交付后五个工作日内未提出异议的，视为验收合格。', '双方对履约过程中获取的全部信息永久保密。']) {
    const index = reviewed.indexOf(marker)
    assert.equal(index > 0, true, `未找到目标段：${marker}`)
    const paragraph = reviewed.slice(reviewed.lastIndexOf('<w:p>', index), reviewed.indexOf('</w:p>', index))
    assert.equal(paragraph.includes('<w:del '), true, `目标段缺少删除：${marker}`)
    assert.equal(paragraph.includes('<w:ins '), true, `目标段缺少插入：${marker}`)
  }
})

test('返回结构符合验收驱动约定', () => {
  assert.equal(typeof built.dir, 'string')
  assert.deepEqual(Object.keys(built.files).sort(), ['plan', 'report', 'reviewed', 'source'])
  for (const [name, info] of Object.entries(built.meta.files)) {
    assert.equal(info.path, built.files[name])
    assert.match(info.sha256, /^[a-f0-9]{64}$/u)
    assert.equal(info.bytes, readFileSync(built.files[name]).length)
  }
  assert.equal(built.meta.footnotes.length, 3)
  assert.equal(built.meta.comments.length, 12)
  assert.deepEqual(built.meta.comments.map(item => item.id).sort((left, right) => left - right),
    [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11])
  assert.deepEqual(built.meta.tables.map(table => [table.index, table.rows, table.columns]),
    [[1, 9, 5], [2, 25, 4], [3, 7, 4]])
  assert.equal(built.meta.expectedPages, 18)
  assert.deepEqual(Object.keys(built.meta.risks), ['R001', 'R002', 'R003', 'R004'])
  for (const [id, target] of Object.entries(built.meta.risks)) {
    const finding = JSON.parse(readFileSync(built.files.plan, 'utf8')).findings.find(item => item.id === id)
    assert.equal(finding.target_text, target)
  }
})

test('模型内容为合成数据且每条正文长度达标', () => {
  const model = longDocumentModel()
  assert.equal(model.meta.partyA.includes('（示例）'), true)
  assert.equal(model.meta.partyB.includes('（示例）'), true)
  assert.equal(model.clauses.length, 17)
  for (const clause of model.clauses) {
    assert.equal(clause.paras.length >= 3 && clause.paras.length <= 6, true, `${clause.title} 正文段数越界`)
    for (const para of clause.paras) {
      assert.equal(para.length >= 60 && para.length <= 140, true, `${clause.title} 段落长度 ${para.length} 越界`)
    }
  }
  const longTitle = model.clauses.find(clause => clause.no === 9).title
  const cjk = longTitle.replace(/[^一-鿿]/gu, '').length
  assert.equal(cjk >= 45, true, `长标题中文字符 ${cjk} 不足 45`)
  const document = fullText(text('reviewed'))
  assert.equal(document.includes('@'), false, '不应出现邮箱地址')
  assert.equal(/\d{11}/u.test(document), false, '不应出现疑似手机号')
})

test('所有 XML 部件良构', () => {
  for (const name of ['source', 'reviewed', 'report']) {
    for (const [entry, payload] of entries(name)) {
      if (!entry.endsWith('.xml') && !entry.endsWith('.rels')) continue
      assertWellFormed(payload.toString('utf8'), `${name}:${entry}`)
    }
  }
})

test('正文按条另起一页，页数结构满足长稿要求', () => {
  const document = text('reviewed')
  const breaks = (document.match(/<w:br w:type="page"\/>/gu) ?? []).length
  assert.equal(breaks >= 20, true, `分页点 ${breaks} 少于 20`)
})
