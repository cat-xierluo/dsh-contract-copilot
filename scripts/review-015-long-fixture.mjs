#!/usr/bin/env node
// CC-DSH-015 长稿验收夹具：确定性生成一份合成长合同 DOCX 包。
// 复用 tests/fixtures/contract-review-012/source.docx 的包骨架，只替换正文，
// 不新增依赖、不联网，同一内容跨运行字节一致。
import { createHash } from 'node:crypto'
import { deflateRawSync, inflateRawSync } from 'node:zlib'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const SKELETON_PATH = join(here, '..', 'tests', 'fixtures', 'contract-review-012', 'source.docx')

export const sha = bytes => createHash('sha256').update(bytes).digest('hex')

// ---------- 最小 ZIP 读写（固定条目顺序、固定时间戳） ----------

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let index = 0; index < 256; index += 1) {
    let value = index
    for (let bit = 0; bit < 8; bit += 1) {
      value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1
    }
    table[index] = value >>> 0
  }
  return table
})()

function crc32(buffer) {
  let crc = 0xffffffff
  for (const byte of buffer) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

export function readZipEntries(buffer) {
  const end = buffer.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]))
  if (end < 0) throw new Error('not a zip archive')
  const count = buffer.readUInt16LE(end + 10)
  let pointer = buffer.readUInt32LE(end + 16)
  const entries = new Map()
  for (let index = 0; index < count; index += 1) {
    if (buffer.readUInt32LE(pointer) !== 0x02014b50) throw new Error('bad central directory')
    const method = buffer.readUInt16LE(pointer + 10)
    const compressedSize = buffer.readUInt32LE(pointer + 20)
    const nameLength = buffer.readUInt16LE(pointer + 28)
    const extraLength = buffer.readUInt16LE(pointer + 30)
    const commentLength = buffer.readUInt16LE(pointer + 32)
    const localOffset = buffer.readUInt32LE(pointer + 42)
    const name = buffer.toString('utf8', pointer + 46, pointer + 46 + nameLength)
    if (buffer.readUInt32LE(localOffset) !== 0x04034b50) throw new Error(`bad local header for ${name}`)
    const localNameLength = buffer.readUInt16LE(localOffset + 26)
    const localExtraLength = buffer.readUInt16LE(localOffset + 28)
    const dataStart = localOffset + 30 + localNameLength + localExtraLength
    const raw = buffer.subarray(dataStart, dataStart + compressedSize)
    entries.set(name, method === 0 ? Buffer.from(raw) : inflateRawSync(raw))
    pointer += 46 + nameLength + extraLength + commentLength
  }
  return entries
}

export function writeZipEntries(entries) {
  const chunks = []
  const central = []
  let offset = 0
  for (const [name, data] of entries) {
    const nameBytes = Buffer.from(name, 'utf8')
    const payload = Buffer.from(data)
    const compressed = deflateRawSync(payload, { level: 9 })
    const useDeflate = compressed.length < payload.length
    const body = useDeflate ? compressed : payload
    const method = useDeflate ? 8 : 0
    const checksum = crc32(payload)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(0, 6)
    local.writeUInt16LE(method, 8)
    local.writeUInt16LE(0, 10)
    local.writeUInt16LE(0x21, 12)
    local.writeUInt32LE(checksum, 14)
    local.writeUInt32LE(body.length, 18)
    local.writeUInt32LE(payload.length, 22)
    local.writeUInt16LE(nameBytes.length, 26)
    local.writeUInt16LE(0, 28)
    chunks.push(local, nameBytes, body)
    const header = Buffer.alloc(46)
    header.writeUInt32LE(0x02014b50, 0)
    header.writeUInt16LE(20, 4)
    header.writeUInt16LE(20, 6)
    header.writeUInt16LE(0, 8)
    header.writeUInt16LE(method, 10)
    header.writeUInt16LE(0, 12)
    header.writeUInt16LE(0x21, 14)
    header.writeUInt32LE(checksum, 16)
    header.writeUInt32LE(body.length, 20)
    header.writeUInt32LE(payload.length, 24)
    header.writeUInt16LE(nameBytes.length, 28)
    header.writeUInt16LE(0, 30)
    header.writeUInt16LE(0, 32)
    header.writeUInt16LE(0, 34)
    header.writeUInt16LE(0, 36)
    header.writeUInt32LE(0, 38)
    header.writeUInt32LE(offset, 42)
    central.push(header, nameBytes)
    offset += local.length + nameBytes.length + body.length
  }
  const centralBuffer = Buffer.concat(central)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(entries.size, 8)
  end.writeUInt16LE(entries.size, 10)
  end.writeUInt32LE(centralBuffer.length, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...chunks, centralBuffer, end])
}

// ---------- XML 基础 ----------

const escapeXml = text => String(text)
  .replace(/&/gu, '&amp;')
  .replace(/</gu, '&lt;')
  .replace(/>/gu, '&gt;')
  .replace(/"/gu, '&quot;')
  .replace(/'/gu, '&apos;')

const W_NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'

function textRun(text) {
  return `<w:r><w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r>`
}

function paragraphXml(text, { style = null, indent = false } = {}) {
  const props = [
    style ? `<w:pStyle w:val="${style}"/>` : '',
    indent ? '<w:ind w:firstLine="480"/>' : '',
  ].join('')
  return `<w:p>${props ? `<w:pPr>${props}</w:pPr>` : ''}${textRun(text)}</w:p>`
}

function tableXml(table) {
  const grid = table.widths.map(width => `<w:gridCol w:w="${width}"/>`).join('')
  const headerRow = table.header
    ? `<w:tr><w:trPr><w:tblHeader/><w:cantSplit/></w:trPr>${table.header.map((cell, cellIndex) =>
      `<w:tc><w:tcPr><w:tcW w:w="${table.widths[cellIndex] ?? 2000}" w:type="dxa"/></w:tcPr>`
      + `${paragraphXml(cell, { style: 'TableHeaderText' })}</w:tc>`).join('')}</w:tr>`
    : ''
  const rows = table.rows.map(row => {
    const cells = row.map((cell, cellIndex) => {
      const width = table.widths[cellIndex] ?? 2000
      const text = typeof cell === 'string' ? cell : cell.text
      return `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/></w:tcPr>`
        + `${paragraphXml(text)}</w:tc>`
    }).join('')
    const rowProps = '<w:trPr><w:cantSplit/></w:trPr>'
    return `<w:tr>${rowProps}${cells}</w:tr>`
  }).join('')
  return '<w:tbl><w:tblPr><w:tblStyle w:val="TableGrid"/><w:tblW w:w="0" w:type="auto"/>'
    + '<w:tblLook w:val="04A0" w:firstRow="1" w:lastRow="0" w:firstColumn="1" w:lastColumn="0" w:noHBand="0" w:noVBand="1"/>'
    + `</w:tblPr><w:tblGrid>${grid}</w:tblGrid>${headerRow}${rows}</w:tbl>`
}

// ---------- 内容模型 ----------

const REVIEW_AUTHOR = '合成审查人｜合成机构'
const REVIEW_DATE = '2026-12-14T09:00:00+08:00'
const REVISION_DATE = '2026-12-14T09:10:00+08:00'

export const LONG_TARGETS = {
  R001: '软件交付后五个工作日内未提出异议的，视为验收合格。',
  R002: '合同签署后三十日内支付全款。',
  R003: '双方对履约过程中获取的全部信息永久保密。',
  R004: '月度可用率不低于 99.95%，连续两个月未达标的，甲方有权解除附件一。',
}

const CLAUSES = [
  {
    no: 1,
    title: '第1条 定义与解释 / Definitions',
    paras: [
      '本合同所称“智能设备”，指乙方按照本合同附件一载明的型号、配置与数量交付并完成安装调试的硬件设备及其配套软件许可；未列入附件一的设备不属于本合同标的范围。',
      '本合同所称“SaaS”“SLA”与“Uptime”等英文缩写，其含义分别为软件即服务、服务级别协议与系统可用率；除上下文另有说明外，英文术语与中文表述具有同等效力，附件中的英文表述按同一原则解释。',
      '本合同所称“验收合格”，指向甲方指定的验收人员依第5条出具书面验收确认；沉默、逾期未提出异议或者系统处于试运行状态，均不构成验收合格，乙方亦不得据此主张付款条件已经成就。',
      '本合同所称“工作日”，指中华人民共和国法定工作日，不含法定节假日及双休日；涉及期限计算的，期限自次一工作日起算，期限届满日为非工作日的，顺延至其后的第一个工作日。',
    ],
    items: [
      '（一）交付批次：指附件一载明的批次编号与对应交付窗口，双方另有书面确认的，以书面确认为准。',
      '（二）缺陷：指设备或软件在功能、性能或安全方面不符合本合同及附件约定。',
    ],
    bullets: [
      '设备序列号、初始口令与出厂配置由乙方在交付时一并移交，并登记造册。',
      '本条定义适用于本合同正文与全部附件，附件另有约定的从其约定。',
    ],
    footnotes: [{ id: 1, at: 1 }],
  },
  {
    no: 2,
    title: '第2条 合同范围 / Scope',
    paras: [
      '乙方按照本合同及附件的约定，向甲方提供智能设备的供货、安装调试、系统集成、运维支持与全生命周期服务，并负责提供实现上述目的所必需的全部技术文件与管理配合。',
      '除本合同另有明确约定外，本合同项下服务由一次性交付与持续服务两部分构成；持续服务的期限、频次与响应要求以附件一服务级别协议为准，附件一未约定的事项适用合同正文。',
      '甲方有权就本合同项下服务的履行情况提出书面异议，乙方应当在收到异议之日起十日内书面答复并说明后续处理措施；逾期未答复的，甲方有权按照第12条主张违约责任。',
      '未经甲方书面同意，乙方不得将本合同项下的主要义务转由第三方履行；经同意分包的，乙方仍就分包部分向甲方承担全部责任，分包协议的内容不得对抗甲方。',
    ],
    items: [
      '（一）超出本合同范围的需求，双方应当另行签署书面变更文件，明确价款、工期与验收标准。',
      '（二）乙方提供的替代方案，其性能指标不得低于附件约定，且不得增加甲方的使用与维护成本。',
    ],
    bullets: [
      '本合同的构成文件包括正文、附件、双方签署的变更文件与书面确认件。',
    ],
    comments: [
      { id: 10, at: 1, anchor: '一次性交付与持续服务两部分构成', text: '外部提示：本条与附件一服务期的衔接需业务确认，不对应具体风险项。' },
    ],
  },
  {
    no: 3,
    title: '第3条 设备清单与交付计划 / Equipment and Delivery',
    paras: [
      '本条所列设备的名称、型号、数量与交付批次以下表为准，乙方应当按照载明的批次顺序交付，不得擅自变更交付顺序，也不得以采购困难为由减少供货范围。',
      '交付地点为甲方指定地点；乙方负责卸货、搬运与就位，并承担交付过程中因乙方原因造成的损坏与灭失责任，交付完毕前设备毁损灭失的风险由乙方承担。',
      '乙方应当在每一批次交付前三个工作日向甲方提交发货通知，载明设备清单、预计到场时间与随货单证清单；未按期通知导致甲方无法接货的，交付期限相应顺延。',
      '设备运抵甲方指定地点后，双方应当共同清点数量与外观并签署交接单；交接单仅证明数量与外观，不免除乙方依本合同承担的质量保证责任与迟延交付责任。',
    ],
    items: [
      '（一）因甲方场地、仓储条件或第三方原因导致交付延误的，乙方应当在两个工作日内书面告知并提供相应证明。',
      '（二）交付批次中部分设备经检验不合格的，乙方应当在五日内完成更换或补足，并承担由此产生的运输、拆装与停工费用。',
    ],
    bullets: [
      '包装应当符合运输与仓储要求，包装箱内应当附有装箱清单、随机资料与保修凭证。',
    ],
    table: {
      header: ['序号', '设备名称', '型号', '数量', '交付批次'],
      widths: [800, 2800, 2200, 1000, 2272],
      rows: [
        ['1', '边缘采集网关', 'EG-200', '4', '第一批'],
        ['2', '机架式服务器', 'SR-420', '6', '第一批'],
        ['3', '智能巡检终端', 'MT-110', '12', '第二批'],
        ['4', '温湿度传感器', 'TH-08', '40', '第二批'],
        ['5', '工业交换机', 'IS-24', '8', '第三批'],
        ['6', '数据采集模块', 'DA-16', '10', '第三批'],
        ['7', '机柜及配套线缆', 'RK-100', '7', '第三批'],
        ['8', '备品备件包', 'SP-KIT', '2', '第三批'],
      ],
      cellRevisions: [
        { row: 2, column: 4, inserted: '（含安装与联调）' },
      ],
    },
  },
  {
    no: 4,
    title: '第4条 价款与支付 / Price and Payment',
    paras: [
      '本合同项下设备与服务价款为人民币玖佰捌拾陆万元整（￥9,860,000.00），为含税总价，包含设备货款、运输、安装、调试、培训及保修期内的全部费用，除双方另有书面约定外不得另行计取。',
      '本合同项下价款的支付安排由本条约定，乙方应当在甲方完成相应交付与查验手续后按照下述节点请求付款：合同签署后三十日内支付全款。',
      '乙方应当在每批次设备完成交付并经初步查验合格后十个工作日内提交付款申请，甲方在收到合规发票及完整付款资料后三十日内支付相应批次价款，并按第13条处理逾期责任。',
      '因乙方原因导致发票不合规、被税务机关认定为异常凭证的，甲方有权暂缓支付相应款项且不构成逾期付款；乙方补齐合规票据后，甲方应当自补齐之日起按前款期限支付。',
    ],
    items: [
      '（一）质保金为合同价款的百分之五，于质保期届满且无未决索赔时三十日内无息支付。',
      '（二）乙方账户信息变更的，应当提前十个工作日书面通知并提供加盖公章的变更函件，否则由此造成的损失由乙方承担。',
    ],
    bullets: [
      '甲方以银行转账方式付款的，款项到达乙方指定账户之日视为付款完成。',
    ],
    footnotes: [{ id: 2, at: 0 }],
    comments: [
      { id: 0, at: 0, anchor: '为含税总价', text: '总价口径已核对，但建议在附件中拆分明细，便于按批次验收分摊价款。' },
      { id: 1, at: 0, anchor: '包含设备货款、运输、安装、调试、培训及保修期内的全部费用', text: '请确认保修期年限与备件更换价格是否确已包含在总价之中。' },
      { id: 2, at: 1, anchor: '合同签署后三十日内支付全款。', text: '付款节点早于交付与验收，与本所标准条款不一致，建议后移。' },
      { id: 3, at: 2, anchor: '十个工作日内提交付款申请', text: '付款申请的时限与触发条件需要与验收结论挂钩。' },
      { id: 4, at: 3, anchor: '暂缓支付相应款项', text: '建议明确暂缓支付的期限上限与解除条件。' },
      { id: 5, at: 4, anchor: '百分之五', text: '质保金比例可谈，但需与整体价款谈判空间一并考虑。' },
    ],
    revision: { type: 'replace', at: 1, target: '合同签署后三十日内支付全款。', inserted: '尾款在书面验收通过、收到合规发票后支付。' },
  },
  {
    no: 5,
    title: '第5条 验收 / Acceptance',
    paras: [
      '甲方应当自设备交付之日起十日内组织验收，并可以要求乙方提供必要的测试环境、测试数据与技术支持；乙方应当配合并保证验收条件具备，验收费用由乙方承担。',
      '甲方应当在设备交付并具备测试条件后组织验收，乙方应当配合提供必要的测试环境与数据，验收结论按照下列标准确定：软件交付后五个工作日内未提出异议的，视为验收合格。',
      '验收不合格的，乙方应当在甲方指定的合理期限内完成整改并重新提交验收；重新验收不免除乙方的违约责任，连续两次验收不合格的，甲方有权解除本合同。',
      '涉及生产环境上线的项目，乙方应当提交完整的测试报告与安全评估结论，经甲方采购及信息安全负责人书面确认后方可完成验收，未经确认擅自上线的责任由乙方承担。',
    ],
    items: [
      '（一）验收标准以附件二交付里程碑与考核表为准，未列入的以行业通行标准及本合同目的为准。',
      '（二）甲方逾期未完成验收的，视为乙方交付符合约定，但甲方仍应当在发现缺陷后合理期限内通知乙方。',
    ],
    bullets: [
      '验收确认应当以书面形式作出并由双方授权代表签署，口头确认不作为验收依据。',
    ],
    revision: { type: 'replace', at: 1, target: '软件交付后五个工作日内未提出异议的，视为验收合格。', inserted: '涉及生产环境上线的项目，供应商应提交测试报告，由采购及信息安全负责人书面确认后完成验收。' },
  },
  {
    no: 6,
    title: '第6条 实施与部署 / Implementation',
    paras: [
      '乙方应当指派具备相应经验的项目经理与实施工程师负责本合同项下的部署工作，并在开工前向甲方提交项目实施计划、实施人员名单与进场安排，经甲方确认后执行。',
      '实施过程应当在甲方指定的测试环境先行完成，验证通过后方可进入生产环境；未经甲方书面同意不得在生产环境直接部署，因部署方案缺陷导致的问题由乙方负责整改。',
      '乙方应当自行承担实施过程中所需的工具、许可与差旅费用，除本合同另有约定外不再另行计取；甲方提供的场地、电源与网络条件不构成乙方的免责事由。',
      '因乙方实施原因造成甲方业务中断的，乙方应当立即处置并按附件一服务级别协议承担相应责任，同时向甲方提交中断时长、影响范围与整改措施的书面报告。',
    ],
    items: [
      '（一）实施期间的临时停机应当提前三个工作日提出书面申请，说明影响范围、回滚方案与恢复时间。',
      '（二）乙方应当在部署完成后出具部署记录、配置清单与回滚脚本，并作为验收资料一并提交。',
    ],
    bullets: [
      '实施所形成的过程文档，其知识产权归属依第10条处理。',
    ],
  },
  {
    no: 7,
    title: '第7条 培训与知识转移 / Training',
    paras: [
      '乙方应当为甲方提供不少于两轮的操作与运维培训，地点由甲方指定，课时、教材与讲师资质由双方在实施计划中确认，培训对象由甲方在开课前十个工作日书面提出。',
      '培训应当覆盖设备的日常操作、常见故障处置、巡检要点与工单处理流程，并提供可重复使用的操作手册与视频录像，教材以中文提供并同时提供可编辑的源文件。',
      '甲方指定的运维人员应当参加培训并通过考核；因人员变动需要重复培训的，乙方应当在合理期限内再次提供，费用由乙方承担，甲方人员变动不构成免除义务的理由。',
      '乙方应当在质保期届满前完成一次完整的知识转移，包括系统架构说明、账号与密钥交接、第三方联系清单与应急预案，并保证移交后的技术咨询在三个月内持续可用。',
    ],
    items: [
      '（一）培训签到、考核记录与教材交付清单应当作为验收资料的一部分。',
      '（二）甲方有权对培训效果提出书面意见，乙方应当在十日内补充安排。',
    ],
    bullets: [
      '培训期间产生的差旅与食宿费用已包含在合同价款之中。',
    ],
  },
  {
    no: 8,
    title: '第8条 保密 / Confidentiality',
    paras: [
      '双方应当对履约过程中知悉的对方信息承担保密义务，保密义务的范围、期限与例外按照下列约定确定：双方对履约过程中获取的全部信息永久保密。',
      '前款约定不影响接收方依法律法规或者有权机关要求披露的义务，但接收方应当在法律允许的范围内及时通知披露方，并将披露范围限于被要求的部分。',
      '保密信息不包括接收方在披露前已经合法知悉、已进入公有领域或者独立开发形成的信息；接收方对此应当留存相应证明，无法留存的由接收方承担举证不能的后果。',
      '双方应当将保密义务延伸至各自的员工、分包商与顾问，并促使其承担不低于本条约定的保密义务；接收方的分包商违反保密义务的，视为接收方自身违约。',
    ],
    items: [
      '（一）保密期限届满或者合同终止的，接收方应当按对方要求返还或者销毁保密信息，但法律要求留存的除外。',
      '（二）因接收方违约披露保密信息给对方造成损失的，接收方应当承担相应赔偿责任。',
    ],
    bullets: [
      '涉及个人信息处理的保密信息，接收方应当同时遵守第9条及适用的个人信息保护规定。',
    ],
    comments: [
      { id: 8, at: 2, anchor: '已进入公有领域', text: '建议明确公有领域的判定标准与举证责任归属。' },
      { id: 9, at: 4, anchor: '返还或者销毁', text: '销毁应当出具书面销毁确认并由双方签署。' },
    ],
    revision: { type: 'replace', at: 0, target: '双方对履约过程中获取的全部信息永久保密。', inserted: '区分商业秘密和其他保密信息，分别约定保密期限。' },
  },
  {
    no: 9,
    title: '第9条 数据安全与个人信息保护（含数据本地化存储、跨境传输限制、安全事件分级通报、年度审计配合义务与责任承担）/ Data Protection',
    paras: [
      '乙方在提供服务过程中仅得为履行本合同之目的处理甲方数据，不得超出该目的使用、出售或者向任何第三方提供，亦不得将甲方数据用于其自身的经营分析或者对外宣传。',
      '涉及甲方业务数据的存储应当限定在甲方指定的境内机房，未经甲方书面同意不得将数据传输、存储或处理至境外；甲方另有书面要求的，按其指定的区域与机房执行。',
      '发生或者可能发生数据泄露、篡改、丢失的，乙方应当在二十四小时内书面通知甲方，并按甲方要求配合处置、调查与整改；逾期未通知导致损失扩大的，对扩大部分承担责任。',
      '乙方应当接受甲方每年不超过一次的合规审计，配合提供权限管理记录、访问日志与漏洞修复证据；审计发现的问题，乙方应当在甲方指定的期限内整改并书面回复。',
    ],
    items: [
      '（一）乙方委托第三方处理甲方数据的，应当事先取得甲方书面同意，并使该第三方承担不低于本条约定的义务。',
      '（二）合同终止后，乙方应当在三十日内删除或者匿名化全部甲方数据，并出具书面处理情况说明。',
    ],
    bullets: [
      '本条所称数据包括甲方业务数据、日志数据与因服务产生的派生数据。',
    ],
  },
  {
    no: 10,
    title: '第10条 知识产权 / Intellectual Property',
    paras: [
      '甲方在本合同签订前已经拥有的软件、硬件、文档与数据，其知识产权仍归甲方或者相应权利人所有，乙方因履行本合同而接触上述资料不产生任何权利转移。',
      '乙方为履行本合同专门开发并交付给甲方的定制软件、配置脚本与文档，其知识产权归甲方所有，乙方保留其既有通用技术的权利，但不得以此为由限制甲方自主使用。',
      '乙方保证交付成果不侵犯任何第三方的知识产权；因交付成果引发第三方主张的，乙方应当负责处理并承担全部责任，甲方因此产生的合理费用由乙方赔偿。',
      '乙方使用的开源组件应当遵守其许可证要求，并在交付时向甲方提供完整的开源清单与许可证文本；含有限制性许可证的组件，乙方应当在交付前书面提示甲方。',
    ],
    items: [
      '（一）乙方应当促使其人员与分包商就交付成果向甲方作出相应的权利转让或授权。',
      '（二）甲方对乙方通用技术的使用，不受本条所有权归属条款的限制。',
    ],
    bullets: [
      '甲方对交付成果享有为自身业务目的而修改、复制、委托第三方运维的权利。',
    ],
  },
  {
    no: 11,
    title: '第11条 保证与承诺 / Representations',
    paras: [
      '乙方保证其具备签订与履行本合同所需的全部资质、许可与授权，且签署本合同已获得内部有效批准，本合同对其构成合法、有效且可执行的义务。',
      '乙方保证交付设备为全新且未使用的合格产品，其所有权完整，不存在抵押、留置或者其他权利负担，亦不以融资租赁、售后回租等方式设定权利负担。',
      '乙方保证其提供的软件不存在已知的、会导致系统无法按约定运行的重大缺陷，并已通过必要的测试与安全评估，交付时应当一并提供测试报告。',
      '双方互相保证在签署与履行本合同过程中所作的陈述与提供的信息真实、准确、完整，且不存在重大遗漏；任何一方违反本款约定的，对方有权解除本合同并要求赔偿。',
    ],
    items: [
      '（一）任何一方违反本条约定并给对方造成损失的，应当承担赔偿责任。',
      '（二）本条保证不因甲方已知悉相关情形而被排除。',
    ],
    bullets: [
      '本条约定与第13条责任限制并列适用，但故意或重大过失情形除外。',
    ],
  },
  {
    no: 12,
    title: '第12条 违约责任 / Liability',
    paras: [
      '任何一方不履行或者不适当履行本合同义务，给对方造成损失的，应当承担继续履行、采取补救措施与赔偿损失等违约责任，对方有权要求其实际履行。',
      '乙方逾期交付的，每逾期一日应当按照合同价款的万分之五向甲方支付违约金；逾期超过三十日的，甲方有权解除本合同并要求乙方赔偿因此产生的全部损失。',
      '乙方交付的设备不符合约定质量标准的，应当负责修理、更换或者退货，并承担由此产生的合理费用；同一缺陷在质保期内发生两次以上的，甲方有权要求更换整机。',
      '一方违反第8条保密义务的，应当承担守约方因此遭受的全部损失，包括但不限于调查费、律师费与诉讼费用；构成犯罪的，依法承担刑事责任。',
    ],
    items: [
      '（一）违约金不足以弥补对方实际损失的，违约方应当就差额部分继续赔偿。',
      '（二）守约方主张违约责任应当提供相应的证据材料。',
    ],
    bullets: [
      '甲方逾期付款的，按照同期全国银行间同业拆借中心公布的贷款市场报价利率计算资金占用损失。',
    ],
  },
  {
    no: 13,
    title: '第13条 责任限制 / Limitation of Liability',
    paras: [
      '除本条第2款另有约定外，任何一方在本合同项下的累计赔偿责任，以甲方在违约发生前十二个月内已经支付的合同价款为限；本款不限制前款排除情形的适用。',
      '因故意或者重大过失、人身伤害、侵犯第三方知识产权、违反保密义务或者违反数据保护义务导致的损失，不受前款限额限制，对方可以主张全部实际损失。',
      '任何一方均不对间接损失、利润损失、商誉损失或者数据损失承担责任，但前款情形除外；本款所称间接损失包括对方停工、转售与替代采购所发生的费用。',
      '本条责任限制不因本合同被认定为无效或者被撤销而受影响，亦不因甲方未行使或者迟延行使任何权利而被视为放弃相应的抗辩，该条亦不因双方另有口头约定而被排除。',
    ],
    items: [
      '（一）双方确认本合同价款已反映本条责任限制所对应的风险分配。',
      '（二）一方主张适用本条限制的，应当举证证明损失属于前款排除情形之外。',
    ],
    bullets: [
      '本条不限制任一方寻求禁令救济或者知识产权保护的权利。',
    ],
  },
  {
    no: 14,
    title: '第14条 合同期限与终止 / Term and Termination',
    paras: [
      '本合同自双方法定代表人或者授权代表签字并加盖公章之日起生效，有效期为三十六个月；期满前任何一方未提出书面异议的，本合同按原条件继续履行。',
      '服务期届满前三十日，双方应当就续期事宜进行书面确认；未书面确认的，本合同于服务期届满之日终止，届满前已发生但未结算的费用仍应当结清。',
      '一方发生重大违约且在收到书面催告后十五日内未予纠正的，另一方有权解除本合同并要求赔偿损失；催告应当说明违约事实、依据条款与纠正期限。',
      '本合同解除或者终止后，乙方的质保与服务支持义务在第14条约定范围内继续有效，尚未完成的交付与培训事项不因合同解除而免除，双方应当另行确认交接清单。',
    ],
    items: [
      '（一）因不可抗力导致合同目的无法实现的，任何一方均有权解除合同并互不承担违约责任。',
      '（二）解除通知自送达对方之日起生效，双方应当配合完成交接。',
    ],
    bullets: [
      '保密、数据保护与责任限制条款在本合同终止后继续有效。',
    ],
  },
  {
    no: 15,
    title: '第15条 争议解决 / Dispute Resolution',
    paras: [
      '本合同的订立、效力、解释、履行与争议解决均适用中华人民共和国法律；本条不排除甲方住所地法院的管辖，亦不影响双方通过谈判解决争议的权利。',
      '因本合同发生的争议，双方应当先行友好协商；协商不成的，任何一方均可以向甲方所在地有管辖权的人民法院提起诉讼，诉讼期间本合同继续履行。',
      '争议解决期间，除争议事项外，双方仍应当继续履行本合同的其他约定，任何一方不得以争议尚未解决为由单方中止履行或者拒绝配合验收。',
      '本合同的变更、补充应当采用书面形式，并经双方授权代表签署后生效；仅通过邮件、即时通讯作出的单方意思表示不构成对本条的修改。',
    ],
    items: [
      '（一）双方确认本合同及其附件构成完整协议，取代此前就同一事项达成的一切口头或书面约定。',
      '（二）本合同部分条款被认定无效的，不影响其余条款的效力。',
    ],
    bullets: [
      '争议解决方式经双方协商一致的，可以书面变更为仲裁。',
    ],
  },
  {
    no: 16,
    title: '第16条 通知 / Notices',
    paras: [
      '本合同项下的通知应当以书面形式作出，并通过专人递送、快递或者双方确认的电子方式送达；仅以口头方式作出的通知不发生本条项下的效力。',
      '通知自专人递送之日、快递签收之日或者电子方式发送之日的次一工作日起生效；因接收方原因导致退回或者拒收的，自退回之日起视为送达。',
      '一方变更通知地址或者联系方式的，应当提前五个工作日书面通知对方；未通知的，原地址仍视为有效送达地址，由此产生的后果由变更方承担。',
      '涉及解除、索赔与价款调整的通知，应当同时抄送双方项目负责人；仅向项目负责人送达而未向合同首部地址送达的，不发生前款送达效力。',
    ],
    items: [
      '（一）电子方式通知的发送记录与系统回执，视为送达凭证。',
      '（二）双方确认在合同首部载明的联系人为有效通知接收人。',
    ],
    bullets: [
      '本合同首部记载的联系信息与乙方开票信息应保持一致。',
    ],
  },
  {
    no: 17,
    title: '第17条 其他约定 / Miscellaneous',
    paras: [
      '本合同正本一式肆份，甲乙双方各执贰份，具有同等法律效力；附件与本合同正本具有同等效力，双方签署的变更文件亦为本合同的组成部分。',
      '本合同的附件包括附件一服务级别协议、附件二交付里程碑与考核表，以及双方签署的变更文件；附件与正文不一致的，以正文为准，除非正文明确指向该附件。',
      '未经对方书面同意，任何一方不得将其在本合同项下的权利义务全部或者部分转让给第三方，但甲方指定其集团公司使用的除外，转让后受让方应当书面加入本合同。',
      '本合同附件与正文不一致的，以正文为准；正文与投标文件不一致的，以双方签署的澄清文件为准，未签署的澄清记录不产生变更效力。',
    ],
    items: [
      '（一）双方指定的联络人及其联系方式，作为本合同首部内容确定。',
      '（二）双方确认本合同条款已经过充分协商，并理解其法律后果。',
    ],
    bullets: [
      '本合同扫描件与原件具有同等效力。',
    ],
    revision: { type: 'delete', at: 0, target: '一式肆份，甲乙双方各执贰份，' },
  },
]

const ATTACHMENTS = [
  {
    title: '附件一 服务级别协议（SLA）',
    intro: [
      '本附件约定持续服务的服务级别、可用率计算方式、故障分级与响应时限，是第4条、第6条与第12条的组成部分。',
      '除本附件另有明确约定外，本附件未涉及的事项适用合同正文的相关约定。',
    ],
    table: {
      header: ['服务项', '指标', '目标值', '未达标处理'],
      widths: [2600, 2200, 1800, 2472],
      rows: [
        ['平台可用率', '月度可用率', '不低于 99.9%', '按停机时长扣减服务费'],
        ['数据采集成功率', '日采集成功率', '不低于 99.8%', '补采并出具原因报告'],
        ['工单响应', '一级故障响应', '15 分钟内响应', '按合同价款万分之三扣减'],
        ['工单响应', '二级故障响应', '60 分钟内响应', '按合同价款万分之二扣减'],
        ['工单响应', '三级故障响应', '4 小时内响应', '书面说明并纳入月度考核'],
        ['数据备份', '备份成功率', '不低于 99.5%', '恢复演练并追责'],
        ['安全漏洞修复', '高危漏洞', '7 日内完成修复', '暂停相关服务并报告'],
        ['安全漏洞修复', '中危漏洞', '30 日内完成修复', '纳入季度复盘'],
        ['版本升级', '计划内升级窗口', '每月一次', '改期并顺延服务期'],
        ['版本升级', '紧急安全升级', '24 小时内', '事后五个工作日内报告'],
        ['巡检服务', '常规巡检频次', '每季度一次', '补做并出具报告'],
        ['巡检服务', '重大活动保障', '按需驻场', '承担全部驻场费用'],
        ['备件供应', '常用备件到位', '48 小时内', '承担临时替代成本'],
        ['备件供应', '专用备件到位', '15 日内', '提供同等级替代方案'],
        ['数据导出', '全量导出时长', '4 小时内', '顺延并书面说明'],
        ['权限审计', '季度权限复核', '每季度一次', '限期整改并复核'],
        ['日志留存', '操作日志留存', '不少于 12 个月', '补齐并说明缺口'],
        ['接口调用', '接口成功率', '不低于 99.6%', '按比例折减服务费'],
        ['接口调用', '接口并发能力', '不低于 200 QPS', '扩容并补偿服务期'],
        ['通知送达', '重大事件通知', '24 小时内', '书面致歉并纳入考核'],
        ['文档更新', '运维文档更新', '每半年一次', '补交并支付服务费 1%'],
        ['培训复训', '关键岗位复训', '每年一次', '承担全部复训费用'],
        ['退出交接', '退出期支持', '不少于 60 日', '按延长期限结算'],
        ['可用率解除机制', '连续两个月未达标', '解除附件一', '月度可用率不低于 99.95%，连续两个月未达标的，甲方有权解除附件一。'],
      ],
    },
    after: [
      '可用率按自然月统计，计划内维护窗口不计入不可用时长；超出维护窗口的应当提前三个工作日书面通知甲方。',
      '服务费按照季度结算，乙方应当在季度结束后的十五日内提交服务报告与结算单据。',
    ],
    footnotes: [{ id: 3, at: 0 }],
    cellComments: [
      { row: 2, column: 2, id: 6, anchor: '15 分钟内响应', text: '一级故障的响应时限需要与附件一的扣减规则对应。' },
      { row: 4, column: 2, id: 7, anchor: '4 小时内响应', text: '三级故障的响应时限与考核方式需要与附件二节点一致。' },
    ],
    cellRevisions: [
      {
        row: 23,
        column: 3,
        type: 'replace',
        target: '月度可用率不低于 99.95%，连续两个月未达标的，甲方有权解除附件一。',
        inserted: '月度可用率不低于 99.99%，连续两个月未达标的，甲方有权解除附件一。',
      },
    ],
  },
  {
    title: '附件二 交付里程碑与考核表',
    intro: [
      '本附件用于确定交付节奏与阶段性考核结果，是第5条验收与第7条培训的依据。',
      '里程碑因甲方场地或审批原因顺延的，双方应当书面确认顺延后的时间节点。',
    ],
    table: {
      header: ['里程碑', '交付物', '时间节点', '考核方式'],
      widths: [2400, 2400, 1800, 2472],
      rows: [
        ['方案确认', '实施方案与排期表', '合同生效后 15 日内', '甲方书面确认'],
        ['到货验收', '设备清单与交接单', '第一批到货后 5 日内', '双方清点签署'],
        ['安装完成', '部署记录与配置清单', '第二批到货后 20 日内', '现场核验加测试报告'],
        ['联调通过', '联调报告与缺陷清单', '第二批到货后 30 日内', '连续稳定运行 7 日'],
        ['培训完成', '签到表与考核记录', '安装完成后 15 日内', '考核成绩不低于 80 分'],
        ['终验通过', '验收报告与资产清单', '全部批次到货后 45 日内', '按第5条执行'],
      ],
    },
    after: [
      '本附件所列考核方式不替代合同正文约定的验收标准，两者不一致的以正文为准。',
      '因乙方原因导致里程碑逾期的，适用第12条违约责任的相关约定。',
    ],
    comments: [
      { id: 11, at: 0, anchor: null, text: '外部提示：本附件的考核口径需业务确认，不对应具体风险项。' },
    ],
  },
]

const SIGNATURE = {
  title: '签署页',
  lines: [
    '甲方（盖章）：海泽数字（示例）',
    '授权代表（签字）：',
    '职务：',
    '日期：2026年12月14日',
    '乙方（盖章）：智能装备（示例）',
    '授权代表（签字）：',
    '职务：',
    '日期：2026年12月14日',
  ],
}

const FOOTNOTES = [
  { id: 1, text: '脚注一：本合同所称交付批次以双方书面确认的排期为准。' },
  { id: 2, text: '脚注二：本合同所列价款为含税总价，税率变化时双方按法律另行协商调整。' },
  { id: 3, text: '脚注三：附件一所列指标以自然月为统计周期，不含双方书面确认的计划内维护窗口。' },
]

/** 条款的扁平段落序列：正文段在前，编号子项居中，项目符号在后。 */
function flatBlocks(clause) {
  return [
    ...clause.paras.map(text => ({ kind: 'para', text })),
    ...(clause.items ?? []).map(text => ({ kind: 'item', text })),
    ...(clause.bullets ?? []).map(text => ({ kind: 'bullet', text })),
  ]
}

export function longDocumentModel() {
  return {
    meta: {
      contractName: '智能设备采购与全生命周期服务合同',
      contractNo: 'DSH-2026-SYNTH-015',
      partyA: '海泽数字（示例）',
      partyB: '智能装备（示例）',
      signDate: '2026年12月14日',
      author: REVIEW_AUTHOR,
      reviewDate: REVIEW_DATE,
      revisionDate: REVISION_DATE,
    },
    clauses: CLAUSES,
    attachments: ATTACHMENTS,
    signature: SIGNATURE,
    footnotes: FOOTNOTES,
    targets: { ...LONG_TARGETS },
  }
}

// ---------- 正文渲染 ----------

let revisionCounter = 100
function nextRevisionId() {
  revisionCounter += 1
  return revisionCounter
}

function findAnchor(text, anchor) {
  const index = text.indexOf(anchor)
  if (index < 0) throw new Error(`anchor not found: ${anchor.slice(0, 16)}`)
  return { start: index, end: index + anchor.length }
}

/**
 * 渲染段落：按批注锚点与修订区间切分文本后逐段输出 run。
 * comments: [{ id, anchor }]，anchor 为 null 表示点批注（只有 commentReference）。
 * revision: { type: 'replace' | 'delete' | 'insert', target, inserted? }
 */
function renderParagraph(text, { comments = [], revision = null, footnoteIds = [] } = {}) {
  const ranges = comments.filter(comment => comment.anchor)
    .map(comment => ({ ...comment, ...findAnchor(text, comment.anchor) }))
  let revisionRange = null
  let prefix = ''
  if (revision && revision.type === 'insert') {
    prefix = `<w:ins w:id="${nextRevisionId()}" w:author="${REVIEW_AUTHOR}" w:date="${REVISION_DATE}">`
      + `<w:r><w:t xml:space="preserve">${escapeXml(revision.inserted ?? '')}</w:t></w:r></w:ins>`
  } else if (revision) {
    revisionRange = { ...findAnchor(text, revision.target), type: revision.type, inserted: revision.inserted ?? '' }
  }
  const points = new Set([0, text.length])
  for (const range of ranges) { points.add(range.start); points.add(range.end) }
  if (revisionRange) { points.add(revisionRange.start); points.add(revisionRange.end) }
  const sorted = [...points].sort((left, right) => left - right)
  const output = []
  for (let index = 0; index < sorted.length - 1; index += 1) {
    const start = sorted[index]
    const end = sorted[index + 1]
    if (end <= start) continue
    const opening = ranges.filter(range => range.start === start)
      .map(range => `<w:commentRangeStart w:id="${range.id}"/>`).join('')
    const closing = ranges.filter(range => range.end === end)
      .map(range => `<w:commentRangeEnd w:id="${range.id}"/>`).join('')
    const inside = ranges.filter(range => range.start <= start && range.end >= end)
    const inRevision = revisionRange && revisionRange.start <= start && revisionRange.end >= end
    let body = textRun(text.slice(start, end))
    if (inRevision) {
      body = `<w:del w:id="${nextRevisionId()}" w:author="${REVIEW_AUTHOR}" w:date="${REVISION_DATE}">`
        + `<w:r><w:delText xml:space="preserve">${escapeXml(text.slice(start, end))}</w:delText></w:r></w:del>`
      if (revisionRange.inserted) {
        body += `<w:ins w:id="${nextRevisionId()}" w:author="${REVIEW_AUTHOR}" w:date="${REVISION_DATE}">`
          + `<w:r><w:t xml:space="preserve">${escapeXml(revisionRange.inserted)}</w:t></w:r></w:ins>`
      }
    }
    const references = inside.map(item =>
      `<w:r><w:rPr><w:rStyle w:val="CommentReference"/></w:rPr><w:commentReference w:id="${item.id}"/></w:r>`).join('')
    output.push(opening + body + closing + references)
  }
  const pointComments = comments.filter(comment => !comment.anchor).map(comment =>
    `<w:commentRangeStart w:id="${comment.id}"/><w:commentRangeEnd w:id="${comment.id}"/>`
    + `<w:r><w:rPr><w:rStyle w:val="CommentReference"/></w:rPr><w:commentReference w:id="${comment.id}"/></w:r>`).join('')
  const notes = footnoteIds.map(id =>
    `<w:r><w:rPr><w:rStyle w:val="FootnoteReference"/></w:rPr><w:footnoteReference w:id="${id}"/></w:r>`).join('')
  return `<w:p><w:pPr><w:ind w:firstLine="480"/></w:pPr>${prefix}${output.join('')}${notes}${pointComments}</w:p>`
}

function clauseBlocks(clause, { withComments, withRevisions }) {
  const blocks = []
  blocks.push(paragraphXml(clause.title, { style: 'Heading2' }))
  const flat = flatBlocks(clause)
  const revision = withRevisions ? clause.revision : null
  flat.forEach((block, index) => {
    const comments = withComments ? (clause.comments ?? []).filter(comment => comment.at === index) : []
    const footnoteIds = (clause.footnotes ?? []).filter(note => note.at === index).map(note => note.id)
    if (block.kind === 'bullet') {
      blocks.push(paragraphXml(block.text, { style: 'ListParagraph' }))
      return
    }
    const isRevisionTarget = revision && revision.at === index
    blocks.push(renderParagraph(block.text, {
      comments,
      footnoteIds,
      revision: isRevisionTarget
        ? (revision.type === 'delete'
          ? { type: 'delete', target: revision.target }
          : { type: 'replace', target: revision.target, inserted: revision.inserted })
        : null,
    }))
  })
  return blocks
}

function tableXmlWithComments(table, { withComments, withRevisions, cellComments: externalComments, cellRevisions: externalRevisions }) {
  const cellComments = withComments ? (externalComments ?? table.cellComments ?? []) : []
  const cellRevisions = withRevisions ? (externalRevisions ?? table.cellRevisions ?? []) : []
  const grid = table.widths.map(width => `<w:gridCol w:w="${width}"/>`).join('')
  const headerRow = table.header
    ? `<w:tr><w:trPr><w:tblHeader/><w:cantSplit/></w:trPr>${table.header.map((cell, cellIndex) =>
      `<w:tc><w:tcPr><w:tcW w:w="${table.widths[cellIndex] ?? 2000}" w:type="dxa"/></w:tcPr>`
      + `${paragraphXml(cell, { style: 'TableHeaderText' })}</w:tc>`).join('')}</w:tr>`
    : ''
  const rows = table.rows.map((row, rowIndex) => {
    const cells = row.map((cell, cellIndex) => {
      const width = table.widths[cellIndex] ?? 2000
      const comment = cellComments.find(item => item.row === rowIndex && item.column === cellIndex)
      const revision = cellRevisions.find(item => item.row === rowIndex && item.column === cellIndex)
      let content
      if (revision && revision.type === 'replace') {
        content = renderParagraph(cell, { revision: { type: 'replace', target: revision.target, inserted: revision.inserted } })
      } else if (revision) {
        content = renderParagraph(cell, { revision: { type: 'insert', inserted: revision.inserted } })
      } else if (comment) {
        content = renderParagraph(cell, { comments: [{ id: comment.id, anchor: comment.anchor }] })
      } else {
        content = paragraphXml(cell)
      }
      return `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/></w:tcPr>${content}</w:tc>`
    }).join('')
    const rowProps = '<w:trPr><w:cantSplit/></w:trPr>'
    return `<w:tr>${rowProps}${cells}</w:tr>`
  }).join('')
  return '<w:tbl><w:tblPr><w:tblStyle w:val="TableGrid"/><w:tblW w:w="0" w:type="auto"/>'
    + '<w:tblLook w:val="04A0" w:firstRow="1" w:lastRow="0" w:firstColumn="1" w:lastColumn="0" w:noHBand="0" w:noVBand="1"/>'
    + `</w:tblPr><w:tblGrid>${grid}</w:tblGrid>${headerRow}${rows}</w:tbl>`
}

function buildDocumentBody(model, { withComments, withRevisions }) {
  // 修订 id 必须逐次构建一致，否则同一内容的产物字节会漂移。
  revisionCounter = 100
  const blocks = []
  blocks.push(paragraphXml(model.meta.contractName, { style: 'Title' }))
  blocks.push(paragraphXml(`合同编号：${model.meta.contractNo}`, { style: 'Subtitle' }))
  blocks.push(paragraphXml(`甲方：${model.meta.partyA}　　乙方：${model.meta.partyB}`))
  blocks.push(paragraphXml(`签署日期：${model.meta.signDate}`))
  blocks.push(paragraphXml('合成样张，仅用于验收。'))
  blocks.push(paragraphXml('目　录', { style: 'Heading1' }))
  for (const clause of model.clauses) blocks.push(paragraphXml(clause.title))
  for (const attachment of model.attachments) blocks.push(paragraphXml(attachment.title))
  blocks.push(paragraphXml(model.signature.title))

  for (const clause of model.clauses) {
    blocks.push('<w:p><w:r><w:br w:type="page"/></w:r></w:p>')
    blocks.push(...clauseBlocks(clause, { withComments, withRevisions }))
    if (clause.table) blocks.push(tableXmlWithComments(clause.table, { withComments, withRevisions }))
  }

  for (const attachment of model.attachments) {
    blocks.push('<w:p><w:r><w:br w:type="page"/></w:r></w:p>')
    blocks.push(paragraphXml(attachment.title, { style: 'Heading1' }))
    attachment.intro.forEach((text, index) => {
      const comments = withComments ? (attachment.comments ?? []).filter(item => item.at === index) : []
      const footnoteIds = (attachment.footnotes ?? []).filter(item => item.at === index).map(item => item.id)
      blocks.push(renderParagraph(text, { comments, footnoteIds }))
    })
    blocks.push(tableXmlWithComments(attachment.table, {
      withComments,
      withRevisions,
      cellComments: attachment.cellComments,
      cellRevisions: attachment.cellRevisions,
    }))
    for (const after of attachment.after) blocks.push(renderParagraph(after))
  }

  blocks.push('<w:p><w:r><w:br w:type="page"/></w:r></w:p>')
  blocks.push(paragraphXml(model.signature.title, { style: 'Heading1' }))
  for (const line of model.signature.lines) blocks.push(paragraphXml(line))
  return blocks.join('')
}

function documentXml(body, skeleton) {
  const head = skeleton.split('<w:body>')[0]
  const tail = skeleton.slice(skeleton.lastIndexOf('<w:sectPr'))
  const sect = tail.slice(0, tail.indexOf('</w:sectPr>') + '</w:sectPr>'.length)
  return `${head}<w:body>${body}${sect}</w:body></w:document>`
}

function allComments(model) {
  const list = []
  for (const clause of model.clauses) list.push(...(clause.comments ?? []))
  for (const attachment of model.attachments) {
    list.push(...(attachment.comments ?? []))
    for (const cell of attachment.cellComments ?? attachment.table.cellComments ?? []) {
      list.push({ id: cell.id, text: cell.text })
    }
  }
  return list
}

function commentsXml(model) {
  const body = allComments(model).map(comment =>
    `<w:comment w:id="${comment.id}" w:author="${REVIEW_AUTHOR}" w:date="${REVIEW_DATE}" w:initials="">`
    + '<w:p><w:pPr><w:pStyle w:val="CommentText"/></w:pPr>'
    + '<w:r><w:rPr><w:rStyle w:val="CommentReference"/></w:rPr><w:annotationRef/></w:r>'
    + `<w:r><w:t xml:space="preserve">${escapeXml(comment.text)}</w:t></w:r></w:p></w:comment>`).join('')
  return `<?xml version='1.0' encoding='UTF-8' standalone='yes'?>\n<w:comments ${W_NS}>${body}</w:comments>`
}

function footnotesXml() {
  const separator = '<w:footnote w:type="separator" w:id="-1"><w:p><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr><w:r><w:separator/></w:r></w:p></w:footnote>'
  const continuation = '<w:footnote w:type="continuationSeparator" w:id="0"><w:p><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr><w:r><w:continuationSeparator/></w:r></w:p></w:footnote>'
  const body = FOOTNOTES.map(note =>
    `<w:footnote w:id="${note.id}"><w:p><w:pPr><w:pStyle w:val="FootnoteText"/></w:pPr>`
    + '<w:r><w:rPr><w:rStyle w:val="FootnoteReference"/></w:rPr><w:footnoteRef/></w:r>'
    + `<w:r><w:t xml:space="preserve"> ${escapeXml(note.text)}</w:t></w:r></w:p></w:footnote>`).join('')
  return `<?xml version='1.0' encoding='UTF-8' standalone='yes'?>\n<w:footnotes ${W_NS}>${separator}${continuation}${body}</w:footnotes>`
}

const EXTRA_STYLES = [
  '<w:style w:type="character" w:styleId="CommentReference"><w:name w:val="annotation reference"/>'
  + '<w:basedOn w:val="DefaultParagraphFont"/><w:uiPriority w:val="99"/><w:semiHidden/><w:unhideWhenUsed/>'
  + '<w:rPr><w:sz w:val="16"/><w:szCs w:val="16"/></w:rPr></w:style>',
  '<w:style w:type="paragraph" w:styleId="CommentText"><w:name w:val="annotation text"/><w:basedOn w:val="Normal"/>'
  + '<w:uiPriority w:val="99"/><w:semiHidden/><w:unhideWhenUsed/><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr>'
  + '<w:rPr><w:sz w:val="20"/><w:szCs w:val="20"/></w:rPr></w:style>',
  '<w:style w:type="character" w:styleId="FootnoteReference"><w:name w:val="footnote reference"/>'
  + '<w:basedOn w:val="DefaultParagraphFont"/><w:uiPriority w:val="99"/><w:semiHidden/><w:unhideWhenUsed/>'
  + '<w:rPr><w:vertAlign w:val="superscript"/></w:rPr></w:style>',
  '<w:style w:type="paragraph" w:styleId="FootnoteText"><w:name w:val="footnote text"/><w:basedOn w:val="Normal"/>'
  + '<w:uiPriority w:val="99"/><w:semiHidden/><w:unhideWhenUsed/><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr>'
  + '<w:rPr><w:sz w:val="18"/><w:szCs w:val="18"/></w:rPr></w:style>',
  '<w:style w:type="paragraph" w:styleId="TableHeaderText"><w:name w:val="Table Header Text"/><w:basedOn w:val="Normal"/>'
  + '<w:qFormat/><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr>'
  + '<w:rPr><w:b/><w:sz w:val="20"/><w:szCs w:val="20"/></w:rPr></w:style>',
]

function stylesXml(base) {
  const missing = EXTRA_STYLES.filter(style => {
    const id = style.match(/w:styleId="([^"]+)"/u)[1]
    return !base.includes(`w:styleId="${id}"`)
  })
  if (missing.length === 0) return base
  return base.replace('</w:styles>', `${missing.join('')}</w:styles>`)
}

function settingsXml(base) {
  if (base.includes('<w:footnotePr>')) return base
  return base.replace('<w:defaultTabStop w:val="720"/>',
    '<w:defaultTabStop w:val="720"/><w:footnotePr><w:footnote w:id="-1"/><w:footnote w:id="0"/></w:footnotePr>')
}

function contentTypesXml(base, { withComments }) {
  let xml = base
  if (withComments && !xml.includes('/word/comments.xml')) {
    xml = xml.replace('</Types>',
      '<Override PartName="/word/comments.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.comments+xml"/></Types>')
  }
  if (!xml.includes('/word/footnotes.xml')) {
    xml = xml.replace('</Types>',
      '<Override PartName="/word/footnotes.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footnotes+xml"/></Types>')
  }
  return xml
}

function documentRelsXml(base, { withComments }) {
  let xml = base
  if (withComments && !xml.includes('comments.xml')) {
    xml = xml.replace('</Relationships>',
      '<Relationship Id="rId100" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments" Target="comments.xml"/></Relationships>')
  }
  if (!xml.includes('footnotes.xml')) {
    xml = xml.replace('</Relationships>',
      '<Relationship Id="rId101" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footnotes" Target="footnotes.xml"/></Relationships>')
  }
  return xml
}

function buildFindings() {
  return [
    {
      id: 'R001',
      risk: '验收标准与签字人未明确',
      severity: 'P0',
      risk_level: 'P0',
      target_text: LONG_TARGETS.R001,
      replacement_text: '涉及生产环境上线的项目，供应商应提交测试报告，由采购及信息安全负责人书面确认后完成验收。',
      action: 'replace',
      clause: '第5条 · 验收',
      severity_reason: '以沉默视为验收合格，且未约定上线前的书面确认责任。',
      suggestion: '涉及生产环境上线的项目，供应商应提交测试报告，由采购及信息安全负责人书面确认后完成验收。',
      force_edit: true,
      comment: '以沉默视为验收合格，且未约定上线前的书面确认责任。',
      legal_basis: '合同原文 · 第5条',
      title: '验收标准与签字人未明确',
      description: '以沉默视为验收合格，且未约定上线前的书面确认责任。',
    },
    {
      id: 'R002',
      risk: '付款触发早于验收',
      severity: 'P0',
      risk_level: 'P0',
      target_text: LONG_TARGETS.R002,
      replacement_text: '尾款在书面验收通过、收到合规发票后支付。',
      action: 'replace',
      clause: '第4条 · 价款与支付',
      severity_reason: '全款在签署后即须支付，与交付、验收结果无任何关联。',
      suggestion: '尾款在书面验收通过、收到合规发票后支付。',
      force_edit: true,
      comment: '全款在签署后即须支付，与交付、验收结果无任何关联。',
      legal_basis: '合同原文 · 第4条',
      title: '付款触发早于验收',
      description: '全款在签署后即须支付，与交付、验收结果无任何关联。',
    },
    {
      id: 'R003',
      risk: '保密义务期限未约定',
      severity: 'P1',
      risk_level: 'P1',
      target_text: LONG_TARGETS.R003,
      replacement_text: '区分商业秘密和其他保密信息，分别约定保密期限。',
      action: 'replace',
      clause: '第8条 · 保密',
      severity_reason: '条款将全部履约信息按同一长期保护条件处理，缺少期限与例外。',
      suggestion: '区分商业秘密和其他保密信息，分别约定保密期限。',
      force_edit: true,
      comment: '条款将全部履约信息按同一长期保护条件处理，缺少期限与例外。',
      legal_basis: '合同原文 · 第8条',
      title: '保密义务期限未约定',
      description: '条款将全部履约信息按同一长期保护条件处理，缺少期限与例外。',
    },
    {
      id: 'R004',
      risk: '服务级别协议缺少解除机制',
      severity: 'P1',
      risk_level: 'P1',
      target_text: LONG_TARGETS.R004,
      replacement_text: '月度可用率不低于 99.99%，连续两个月未达标的，甲方有权解除附件一。',
      action: 'replace',
      clause: '附件一 · 服务级别协议',
      severity_reason: '可用率长期不达标时缺少退出机制，难以约束服务质量。',
      suggestion: '月度可用率不低于 99.99%，连续两个月未达标的，甲方有权解除附件一。',
      force_edit: true,
      comment: '可用率长期不达标时缺少退出机制，难以约束服务质量。',
      legal_basis: '合同原文 · 附件一',
      title: '服务级别协议缺少解除机制',
      description: '可用率长期不达标时缺少退出机制，难以约束服务质量。',
    },
    {
      id: 'R005',
      risk: '全文事项：数据处理与退出交接需业务确认',
      severity: 'P2',
      risk_level: 'P2',
      target_text: '',
      replacement_text: '',
      action: 'report-only',
      clause: '全文事项',
      severity_reason: '该事项不对应单一正文落点，只进入意见书供业务确认。',
      suggestion: '在意见书中列出待业务确认的全文口径。',
      force_edit: false,
      comment: '该事项不对应单一正文落点，只进入意见书供业务确认。',
      legal_basis: '全文通读',
      title: '全文事项：数据处理与退出交接需业务确认',
      description: '该事项不对应单一正文落点，只进入意见书供业务确认。',
    },
  ]
}

function buildPlan(model) {
  const findings = buildFindings()
  return {
    meta: {
      contract_name: model.meta.contractName,
      project_name: '合成验收项目',
      reviewer_department: '合成复核组',
      review_version: '验收版',
    },
    summary: {
      contract_type: '设备采购',
      party_a: model.meta.partyA,
      party_b: model.meta.partyB,
      business_overview: '智能设备采购及全生命周期服务',
      overall_risk: '中',
      core_conclusion: '核对验收、付款、保密与服务级别约定',
      key_recommendations: findings.map(finding => finding.title),
      contract_amount: '人民币 9,860,000.00 元',
      payment_terms: LONG_TARGETS.R002,
      rights_obligations: '设备供货、实施、运维与全生命周期服务',
      contract_term: '三十六个月',
      signing_date: model.meta.signDate,
      key_milestones: ['到货', '安装', '验收'],
    },
    findings,
  }
}

function reportBody(model) {
  const findings = buildFindings()
  const blocks = []
  blocks.push(paragraphXml('合同审查意见书', { style: 'Title' }))
  blocks.push(paragraphXml(`委托方：${model.meta.partyA}　　受托方：${model.meta.partyB}`))
  blocks.push(paragraphXml(`合同名称：${model.meta.contractName}　合同编号：${model.meta.contractNo}`))
  blocks.push(paragraphXml(`审查人：${model.meta.author}　审查日期：2026年12月14日`))
  blocks.push(paragraphXml('一、审查范围与方法', { style: 'Heading1' }))
  blocks.push(paragraphXml(
    '本次审查以委托方提供的《智能设备采购与全生命周期服务合同》正文及附件一、附件二为对象，'
    + '逐条核对合同主体、标的范围、价款支付、交付验收、实施培训、保密与数据保护、违约责任、'
    + '责任限制、合同期限、争议解决与通知送达等条款，并结合业务沟通材料判断条款之间的衔接关系。', { indent: true }))
  blocks.push(paragraphXml(
    '审查方法上，以委托方既有标准条款与同类交易的经验为基准，结合本次交易的实际履行方式，'
    + '对条款的可执行性、权利义务是否对等、程序性安排的完整性与法律风险敞口作逐项评估；'
    + '对不影响条款效力的表述瑕疵，仅作提示，不单列为风险项。', { indent: true }))
  blocks.push(paragraphXml(
    '本意见书中的风险等级按影响程度分为三级：P0 为签约前必须解决的事项，未解决不建议签署；'
    + 'P1 为建议在签署前争取修改，或在履行阶段以补充协议确认的事项；P2 为提示性事项，'
    + '可由业务与履约流程吸收，不构成独立谈判条件。', { indent: true }))
  blocks.push(paragraphXml('二、审查结论', { style: 'Heading1' }))
  blocks.push(paragraphXml(
    '经对合同正文与附件逐条审阅，本次审查共提出五项风险，其中两项为签约前应当解决的重点问题，'
    + '三项建议在履行阶段通过补充协议或附件确认解决。整体风险等级为中，合同主要商业安排具备可行性。', { indent: true }))
  blocks.push(paragraphXml(
    '合同在设备清单、交付批次与服务级别协议三个方面的安排较为完整，具备执行基础；'
    + '主要问题集中在付款节点与验收结论脱节、保密义务缺少期限与例外，以及服务级别长期不达标时缺少退出机制。'
    + '上述问题均属条款层面可以通过修改解决的问题，不影响合同的商业基础。', { indent: true }))
  blocks.push(paragraphXml(
    '建议在正式签署前至少完成两项 P0 事项的修订，并以书面补充协议固定附件一的可用率统计口径与扣减方式；'
    + '其余事项可于履行阶段以补充协议确认，并在合同履行台账中保留确认记录。', { indent: true }))
  blocks.push(paragraphXml('三、商业要点摘录', { style: 'Heading1' }))
  blocks.push(paragraphXml(
    '为便于快速把握合同结构，现就主要商务安排摘录如下，供谈判与履约对照使用；'
    + '摘录内容以合同正文为准，与正文表述不一致时仍以正文为准。', { indent: true }))
  blocks.push(tableXml({
    header: ['事项', '合同约定', '本次审查关注点'],
    widths: [1800, 3800, 3472],
    rows: [
      ['合同标的', '智能设备及其配套软件许可、安装调试与全生命周期服务', '标的以附件一设备清单为准，变更须书面确认'],
      ['合同总价', '人民币 9,860,000.00 元，含税总价', '总价含保修期内全部费用，需核对明细口径'],
      ['交付安排', '分三个批次交付，每批提前三个工作日通知', '交付延期需有书面告知与证明'],
      ['付款安排', '签署后三十日内支付全款，后续按批次付款', '付款节点与验收脱节，为 P0 事项'],
      ['验收安排', '交付后十日内组织验收，沉默视为合格', '验收标准与签字人不明，为 P0 事项'],
      ['保密安排', '履约获取的全部信息永久保密', '缺少期限与例外，为 P1 事项'],
      ['服务级别', '附件一约定 24 项服务指标与扣减规则', '长期不达标缺少退出机制，为 P1 事项'],
    ],
  }))
  blocks.push(paragraphXml('四、风险一览', { style: 'Heading1' }))
  const rows = [['编号', '风险', '建议', '严重程度']]
  for (const finding of findings) rows.push([finding.id, finding.risk, finding.suggestion, finding.severity])
  blocks.push(tableXml({ header: rows[0], widths: [800, 2600, 4400, 1272], rows: rows.slice(1) }))
  blocks.push(paragraphXml('五、分项说明', { style: 'Heading1' }))
  for (const finding of findings) {
    blocks.push(paragraphXml(`${finding.id}　${finding.title}`, { style: 'Heading2' }))
    blocks.push(paragraphXml(`风险：${finding.risk}`, { indent: true }))
    blocks.push(paragraphXml(`严重程度：${finding.severity}；对应条款：${finding.clause}`, { indent: true }))
    blocks.push(paragraphXml(`说明：${finding.description}`, { indent: true }))
    blocks.push(paragraphXml(`依据：${finding.legal_basis}`, { indent: true }))
    blocks.push(paragraphXml(
      finding.action === 'report-only'
        ? '处理建议：该事项不对应单一正文落点，不在正文作修订，以意见书形式提示业务确认并在履行台账中记录结论。'
        : `处理建议：建议以“${finding.suggestion}”替换原文相应表述，替换后由双方在补充协议或合同附件中确认版本。`, { indent: true }))
    blocks.push(paragraphXml(
      '风险敞口：若维持原约定，可能在履约阶段出现履行标准争议或者付款条件难以判断的情形，'
      + '届时需通过补充协议或争议解决程序处理，时间与谈判成本均高于本次一次性修订。', { indent: true }))
  }
  blocks.push(paragraphXml('六、谈判要点与优先顺序', { style: 'Heading1' }))
  blocks.push(paragraphXml(
    '建议按下列顺序推进谈判，避免在同一轮中同时抛出过多修改意见而导致对方对整体条款产生抵触：'
    + '第一轮仅提出两项 P0 事项与保密条款的期限表述，共三处文字修改；'
    + '第二轮再就责任限制、责任上限与违约金比例等商务性条款交换意见；'
    + '第三轮处理附件一的可用率统计口径与扣减方式，并同步更新附件二的考核节点表述。', { indent: true }))
  blocks.push(paragraphXml(
    '在与对方的沟通中，建议以业务风险与可执行性为理由说明修改动因，例如付款节点调整应直接对应对方的验收配合义务，'
    + '保密条款的期限与例外划分应直接对应双方的信息共享范围；避免以格式或者模板差异为由提出修改，'
    + '以免削弱重点条款的说服力。', { indent: true }))
  blocks.push(paragraphXml(
    '对于对方以行业惯例为由主张保留原文的情形，建议准备一份可执行性说明，'
    + '说明在缺少书面确认程序时甲方在验收、付款与索赔三个环节的具体举证困难，'
    + '并给出我方建议文本作为讨论起点。', { indent: true }))
  blocks.push(paragraphXml('七、履约提示', { style: 'Heading1' }))
  blocks.push(paragraphXml(
    '建议在合同签署后十五日内建立履约台账，逐项记录发货通知、交接单、验收确认、付款申请与发票交换的时间节点，'
    + '并以书面方式留存双方确认的排期调整、验收结论与整改闭环记录。', { indent: true }))
  blocks.push(paragraphXml(
    '建议将附件二交付里程碑与考核表作为项目管理的对照表使用，对未按节点完成的里程碑逐项记录原因与责任归属，'
    + '避免以口头方式变更里程碑而缺少书面依据。', { indent: true }))
  blocks.push(paragraphXml(
    '建议在知识管理层面，将本次确认的付款与验收口径、保密条款表述与服务级别统计方式纳入客户档案，'
    + '在后续同类交易中作为既有口径复用，减少重复谈判成本。', { indent: true }))
  blocks.push(paragraphXml(
    '履约期间若发生范围变更、批次调整或验收条件变更，建议由双方在同一次书面沟通中一次性说明，'
    + '避免形成多份口径不一致的往来记录；确需多次沟通的，应当在最后一封邮件中汇总确认，'
    + '并以该邮件作为唯一的执行依据。', { indent: true }))
  blocks.push(paragraphXml(
    '对于交付与验收环节出现的争议，建议先以书面形式固定事实与时间点，再进行商务协商；'
    + '在争议解决期间，乙方仍应继续提供必要的运维支持与数据导出配合，'
    + '避免因质量争议而影响业务连续性。', { indent: true }))
  blocks.push(paragraphXml(
    '同类交易提示：本合同结构与既往的设备采购类合同较为接近，但本次增加了服务级别协议与交付考核表两份附件，'
    + '其执行效果取决于台账维护的严谨程度。建议在后续同类交易中复用本合同的附件结构，'
    + '并将可用率统计方式与扣减规则固化为标准文本，避免每单重新谈判。', { indent: true }))
  blocks.push(paragraphXml('八、附件与留档清单', { style: 'Heading1' }))
  blocks.push(paragraphXml(
    '建议在签署后一并归档下列材料，并在合同台账中登记归档位置与版本，便于后续核查与争议应对：', { indent: true }))
  blocks.push(paragraphXml('（一）双方签署的合同正本及全部附件，含双方授权代表的签署页；', { indent: true }))
  blocks.push(paragraphXml('（二）逐条修订形成的对照稿，以及每一次版本变更的确认记录；', { indent: true }))
  blocks.push(paragraphXml('（三）业务沟通材料、付款条件确认邮件与上线前测试要求的书面记录；', { indent: true }))
  blocks.push(paragraphXml('（四）履约台账、发货通知、交接单、验收确认与整改闭环记录；', { indent: true }))
  blocks.push(paragraphXml('（五）附件一服务级别协议的统计口径说明、可用率报表与扣减计算过程；', { indent: true }))
  blocks.push(paragraphXml('（六）本次审查意见书及对应知识库口径记录，便于同类交易复用。', { indent: true }))
  blocks.push(paragraphXml('九、后续安排', { style: 'Heading1' }))
  blocks.push(paragraphXml(
    '建议在正式签署前完成付款节点与验收标准的修订，并由双方在附件一中明确可用率统计口径与扣减方式；'
    + '其余事项可于履行阶段以补充协议确认。', { indent: true }))
  blocks.push(paragraphXml(
    '若委托方需要在本次谈判中一并解决条款数量较多的问题，建议按风险等级分两轮推进：'
    + '第一轮仅处理两项 P0 事项与保密条款的期限表述，第二轮再就责任限制、违约金比例等商务性条款交换意见。', { indent: true }))
  blocks.push(paragraphXml(
    '本意见书依据审查时提供的合同文本与沟通材料作出；如后续文本发生变更，应就变更部分重新审阅，'
    + '本意见书的结论不自动适用于变更后的文本。', { indent: true }))
  blocks.push(paragraphXml(
    '本意见书仅供委托方内部决策使用，未经书面授权不得向第三方提供或公开引用；'
    + '委托方基于本意见书作出的商业判断与对外承诺，由委托方自行承担相应责任。', { indent: true }))
  blocks.push(paragraphXml(
    '本意见书所述的条款序号与文字，以审查时提供的合同文本为准；如双方在后续沟通中采用了不同的版本号或合并稿，'
    + '应当以本意见书引用的原文片段为对照基础进行确认，避免因版本混淆而遗漏已提示的修改要点。', { indent: true }))
  blocks.push(paragraphXml('十、审查人签署', { style: 'Heading1' }))
  blocks.push(paragraphXml(`审查人：${model.meta.author}`))
  blocks.push(paragraphXml('机构：合成机构'))
  blocks.push(paragraphXml('日期：2026年12月14日'))
  return blocks.join('')
}

// ---------- 打包 ----------

function corePropertiesXml(base, model) {
  return base
    .replace('<dc:title/>', `<dc:title>${escapeXml(model.meta.contractName)}</dc:title>`)
    .replace('<dc:creator>python-docx</dc:creator>', '<dc:creator>合成验收夹具</dc:creator>')
    .replace('<dc:description>generated by python-docx</dc:description>',
      '<dc:description>CC-DSH-015 长稿验收夹具，全部内容为合成材料</dc:description>')
}

function buildPackage(skeletonEntries, model, { withComments, withRevisions }) {
  const skeletonDocument = skeletonEntries.get('word/document.xml').toString('utf8')
  const body = buildDocumentBody(model, { withComments, withRevisions })
  const entries = new Map(skeletonEntries)
  entries.set('word/document.xml', Buffer.from(documentXml(body, skeletonDocument), 'utf8'))
  entries.set('word/styles.xml', Buffer.from(stylesXml(skeletonEntries.get('word/styles.xml').toString('utf8')), 'utf8'))
  entries.set('word/settings.xml', Buffer.from(settingsXml(skeletonEntries.get('word/settings.xml').toString('utf8')), 'utf8'))
  entries.set('[Content_Types].xml',
    Buffer.from(contentTypesXml(skeletonEntries.get('[Content_Types].xml').toString('utf8'), { withComments }), 'utf8'))
  entries.set('word/_rels/document.xml.rels',
    Buffer.from(documentRelsXml(skeletonEntries.get('word/_rels/document.xml.rels').toString('utf8'), { withComments }), 'utf8'))
  entries.set('word/footnotes.xml', Buffer.from(footnotesXml(), 'utf8'))
  entries.set('docProps/core.xml',
    Buffer.from(corePropertiesXml(skeletonEntries.get('docProps/core.xml').toString('utf8'), model), 'utf8'))
  if (withComments) entries.set('word/comments.xml', Buffer.from(commentsXml(model), 'utf8'))
  else entries.delete('word/comments.xml')
  return entries
}

function buildReportPackage(skeletonEntries, model) {
  const skeletonDocument = skeletonEntries.get('word/document.xml').toString('utf8')
  const entries = new Map(skeletonEntries)
  entries.set('word/document.xml', Buffer.from(documentXml(reportBody(model), skeletonDocument), 'utf8'))
  entries.set('word/styles.xml', Buffer.from(stylesXml(skeletonEntries.get('word/styles.xml').toString('utf8')), 'utf8'))
  entries.set('word/settings.xml', Buffer.from(settingsXml(skeletonEntries.get('word/settings.xml').toString('utf8')), 'utf8'))
  entries.set('[Content_Types].xml',
    Buffer.from(contentTypesXml(skeletonEntries.get('[Content_Types].xml').toString('utf8'), { withComments: false }), 'utf8'))
  entries.set('word/_rels/document.xml.rels',
    Buffer.from(documentRelsXml(skeletonEntries.get('word/_rels/document.xml.rels').toString('utf8'), { withComments: false }), 'utf8'))
  entries.set('word/footnotes.xml', Buffer.from(footnotesXml(), 'utf8'))
  entries.set('docProps/core.xml',
    Buffer.from(corePropertiesXml(skeletonEntries.get('docProps/core.xml').toString('utf8'), model), 'utf8'))
  entries.delete('word/comments.xml')
  return entries
}

export function buildLongFixture(dir) {
  const model = longDocumentModel()
  const skeletonEntries = readZipEntries(readFileSync(SKELETON_PATH))
  mkdirSync(dir, { recursive: true })

  const source = writeZipEntries(buildPackage(skeletonEntries, model, { withComments: false, withRevisions: false }))
  const reviewed = writeZipEntries(buildPackage(skeletonEntries, model, { withComments: true, withRevisions: true }))
  const report = writeZipEntries(buildReportPackage(skeletonEntries, model))
  const plan = Buffer.from(`${JSON.stringify(buildPlan(model), null, 2)}\n`, 'utf8')

  writeFileSync(join(dir, 'source.docx'), source)
  writeFileSync(join(dir, 'reviewed.docx'), reviewed)
  writeFileSync(join(dir, 'report.docx'), report)
  writeFileSync(join(dir, 'plan.json'), plan)

  const files = {
    source: join(dir, 'source.docx'),
    reviewed: join(dir, 'reviewed.docx'),
    report: join(dir, 'report.docx'),
    plan: join(dir, 'plan.json'),
  }
  const payloads = { source, reviewed, report, plan }
  const documentTables = [
    model.clauses.find(clause => clause.table).table,
    ...model.attachments.map(attachment => attachment.table),
  ]
  const planFindings = buildPlan(model).findings
  return {
    dir,
    files,
    meta: {
      files: Object.fromEntries(Object.entries(payloads).map(([name, payload]) => [name, {
        path: files[name],
        sha256: sha(payload),
        bytes: payload.length,
      }])),
      footnotes: FOOTNOTES.map(note => note.text),
      comments: allComments(model)
        .map(comment => ({ id: comment.id, text: comment.text }))
        .sort((left, right) => left.id - right.id),
      tables: documentTables.map((table, index) => ({
        index: index + 1,
        rows: table.rows.length + (table.header ? 1 : 0),
        columns: table.widths.length,
      })),
      expectedPages: 18,
      risks: Object.fromEntries(planFindings
        .filter(finding => finding.target_text !== '')
        .map(finding => [finding.id, finding.target_text])),
      // 结构信息：正文 17 条各自另起一页，驱动实测页数以引擎为准。
      estimatedPages: 21,
      commentIds: allComments(model).map(comment => comment.id),
      footnoteIds: FOOTNOTES.map(note => note.id),
      tableCount: documentTables.length,
      targets: { ...LONG_TARGETS },
      model,
    },
  }
}

if (process.argv[1] && process.argv[1].endsWith('review-015-long-fixture.mjs')) {
  const outputIndex = process.argv.indexOf('--output')
  if (outputIndex < 0 || !process.argv[outputIndex + 1]) {
    console.error('usage: node scripts/review-015-long-fixture.mjs --output <dir>')
    process.exit(2)
  }
  const built = buildLongFixture(process.argv[outputIndex + 1])
  console.log(JSON.stringify({
    dir: built.dir,
    files: built.files,
    meta: {
      files: built.meta.files,
      footnotes: built.meta.footnotes,
      comments: built.meta.comments,
      tables: built.meta.tables,
      expectedPages: built.meta.expectedPages,
      risks: built.meta.risks,
    },
  }, null, 2))
}
