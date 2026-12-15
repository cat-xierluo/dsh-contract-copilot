import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { initWasm, parseDocxForViewer, type DocModel } from '@extend-ai/react-docx/vanilla'
import { indexEngineParagraphs } from '../src/client/word-engine-anchors.ts'
import { matchClause, matchEngineParagraph, matchQuote } from '../src/client/review-location.ts'

const paragraph = (blockId: string, sourceXml: string) => ({ type: 'paragraph', blockId, children: [], sourceXml })

describe('Word engine paragraph index', () => {
  it('uses body order, traverses nested tables and excludes header and textbox stories', () => {
    const model = {
      nodes: [
        paragraph('one', '<w:p><w:r><w:t>正文</w:t></w:r><w:txbxContent><w:p><w:r><w:t>浮动文本</w:t></w:r></w:p></w:txbxContent></w:p>'),
        { type: 'table', rows: [{ cells: [{ nodes: [
          paragraph('two', '<w:p><w:r><w:t>表格</w:t></w:r></w:p>'),
          { type: 'table', rows: [{ cells: [{ nodes: [paragraph('three', '<w:p><w:r><w:t>嵌套</w:t></w:r></w:p>')] }] }] },
        ] }] }] },
      ],
      metadata: { headerSections: [{ nodes: [paragraph('header', '<w:p><w:t>页眉</w:t></w:p>')] }] },
    } as unknown as DocModel
    expect(indexEngineParagraphs(model)).toEqual([
      { blockId: 'one', before: '正文', after: '正文', common: '正文', marked: false },
      { blockId: 'two', before: '表格', after: '表格', common: '表格', marked: false },
      { blockId: 'three', before: '嵌套', after: '嵌套', common: '嵌套', marked: false },
    ])
  })

  it('reconstructs split revisions and preserves duplicate and unlocatable occurrences', () => {
    const model = { nodes: [
      paragraph('duplicate', '<w:p><w:r><w:t>A&amp;</w:t></w:r><w:del w:id="1"><w:r><w:delText>旧</w:delText></w:r></w:del><w:ins w:id="2"><w:r><w:t>新</w:t></w:r></w:ins><w:r><w:tab w:val="x"/><w:t>&#x4e2d;</w:t></w:r></w:p>'),
      paragraph('duplicate', '<w:p><w:r><w:t>其他</w:t></w:r></w:p>'),
      paragraph('', '<w:p><w:r><w:t>A&amp;旧 中</w:t></w:r></w:p>'),
    ] } as unknown as DocModel
    const result = indexEngineParagraphs(model)
    expect(result[0]).toEqual({ blockId: '', before: 'A&旧 中', after: 'A&新 中', common: 'A& 中', marked: true })
    expect(result[1].blockId).toBe('')
    expect(matchEngineParagraph(result, { kind: 'quote', quote: 'A&旧 中' })).toBe('ambiguous')
  })

  it('rejects a quote moved by a revision but keeps an unchanged quote unique beside insertions', () => {
    const moved = indexEngineParagraphs({ nodes: [paragraph('moved', '<w:p><w:del w:id="1"><w:r><w:delText>付款</w:delText></w:r></w:del><w:r><w:t>其他</w:t></w:r><w:ins w:id="2"><w:r><w:t>付款</w:t></w:r></w:ins></w:p>')] } as unknown as DocModel)
    expect(moved[0]).toEqual({ blockId: 'moved', before: '付款其他', after: '其他付款', common: '其他', marked: true })
    expect(matchQuote(moved, '付款', true)).toBe('ambiguous')
    const inserted = indexEngineParagraphs({ nodes: [paragraph('inserted', '<w:p><w:ins w:id="3"><w:r><w:t>新增</w:t></w:r></w:ins><w:r><w:t>甲方付款</w:t></w:r></w:p>')] } as unknown as DocModel)
    expect(matchQuote(inserted, '甲方付款', true)).toBe(0)
    expect(matchQuote(inserted, '新增', false)).toBe('missing')
    const overlap = indexEngineParagraphs({ nodes: [paragraph('overlap', '<w:p><w:r><w:t>同意同意同意</w:t></w:r></w:p>')] } as unknown as DocModel)
    expect(matchQuote(overlap, '同意同意', true)).toBe('ambiguous')
  })

  it('finds each real reviewed fixture revision uniquely in the full model', async () => {
    const wasm = await readFile(join(dirname(createRequire(import.meta.url).resolve('@extend-ai/react-docx/vanilla')), 'docx_wasm_bg.wasm'))
    await initWasm(wasm)
    const parsed = await parseDocxForViewer(await readFile(new URL('./fixtures/contract-review-012/reviewed.docx', import.meta.url)), { loadEmbeddedFonts: false })
    try {
      const plan = JSON.parse(await readFile(new URL('./fixtures/contract-review-012/plan.json', import.meta.url), 'utf8'))
      const paragraphs = indexEngineParagraphs(parsed.model)
      expect(paragraphs.length).toBeGreaterThan(20)
      for (const finding of plan.findings) {
        const match = matchClause(paragraphs, finding, false)
        expect(match, finding.id).toEqual(expect.any(Number))
        const paragraph = paragraphs[match as number]
        expect(paragraph.blockId, finding.id).toBeTruthy()
        expect(paragraph.before, finding.id).toContain(finding.target_text)
        expect(paragraph.after, finding.id).toContain(finding.replacement_text)
      }
    } finally {
      parsed.dispose()
    }
  })
})
