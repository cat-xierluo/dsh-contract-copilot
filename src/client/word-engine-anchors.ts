import type { DocModel } from '@extend-ai/react-docx/vanilla'

export type EngineParagraph = { blockId: string; before: string; after: string; common: string; marked: boolean }

type ModelNode = DocModel['nodes'][number]
type Paragraph = Extract<ModelNode, { type: 'paragraph' }>
type Table = Extract<ModelNode, { type: 'table' }>

const normalize = (text: string): string => text.normalize('NFC').replace(/\s+/gu, ' ').trim()

function decodeXml(value: string): string {
  return value.replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos);/giu, (entity, name: string) => {
    if (name[0] === '#') {
      const number = name[1].toLowerCase() === 'x' ? Number.parseInt(name.slice(2), 16) : Number.parseInt(name.slice(1), 10)
      return number > 0 && number <= 0x10ffff && !(number >= 0xd800 && number <= 0xdfff) ? String.fromCodePoint(number) : entity
    }
    return ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" } as Record<string, string>)[name] ?? entity
  })
}

function readings(paragraph: Paragraph): Omit<EngineParagraph, 'blockId'> {
  if (!paragraph.sourceXml) {
    const text = normalize(paragraph.children.map(child => child.type === 'text' ? child.text : '').join(''))
    return { before: text, after: text, common: text, marked: false }
  }
  let before = ''
  let after = ''
  let common = ''
  let marked = false
  const stack: string[] = []
  let textTag = ''
  const append = (text: string) => {
    if (stack.includes('txbxContent')) return
    const inserted = stack.includes('ins') || stack.includes('moveTo')
    const deleted = stack.includes('del') || stack.includes('moveFrom')
    if (!inserted) before += text
    if (!deleted) after += text
    if (!inserted && !deleted) common += text
  }
  for (const token of paragraph.sourceXml.match(/<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<[^>]*>|[^<]+/gu) ?? []) {
    if (!token.startsWith('<')) {
      if (textTag) append(decodeXml(token))
      continue
    }
    if (token.startsWith('<![CDATA[')) {
      if (textTag) append(token.slice(9, -3))
      continue
    }
    const match = /^<(\/?)(?:[\w.-]+:)?([\w.-]+)(?:\s[^>]*)?(\/?)>$/u.exec(token)
    if (!match) continue
    const [, closing, local] = match
    const selfClosing = /\/>$/u.test(token)
    if (closing) {
      if (textTag === local) textTag = ''
      if (stack[stack.length - 1] === local) stack.pop()
      continue
    }
    if (['ins', 'del', 'moveTo', 'moveFrom'].includes(local) && !stack.includes('pPr') && !stack.includes('rPr')) marked = true
    if (local === 'commentReference' || local === 'commentRangeStart') marked = true
    if (local === 't' || local === 'delText') textTag = local
    if (local === 'tab') append('\t')
    if (local === 'br' || local === 'cr') append('\n')
    if (!selfClosing) stack.push(local)
    else if (textTag === local) textTag = ''
  }
  return { before: normalize(before), after: normalize(after), common: normalize(common), marked }
}

export function indexEngineParagraphs(model: DocModel): EngineParagraph[] {
  const paragraphs: EngineParagraph[] = []
  const visit = (nodes: readonly (Paragraph | Table)[]) => {
    for (const node of nodes) {
      if (node.type === 'paragraph') paragraphs.push({ blockId: node.blockId ?? '', ...readings(node) })
      else for (const row of node.rows) for (const cell of row.cells) visit(cell.nodes)
    }
  }
  visit(model.nodes.filter((node): node is Paragraph | Table => node.type === 'paragraph' || node.type === 'table'))
  const counts = new Map<string, number>()
  for (const paragraph of paragraphs) counts.set(paragraph.blockId, (counts.get(paragraph.blockId) ?? 0) + 1)
  return paragraphs.map(paragraph => counts.get(paragraph.blockId) === 1 ? paragraph : { ...paragraph, blockId: '' })
}
