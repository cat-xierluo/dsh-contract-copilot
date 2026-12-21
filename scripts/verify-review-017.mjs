import { join } from 'node:path'
import { readFileSync, writeFileSync, unlinkSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { run } from './review-017-harness.mjs'
import { openRecord, pick, snapshot, aggregate, walkPages, checkStructure, checkCrossPage, exerciseLastPage, exerciseSearch } from './verify-review-015-long.mjs'

const { values } = parseArgs({ options: { output: { type:'string' }, oid: { type:'string' }, browser: { type:'boolean' }, dark: { type:'boolean' }, full: { type:'boolean' } } })
const paper = '[data-review-word-engine] [data-docx-page-surface]'
const scroll = '[data-review-word-engine]'
const toggle = '.ccp-reader-actions button[aria-pressed]'
async function measure({ page, bench, size, screenshot, receipt, fixture, cdp, clientId, otherId, output }) {
  const { checks, measurements } = receipt
  const record = async id => {
    await openRecord(page, id)
    await page.locator(paper).first().waitFor({ timeout: 30000 })
    await page.waitForTimeout(480)
  }
  const geometry = async name => {
    measurements[name] = await bench.evaluate(root => {
      const box = sel => root.querySelector(sel)?.getBoundingClientRect()
      const heights = sel => {
        const rects = []
        for (const node of root.querySelectorAll(sel)) {
          const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT)
          for (let text = walker.nextNode(); text; text = walker.nextNode()) {
            if (!text.data.trim()) continue
            const range = document.createRange()
            range.selectNodeContents(text)
            for (const r of range.getClientRects()) if (r.height) rects.push(r.height)
          }
        }
        return rects.sort((a,b) => a-b)[Math.floor(rects.length/2)] ?? 0
      }
      return { dock: box('#ccp-records')?.width, center: box('[data-review-document]')?.width, right: box('#ccp-panel-operations')?.width,
        paper: box('[data-docx-page-surface]')?.width, detailHeight: box('.ccp-detail')?.height,
        cardCount: [...root.querySelectorAll('[data-review-comment-card]')].filter(n => n.getClientRects().length).length,
        font: heights('[data-docx-page-body] [data-docx-paragraph-host]'), noteFont: heights('[data-review-comment-card] span'),
        overflow: root.scrollWidth - root.clientWidth, toggle: root.querySelector('.ccp-reader-actions button[aria-pressed]')?.textContent,
        zoom: root.querySelector('[data-docx-resolved-zoom]')?.getAttribute('data-docx-resolved-zoom') }
    })
    console.log(name, JSON.stringify(measurements[name]))
    return measurements[name]
  }
  const fixtureFile = (id, kind) => bench.locator('a[download][href*="sessionId=' + id + '"][href*="kind=' + kind + '"]').first()
  const currentNote = id => bench.locator('[data-cc-comment-entry="' + id + '"]')
  const mark = id => bench.locator('[data-cc-comment-mark="' + id + '"]')
  const decision = () => bench.locator('[data-review-decision-target]').getAttribute('data-review-decision-target')
  const visible = node => node.evaluate(el => {
    const b = el.getBoundingClientRect()
    return b.width > 0 && b.height > 0 && el.contains(document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2))
  }).catch(() => false)
  const pressed = async node => await node.getAttribute('aria-pressed') === 'true'
  const tab = name => bench.locator('[data-result-tab="' + name + '"]')
  const rail = bench.locator('[data-review-comments]:visible')
  const hasPaper = () => page.locator(paper).first().isVisible()
  const title = () => bench.locator('[data-document-reader]').getAttribute('aria-label')
  const openTab = async name => {
    const button = bench.locator('#ccp-tab-' + name)
    if (await button.isVisible() && await button.getAttribute('aria-selected') !== 'true') await button.click()
  }
  const waitForTarget = async id => {
    await page.waitForFunction(id => document.querySelector('[data-review-decision-target]')?.dataset.reviewDecisionTarget === id, id)
  }
  const segment = async (name, fn) => {
    console.log('testing', name)
    try { await fn() }
    catch (error) {
      checks[name] = false
      measurements[name + 'Error'] = error.message.split('\n').slice(0,4).join(' ').slice(0,360)
      console.log(name, measurements[name + 'Error'])
      await screenshot(name + '-error').catch(() => {})
    }
  }
  const widthBar = async () => bench.evaluate(root => {
    const measure = selector => Math.round(root.querySelector(selector).getBoundingClientRect().width)
    return [measure('#ccp-records'), measure('[data-review-document]'), measure('#ccp-panel-operations')]
  })
  const rowInView = () => bench.locator('#ccp-records').evaluate(pane => {
    const row = pane.querySelector('.ccp-record-row[aria-pressed=true]')
    if (!row) return false
    const r = row.getBoundingClientRect()
    const header = pane.querySelector('.ccp-record-header').getBoundingClientRect()
    return r.top >= header.bottom && r.bottom <= pane.getBoundingClientRect().bottom
      && row.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2))
  })
  await size(1400, 840)
  await record('sample-a')
  const initial = await geometry('initial')
  checks.paper = initial.dock > 0 && initial.right >= 280 && initial.cardCount === 0 && initial.detailHeight > 0
    && initial.font >= 12 && initial.toggle === '批注（5）' && await title() === '待复核修订稿'
  measurements.theme = await bench.evaluate(root => {
    const rgb = node => {
      const ctx = document.createElement('canvas').getContext('2d')
      ctx.fillStyle = getComputedStyle(node).backgroundColor
      ctx.fillRect(0,0,1,1)
      return [...ctx.getImageData(0,0,1,1).data]
    }
    return { shell: rgb(root), paper: rgb(root.querySelector('[data-docx-page-surface]')) }
  })
  const theme = measurements.theme
  checks.theme = theme.shell[3] > 0 && ((theme.shell[0] < 128) === !!values.dark) && theme.paper.every(n => n >= 240)
  // Resolve host variables and color-mix in the renderer, including transparent ancestor layers.
  const palette = locator => locator.evaluate(node => {
    const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })
    const paint = color => {
      ctx.fillStyle = color
      ctx.fillRect(0, 0, 1, 1)
    }
    const rgb = () => [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3)
    const layers = []
    for (let n = node; n; n = n.parentElement) {
      const layer = getComputedStyle(n)
      if (layer.opacity !== '1' || layer.backgroundImage !== 'none') throw new Error('sample needs a flat opaque surface')
      layers.unshift(layer.backgroundColor)
      if (n.classList.contains('ccp-workbench')) break
    }
    for (const layer of layers) paint(layer)
    const bg = rgb()
    const style = getComputedStyle(node)
    paint(style.outlineColor)
    const ring = rgb()
    for (const layer of layers) paint(layer)
    paint(style.color)
    const fg = rgb()
    const luminance = rgb => rgb.reduce((sum, byte, i) => {
      const x = byte / 255
      return sum + [0.2126,0.7152,0.0722][i] * (x <= 0.04045 ? x/12.92 : ((x+0.055)/1.055)**2.4)
    }, 0)
    const ratio = color => {
      const [lo,hi] = [luminance(bg),luminance(color)].sort((a,b) => a-b)
      return (hi+0.05)/(lo+0.05)
    }
    return { bg, fg, contrast: ratio(fg), ...(node.matches(':focus-visible') && {
      outline: style.outlineStyle === 'none' ? '0px' : style.outlineWidth, ringContrast: ratio(ring),
    }) }
  })
  const distinct = (a,b) => a.bg.some((v,i) => Math.abs(v-b.bg[i]) >= 8)
  const readable = (...items) => items.every(item => item.contrast >= 4.5)
  await screenshot('wide')
  await segment('colorStates', async () => {
    const active = bench.locator('[data-record-id="sample-a"]')
    const name = active.locator('.ccp-record-name')
    const neighbor = bench.locator('[data-record-id="report-only-fixture"] .ccp-record-name')
    await page.mouse.move(1, 1)
    await page.waitForTimeout(260)
    const selected = await palette(name)
    const idle = await palette(neighbor)
    await neighbor.hover()
    await page.waitForTimeout(260)
    const hover = await palette(neighbor)
    await name.hover()
    await page.waitForTimeout(260)
    const overSelected = await palette(name)
    await active.locator('[data-record-menu]').focus()
    await page.keyboard.press('Shift+Tab')
    const row = active.locator('.ccp-record-row')
    const focus = await palette(row)
    measurements.recordStates = { idle, hover, selected, overSelected, focus }
    checks.recordStates = readable(idle, hover, selected) && distinct(idle, hover) && distinct(selected, hover)
      && distinct(selected, idle) && !distinct(selected, overSelected)
    checks.focusRing = await row.evaluate(el => el.matches(':focus-visible')) && await visible(row)
      && parseFloat(focus.outline) >= 2 && focus.ringContrast >= 3
      && await pressed(row) && !distinct(focus, selected)
    await page.mouse.move(1, 1)
  })
  await segment('records', async () => {
    const field = bench.locator('#ccp-records input[type=search]')
    const row = id => bench.locator('[data-record-id="' + id + '"]')
    const rows = bench.locator('[data-record-id]')
    const all = await rows.count()
    const ids = async () => rows.evaluateAll(nodes => nodes.map(node => node.dataset.recordId))
    try {
      const identifier = id => row(id).locator('.ccp-record-identity').textContent({ timeout: 1500 })
      const sameName = await row('long-review').locator('.ccp-record-name').textContent()
        === await row('long-delivered').locator('.ccp-record-name').textContent()
      const hasKey = sameName && (await identifier('long-review')) !== (await identifier('long-delivered'))
        && await row('sample-a').locator('.ccp-record-identity').count() === 0
      await field.fill('海泽数字')
      const byClient = await ids()
      await field.fill('甲方')
      const byRole = await ids()
      await field.fill('采购合同（已交付）')
      const byTitle = await ids()
      await field.fill(' APPROVAL-FAILED ')
      const byKey = await ids()
      const stage = await row('approval-failed').locator('.ccp-record-meta').innerText()
      await field.fill('NoSuchContract-017')
      const empty = !await rows.count() && await bench.getByText(/没有匹配.*NoSuchContract-017/u).isVisible()
      await field.fill('')
      await page.waitForTimeout(240)
      const kept = await pressed(row('sample-a').locator('.ccp-record-row')) && await title() === '待复核修订稿'
      const inView = await rowInView()
      const list = bench.locator('#ccp-records')
      await list.evaluate(pane => pane.scrollTo({ top: 0 }))
      await page.waitForTimeout(220)
      await size(1400, 780)
      const browsable = !await rowInView() && await list.evaluate(pane => pane.scrollTop === 0)
      const toggleList = bench.locator('button[aria-controls="ccp-records"]')
      await toggleList.click()
      await toggleList.click()
      await size(1400, 840)
      const reopened = await rowInView()
      measurements.records = { all, hasKey, byClient: byClient.length, byRole: byRole.length, byTitle, byKey, empty, kept, inView, browsable, reopened }
      checks.records = all > 2 && hasKey && byClient.includes('sample-a') && byRole.includes('sample-a')
        && byTitle.join() === 'approval-done' && byKey.join() === 'approval-failed' && stage.includes('交付待重试')
        && empty && kept && inView && browsable && reopened && await rows.count() === all
    } finally { await field.fill('') }
  })
  await segment('resize', async () => {
    const handles = bench.locator('[role="separator"]')
    const track = []
    for (const [side, distance] of [[0, 33], [1, -42]]) {
      const handle = handles.nth(side)
      const box = await handle.boundingBox()
      const before = await widthBar()
      await page.mouse.move(box.x, box.y + 120)
      await page.mouse.down()
      await page.mouse.move(box.x + distance, box.y + 120, { steps: 8 })
      await page.mouse.up()
      await page.waitForTimeout(160)
      const after = await widthBar()
      await handle.focus()
      await page.keyboard.press('ArrowLeft')
      await page.waitForTimeout(120)
      const left = await widthBar()
      await page.keyboard.press('ArrowRight')
      await page.waitForTimeout(120)
      const right = await widthBar()
      const actual = Number(await handle.getAttribute('aria-valuenow'))
      await handle.dblclick()
      await page.waitForTimeout(130)
      const reset = await widthBar()
      const index = side * 2
      track.push({ before, after, left, right, actual, reset })
      checks['splitter' + side] = after[index] > before[index] + 20 && after[1] < before[1] - 20
        && left[index] - after[index] === (side ? 20 : -20) && Math.abs(right[index] - actual) <= 1
        && right[index] === after[index] && reset[index] === before[index]
    }
    measurements.splitters = track
    checks.reset = await page.evaluate(() => localStorage.getItem('contract-copilot.operations-width.v1') === '360'
      && localStorage.getItem('contract-copilot.record-width.v1') === '230')
  })
  const openNotes = async () => {
    await page.locator(toggle).click()
    await rail.waitFor()
  }
  const toReview = async () => {
    await rail.locator('.ccp-primary').click()
    await rail.waitFor({ state: 'hidden' })
  }
  await segment('comments', async () => {
    await openNotes()
    const opened = await geometry('opened')
    checks.singleInspector = await bench.locator('#ccp-panel-operations [data-review-comments]:visible').count() === 1
      && !await bench.locator('[data-review-document] [data-review-comments], .ccp-desk:visible, .ccp-choice:visible').count()
      && opened.cardCount === 5 && opened.noteFont >= 12 && Math.abs(opened.paper - initial.paper) < 1
      && Math.abs(opened.right - initial.right) < 1
    await currentNote('91').click()
    await page.waitForTimeout(350)
    const blocked = await snapshot(page)
    checks.externalLocked = blocked.buttons.length === 4 && blocked.buttons.every(x => x.disabled)
      && !await bench.locator('.ccp-locate-current').isVisible() && blocked.selected === 'R001' && await currentNote('91').getAttribute('aria-pressed') === 'true'
    await page.locator(toggle).click()
    await page.waitForTimeout(400)
    const hidden = await geometry('hidden')
    checks.hideComments = !hidden.cardCount && Math.abs(hidden.paper - initial.paper) < 1 && hidden.detailHeight > 0 && await rail.count() === 0
    await page.locator(toggle).click()
    await page.waitForTimeout(300)
    checks.reopen = await rail.count() === 1 && (await snapshot(page)).buttons.every(button => !button.disabled)
    await toReview()
    await pick(page, 'R002')
    await waitForTarget('R002')
    await openNotes()
    await page.waitForTimeout(500)
    const hit = await snapshot(page)
    measurements.payment = hit
    checks.payment = hit.decisionFinding === 'R002' && hit.hits.length === 1 && hit.hits[0].hit
      && hit.hits[0].text.includes('尾款') && await currentNote('1').getAttribute('aria-current') === 'location'
    const notePosition = async () => ({
      note: await rail.locator('[aria-pressed=true], [aria-current=location]').first().getAttribute('data-cc-comment-entry'),
      finding: await decision(),
      count: (await rail.locator('.ccp-notes-head strong span').textContent()).trim(),
    })
    const steps = [await notePosition()]
    for (const name of ['下一条批注', '上一条批注']) {
      await rail.getByRole('button', { name, exact: true }).click()
      await page.waitForTimeout(450)
      steps.push(await notePosition())
    }
    measurements.noteSteps = steps
    const stepDecisions = (await snapshot(page)).buttons
    checks.noteSteps = steps.map(step => step.note).join() === '1,2,1'
      && steps.map(step => step.finding).join() === 'R002,R003,R002'
      && steps.map(step => step.count).join() === '4 / 5,5 / 5,4 / 5'
      && stepDecisions.length === 4 && stepDecisions.every(button => !button.disabled)
    checks.linkAction = await rail.getByRole('button', { name: '复核此条款' }).isVisible()
      && await currentNote('1').locator('.ccp-note-result').innerText().then(t => t.includes('付款') || t.includes('支付'))
    await toReview()
    checks.linkAction &&= await visible(bench.locator('.ccp-choice').first()) && await decision() === 'R002'
    if (!checks.noteSteps) await pick(page, 'R002')
    await page.getByRole('button', { name: '仅批注', exact: true }).click()
    await mark('1').click()
    await rail.waitFor()
    await page.waitForTimeout(300)
    checks.markerFromReview = await pressed(currentNote('1')) && await visible(currentNote('1'))
      && !await bench.locator('.ccp-desk').isVisible()
    await screenshot('from-marker')
    await currentNote('0').click()
    await waitForTarget('R001')
    await page.waitForTimeout(320)
    checks.reverse = await pressed(currentNote('0')) && await visible(currentNote('0')) && (await snapshot(page)).hits.some(item => item.text.includes('测试报告') && item.hit)
    await mark('90').focus()
    await page.keyboard.press('Enter')
    await page.waitForTimeout(320)
    checks.sameParagraph = await pressed(currentNote('90')) && await decision() === 'R001'
      && (await snapshot(page)).buttons.every(button => button.disabled) && await currentNote('90').evaluate(n => n === document.activeElement)
    await mark('0').click()
    await page.waitForTimeout(320)
    checks.restoreLinked = await pressed(currentNote('0')) && (await snapshot(page)).buttons.every(button => !button.disabled)
    await screenshot('linked')
    const badge = await palette(currentNote('0').locator('b'))
    const number = await palette(mark('0'))
    const otherBadge = await palette(currentNote('90').locator('b'))
    await toReview()
    const risk = await palette(bench.locator('.ccp-index-list button[aria-pressed=true] span'))
    measurements.linkedPalette = { badge, number, otherBadge, risk }
    checks.linkedPalette = readable(badge, number, otherBadge, risk) && !distinct(badge, number) && distinct(badge, otherBadge)
    await openNotes()
    await currentNote('1').click()
    await waitForTarget('R002')
    await toReview()
    checks.draft = await pressed(page.getByRole('button', { name: '仅批注', exact: true }))
    await page.waitForTimeout(260)
    const choice = bench.locator('.ccp-choice[aria-pressed=true]')
    const picked = await palette(choice)
    const unpicked = await palette(bench.locator('.ccp-choice[aria-pressed=false]').first())
    const tick = await choice.evaluate(el => {
      const mark = getComputedStyle(el, '::before')
      return mark.content !== 'none' && mark.display !== 'none' && parseFloat(mark.borderBottomWidth) > 0
        && parseFloat(mark.borderRightWidth) > 0 && mark.transform !== 'none'
    })
    measurements.decisionPalette = { picked, unpicked, tick }
    checks.decisionPalette = distinct(picked, unpicked) && readable(picked, unpicked) && tick
    await screenshot('decision')
    await openNotes()
    await currentNote('91').click()
    await page.waitForTimeout(320)
    await screenshot('external')
    await rail.getByRole('button', { name: '返回审查项', exact: true }).click()
    checks.externalReturn = (await decision()) === 'R002' && await pressed(page.getByRole('button', { name: '仅批注', exact: true }))
    await openNotes()
    await rail.getByRole('button', { name: '上一条批注' }).focus()
    await page.keyboard.press('Escape')
    await page.waitForTimeout(300)
    checks.noteEscape = await rail.count() === 0 && await page.locator(toggle).evaluate(el => document.activeElement === el)
      && await decision() === 'R002'
  })
  await segment('reading', async () => {
    await record('sample-a')
    if (await rail.count()) await page.locator(toggle).click()
    await pick(page, 'R001')
    await page.waitForTimeout(360)
    const text = bench.locator('[data-docx-paragraph-host]').filter({ hasText: '软件采购与实施合同' }).first()
    await text.scrollIntoViewIfNeeded()
    const box = await text.boundingBox()
    await page.mouse.move(box.x + 3, box.y + box.height / 2)
    await page.mouse.down()
    await page.mouse.move(box.x + Math.min(120, box.width - 10), box.y + box.height / 2, { steps: 7 })
    await page.mouse.up()
    checks.dragText = await page.evaluate(() => {
      const selection = getSelection()
      return selection.toString().includes('软件') && !!selection.anchorNode.parentElement.closest('[data-docx-page-body]')
    })
    const zoom = bench.locator('.ccp-zoom select')
    await zoom.selectOption('100')
    await page.waitForTimeout(400)
    checks.zoom = Number(await page.locator('[data-docx-resolved-zoom]').first().getAttribute('data-docx-resolved-zoom')) === 100
    await zoom.selectOption('auto')
    await pick(page, 'R002')
    await page.waitForTimeout(550)
    const before = await snapshot(page)
    await bench.locator('.ccp-detail .ccp-clause-link').first().click()
    await page.locator('.ccp-source-bar').waitFor()
    await page.locator('[data-cc-flash]').first().waitFor()
    checks.source = await title() === '合同原件' && (await snapshot(page)).hits.some(x => x.text.includes('签署后三十日') && x.hit)
    await bench.getByRole('button', { name: '返回审查稿', exact: true }).click()
    await page.locator(paper).first().waitFor({ timeout: 30000 })
    await page.waitForTimeout(550)
    const after = await snapshot(page)
    measurements.sourceReturn = { before: before.scroll, after: after.scroll }
    checks.sourceReturn = after.decisionFinding === 'R002' && after.scroll > 0 && Math.abs(after.scroll - before.scroll) < 6
    await record('approval-done')
    await record('sample-a')
    checks.caseReturn = await decision() === 'R002' && await pressed(page.getByRole('button', { name: '仅批注', exact: true }))
      && Math.abs((await snapshot(page)).scroll - before.scroll) < 6
    await pick(page, 'R001')
  })
  for (const w of [1290, 1230, 1160, 1100, 1099, 1000, 841, 840, 621, 620, 619, 460, 360]) {
    await size(w, 620)
    await openTab('document')
    const g = await geometry('width' + w)
    const narrow = w <= 840
    const result = await bench.evaluate(root => {
      const v = root.querySelector('[data-review-scroll]').getBoundingClientRect()
      const marks = [...root.querySelectorAll('[data-cc-comment-mark]')].map(n => n.getBoundingClientRect())
      const bounds = [...root.querySelectorAll('[data-document-reader] > div:first-child > span, .ccp-reader-actions > *')].map(n => n.getBoundingClientRect())
      const collision = (a, b) => a.top < b.bottom - 1 && a.bottom > b.top + 1 && a.left < b.right - 1 && a.right > b.left + 1
      return { marks: marks.length, clear: marks.every((a,i) => a.left >= v.right - 1 && marks.every((b,j) => i === j || !collision(a,b))),
        toolbar: bounds.every((a,i) => bounds.every((b,j) => i === j || !collision(a,b))) }
    })
    const state = await snapshot(page)
    g.details = result
    if (w >= 1100) g.details.activeRecordVisible = await rowInView()
    checks['width' + w] = g.overflow <= 1 && g.font >= 12 && (g.cardCount ? g.noteFont >= 12 : true)
      && result.clear && result.toolbar && g.center >= Math.min(w - 1, 490)
      && (w >= 1100 ? g.dock >= 180 && g.details.activeRecordVisible : g.dock === 0)
      && (narrow ? g.right === 0 : g.right >= 280 && g.detailHeight > 180 && state.buttons.length === 4 && state.buttons.every(b => b.clickable))
    if ([1230,1160,1000,460,360].includes(w)) await screenshot('width' + w)
  }
  await segment('compact', async () => {
    await size(1000,620)
    const records = bench.locator('button[aria-controls="ccp-records"]')
    await records.click()
    checks.drawer = await visible(bench.locator('#ccp-records input[type=search]')) && await hasPaper()
      && await rowInView() && await bench.locator('[data-review-document]').evaluate(el => el.inert)
    await page.keyboard.press('Escape')
    checks.drawerReturn = await records.evaluate(el => document.activeElement === el) && !await bench.locator('#ccp-records').isVisible()
    await size(460,620)
    await openTab('document')
    await page.locator(toggle).click()
    await currentNote('1').click()
    await page.waitForTimeout(420)
    checks.narrowLink = await decision() === 'R002' && await pressed(currentNote('1')) && await visible(currentNote('1'))
    await screenshot('narrow-notes')
    await rail.getByRole('button', { name: /定位条款/u }).click()
    await page.locator('[data-cc-flash]').first().waitFor()
    checks.narrowHit = (await snapshot(page)).hits.some(x => x.text.includes('尾款') && x.hit)
    await openTab('operations')
    await rail.locator('.ccp-primary').click()
    checks.narrowDecision = await decision() === 'R002' && await visible(bench.locator('.ccp-choice').first())
    await screenshot('narrow-review')
    await openTab('document')
  })
  await size(1230, 720)
  await segment('stages', async () => {
    await record('setup-new')
    checks.intake = await title() === '合同原件' && await visible(bench.locator('.ccp-setup-facts'))
      && await page.locator(scroll).evaluate(node => node.clientHeight >= 300)
    await screenshot('setup')
    const first = bench.locator('#ccp-setup-help button')
    const submit = bench.locator('.ccp-setup-submit button[type=submit]')
    const visibleBefore = await visible(first) && await visible(submit)
    await first.click()
    const landed = await page.evaluate(() => document.activeElement?.name)
    await bench.locator('select[name=contractType]').selectOption('sale')
    await first.click()
    const second = await page.evaluate(() => document.activeElement?.name)
    measurements.setup = { visibleBefore, landed, second }
    checks.setup = visibleBefore && landed === 'contractType' && second === 'partyRole' && await submit.isDisabled()
    await record('approval-failed')
    checks.approvedFailure = await title() === '批准前预览稿' && await visible(bench.locator('[data-preapproval-preview]'))
      && await visible(bench.getByRole('button', { name: '按已批准决定重试' }))
      && await fixtureFile('approval-failed','draft-report').isVisible() && await fixtureFile('approval-failed','draft-reviewed').isVisible()
      && !await fixtureFile('approval-failed','reviewed').isVisible() && !await bench.locator('.ccp-choice').count()
    await screenshot('approval-failed')
    await record('approval-done')
    checks.delivered = await title() === '正式审查稿' && await pressed(tab('files'))
      && await visible(fixtureFile('approval-done','reviewed')) && await visible(fixtureFile('approval-done','report'))
      && !await bench.locator('.ccp-choice').count()
    const files = await palette(tab('files'))
    const reviewed = await palette(tab('reviewed'))
    measurements.tabPalette = { files, reviewed }
    checks.tabPalette = distinct(files, reviewed) && readable(files, reviewed)
    const proof = await bench.locator('.ccp-delivery-files a:visible').evaluateAll(async links =>
      Promise.all(links.map(async link => {
        const u = new URL(link.href)
        const response = await fetch(u)
        const digest = await crypto.subtle.digest('SHA-256', await response.arrayBuffer())
        return { ok: response.ok, kind: u.searchParams.get('kind'), requested: u.searchParams.get('documentSha256'),
          actual: [...new Uint8Array(digest)].map(n => n.toString(16).padStart(2, '0')).join('') }
      })))
    measurements.downloads = proof
    const accepted = JSON.parse(readFileSync(join(output, 'desktop/sessions/approval-done.json'), 'utf8'))
    checks.downloads = proof.length === 2 && new Set(proof.map(p => p.kind)).size === 2
      && proof.every(p => p.ok && p.actual === p.requested && p.actual === accepted.outputs.hashes[p.kind])
    await screenshot('delivered')
    await openNotes()
    await currentNote('1').click()
    await page.waitForTimeout(550)
    checks.finalInspector = !await tab('reviewed').isVisible()
      && await rail.getByRole('button', { name: '查看已复核条款' }).isVisible()
    await toReview()
    const target = bench.locator('[data-reviewed-record] [data-review-finding="R002"]')
    checks.deliveredLink = await pressed(tab('reviewed')) && await target.getAttribute('data-inspected') === 'true'
      && await visible(target.locator('[data-locate-final]')) && (await snapshot(page)).hits.some(x => x.hit && x.text.includes('尾款'))
    await screenshot('final-note')
    await openNotes()
    await currentNote('91').click()
    await page.waitForTimeout(300)
    checks.deliveredExternal = await pressed(currentNote('91')) && !await bench.locator('[data-reviewed-record] [data-inspected=true]').count()
      && await currentNote('91').innerText().then(t => t.includes('未关联'))
    await toReview()
    await page.waitForTimeout(450)
    checks.finalReturn = await pressed(tab('reviewed')) && await target.getAttribute('data-inspected') === 'true'
      && await visible(target.locator('[data-locate-final]')) && (await snapshot(page)).hits.some(x => x.hit && x.text.includes('尾款'))
    await tab('reviewed').click()
    await target.locator('[data-locate-final]').click()
    await page.waitForTimeout(460)
    checks.finalClause = await title() === '正式审查稿' && (await snapshot(page)).hits.some(x => x.hit && x.text.includes('尾款'))
    await tab('experience').click()
    await bench.getByText('审查经验 · 1 待提炼', { exact: true }).waitFor({ timeout: 5000 })
    const item = bench.locator('details:visible').filter({ hasText: 'R002' }).first()
    await item.locator('summary').first().click()
    const draft = item.locator('textarea[rows="3"]').first()
    await draft.fill('付款前核对验收证明，且须收到合规发票。')
    await tab('files').click()
    await tab('experience').click()
    await bench.getByRole('button', { name: '审查知识库', exact: true }).click()
    await page.getByRole('button', { name: '返回审查工作台', exact: true }).click()
    checks.experienceReturn = await pressed(tab('experience')) && (await draft.inputValue()).includes('合规发票')
      && await title() === '正式审查稿'
    await screenshot('experience')
  })
  await segment('memory', async () => {
    const knowledge = bench.locator('.ccp-head').getByRole('button', { name: '审查知识库', exact: true })
    const returning = bench.getByRole('button', { name: '返回审查工作台', exact: true })
    const item = bench.locator('details:visible').filter({ hasText: 'R002' }).first()
    checks.experienceCount = await tab('experience').locator('.ccp-pending-lessons').innerText().then(text => text.trim() === '1')
    await item.getByRole('button', { name: /回看原决定/u }).click()
    await bench.locator('[data-reviewed-record] [data-review-finding=R002]').waitFor()
    const focused = await page.waitForFunction(() => document.activeElement?.getAttribute('data-review-finding') === 'R002',
      null, { timeout: 2000 }).then(() => true, () => false)
    await page.waitForTimeout(620)
    measurements.inspected = await bench.evaluate(root => ({
      tab: root.querySelector('[data-result-tab][aria-pressed=true]')?.dataset.resultTab,
      focus: document.activeElement?.getAttribute('data-review-finding') ?? document.activeElement?.className,
      hasFocusTarget: root.querySelector('[data-review-finding=R002]')?.tabIndex,
    }))
    checks.experienceInspect = await pressed(tab('reviewed')) && focused && measurements.inspected.focus === 'R002'
    await screenshot('experience-inspect')
    await tab('experience').click()
    const save = item.getByRole('button', { name: '确认加入客户口径' })
    checks.experienceConsent = await save.isDisabled() && await item.locator('textarea[rows="3"]').inputValue().then(text => text.includes('合规发票'))
    const consent = item.locator('input[type=checkbox]').last()
    await consent.check()
    // Inject one bad read only in this run's private, newly created rules file.
    // Never replace an existing library or overwrite a concurrent change.
    await knowledge.click()
    await bench.getByText('还没有保存口径。', { exact:false }).waitFor()
    const scratch = join(output, 'desktop', 'sessions', '.review-context', 'rules.json')
    const marker = 'synthetic-incomplete-rules'
    writeFileSync(scratch, marker, { mode: 0o600, flag: 'wx' })
    try {
      await returning.click()
      await bench.getByRole('alert').filter({ hasText: '未能核对最新口径' }).waitFor()
      checks.staleLocked = await save.isDisabled() && await consent.isDisabled()
        && !await consent.isChecked() && await item.locator('button:enabled').count() === 0
      await screenshot('stale')
    } finally {
      if (readFileSync(scratch, 'utf8') !== marker) throw new Error('test library changed unexpectedly')
      unlinkSync(scratch)
    }
    await bench.getByRole('button', { name: '重试读取' }).first().click()
    await bench.getByRole('alert').filter({ hasText: '未能核对最新口径' }).waitFor({ state:'hidden' })
    await consent.check()
    checks.retryKeptDraft = await item.locator('textarea[rows="3"]').inputValue().then(text => text.includes('合规发票'))
    await save.click()
    await bench.getByText(/客户口径已保存/u).first().waitFor()
    await knowledge.click()
    const origin = bench.locator('.ccp-rule-origin')
    await origin.getByRole('button').click()
    await origin.getByRole('status').filter({ hasText: '按建议处理' }).waitFor()
    const originText = await origin.innerText()
    checks.knowledgeSource = originText.includes('第 5 条') && originText.includes('付款触发早于验收')
      && !originText.includes('付款前须收到书面验收证明') && !originText.includes('业务确认邮件')
    await screenshot('knowledge-source')
    await returning.click()
    await record('setup-new')
    const type = bench.locator('select').filter({ has: page.locator('option[value=sale]') })
    const side = bench.locator('select[name=partyRole]')
    const profile = bench.locator('select').filter({ has: page.locator('option[value="' + clientId + '"]') })
    await type.selectOption('sale')
    await side.selectOption('甲方')
    await profile.selectOption(clientId)
    const option = bench.getByRole('checkbox', { name: /付款触发早于验收/u })
    await option.waitFor()
    checks.suggestedOnly = !await option.isChecked()
    await option.check()
    await bench.getByText('查看来源和适用范围', { exact: true }).click()
    await bench.locator('.ccp-rule-origin:visible button').click()
    const source = bench.locator('.ccp-rule-origin:visible [role=status]')
    await source.filter({ hasText: '按建议处理' }).waitFor()
    checks.suggestionSource = (await source.innerText()).includes('第 5 条') && await title() === '合同原件'
    await screenshot('recommended')
    checks.explicitRule = await option.isChecked()
    await side.selectOption('乙方')
    await option.waitFor({ state: 'hidden' })
    await side.selectOption('甲方')
    checks.roleIsolation = !await option.isChecked()
    await option.check()
    await type.selectOption('service')
    await option.waitFor({ state: 'hidden' })
    await type.selectOption('sale')
    checks.typeIsolation = !await option.isChecked()
    await option.check()
    await profile.selectOption(otherId)
    await option.waitFor({ state: 'hidden' })
    await profile.selectOption(clientId)
    checks.clientIsolation = !await option.isChecked()
    await option.check()
    await knowledge.click()
    await returning.click()
    await option.waitFor()
    checks.setupReturn = await option.isChecked() && await profile.inputValue() === clientId
  })
  await segment('inputs', async () => {
    await size(1400, 800)
    await record('sample-a')
    const handle = bench.locator('[role=separator]').first()
    const box = await handle.boundingBox()
    const before = await widthBar()
    const touch = (type, dx) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] :
      [{ x: box.x, y: box.y + 190, id: 1, radiusX: 3, radiusY: 3, force: 1, ...dx && { x: box.x + dx } }] })
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 })
    try {
      await touch('touchStart', 0)
      await touch('touchMove', 18)
      await touch('touchMove', 42)
      await touch('touchEnd', 0)
      await page.waitForTimeout(250)
      const after = await widthBar()
      checks.touch = after[0] > before[0] + 20 && after[1] < before[1] - 20
      measurements.touch = { before, after }
    } finally {
      await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: false })
    }
    await handle.dblclick()
    await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] })
    await pick(page, 'R003')
    await page.waitForTimeout(350)
    checks.reducedMotion = await bench.evaluate(root => matchMedia('(prefers-reduced-motion: reduce)').matches
      && root.getAnimations({ subtree: true }).every(a => a.playState !== 'running'))
      && (await snapshot(page)).hits.some(h => h.text.includes('保密') && h.hit)
    await cdp.send('Emulation.setEmulatedMedia', { features: [] })
    await size(1160, 510)
    const short = await snapshot(page)
    const g = await geometry('short')
    checks.short = g.detailHeight > 120 && short.buttons.length === 4 && short.buttons.every(b => b.clickable)
    await screenshot('short')
  })
  await segment('long', async () => {
    await record('long-review')
    await size(1400, 780)
    const total = Number(await bench.locator('[data-review-page-count]').getAttribute('data-review-page-count'))
    await screenshot('long')
    if (values.full) {
      await openNotes()
      const structure = { ...aggregate(await walkPages(page)), commentsListed: await rail.locator('[data-cc-comment-entry]').count() }
      await toReview()
      measurements.structure = structure
      checks.structure = checkStructure(structure, fixture.meta) && total === structure.pages
    }
    const risks = []
    const plan = JSON.parse(readFileSync(fixture.files.plan, 'utf8'))
    for (const id of ['R002', 'R001', 'R003', 'R004']) {
      await pick(page, id)
      const finding = plan.findings.find(f => f.id === id)
      await page.waitForFunction(text => [...document.querySelectorAll('[data-cc-flash]')].some(n => n.textContent.includes(text)), finding.target_text, { timeout: 16000 })
      await page.waitForTimeout(280)
      const item = await snapshot(page)
      const current = await bench.locator('[data-current-page]').getAttribute('data-current-page')
      const hit = item.hits.find(x => x.text.includes(finding.target_text))
      risks.push({ id, hits: item.hits.length, page: hit?.page, current, hit: hit?.hit, visible: hit?.visible, inComment: hit?.inComment, inTable: hit?.inTable })
    }
    measurements.risks = risks
    checks.crossPage = checkCrossPage({ risks, scrollAfterLast: (await snapshot(page)).scroll }) && risks.every(r => Number(r.page) + 1 === Number(r.current))
    const excerpt = plan.findings.find(finding => finding.id === 'R004').target_text
    const readAnchor = () => page.locator(scroll).evaluate((root, text) => {
      const bounds = root.getBoundingClientRect()
      const section = [...root.querySelectorAll('[data-docx-table-index] [data-docx-source-id]')]
        .find(node => node.matches('[data-docx-paragraph-host], [data-docx-table-cell-paragraph-host]') && node.textContent.includes(text))
      const rect = section?.getBoundingClientRect()
      const current = document.querySelector('[data-current-page]')?.dataset.currentPage
      const atCenter = rect && document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)
      return { visible: !!rect && rect.bottom > bounds.top && rect.top < bounds.bottom
          && rect.left >= bounds.left - 1 && rect.right <= bounds.left + root.clientWidth + 1,
        hit: !!atCenter && section.contains(atCenter), left: rect && Math.round(rect.left - bounds.left),
        right: rect && Math.round(bounds.left + root.clientWidth - rect.right), pan: root.scrollLeft,
        block: section?.dataset.docxSourceId,
        page: Number(section?.closest('[data-docx-page-index]')?.dataset.docxPageIndex) + 1, current: Number(current),
        height: rect?.height, offset: rect && Math.round(rect.top - bounds.top), scroll: root.scrollTop }
    }, excerpt)
    const anchors = { before: await readAnchor() }
    await screenshot('table')
    await page.waitForTimeout(850)
    anchors.settled = await readAnchor()
    // Simulate a host temporarily hiding the panel without switching records.
    // Check the real zoom while hidden, not just the value after it recovers.
    const conceal = await page.locator(scroll).evaluate(async root => {
      const pane = root.closest('[data-review-document]')
      const zoom = () => Number(root.querySelector('[data-docx-resolved-zoom]')?.dataset.docxResolvedZoom)
      const initial = zoom()
      const oldDisplay = pane.style.display
      try {
        pane.style.display = 'none'
        await new Promise(done => setTimeout(done, 320))
        return { initial, hidden: zoom(), width: root.clientWidth }
      } finally { pane.style.display = oldDisplay }
    })
    measurements.conceal = conceal
    checks.hiddenPaper = conceal.width === 0 && conceal.initial >= 60 && Math.abs(conceal.initial - conceal.hidden) < 0.1
    await page.waitForTimeout(550)
    anchors.revealed = await readAnchor()
    await bench.locator('.ccp-head').getByRole('button', { name: '审查知识库', exact: true }).click()
    await page.locator(scroll).waitFor({ state: 'hidden' })
    await page.waitForTimeout(330)
    await bench.getByRole('button', { name: '返回审查工作台', exact: true }).click()
    await page.locator(scroll).waitFor()
    await page.waitForTimeout(550)
    anchors.knowledge = await readAnchor()
    // Exercise transient widths rather than just the stable end points.
    // Keep the host chrome in place and vary the available workbench width.
    const baseline = await bench.evaluate(el => ({ width: innerWidth, height: innerHeight, chrome: innerWidth - el.clientWidth }))
    for (let pass = 1; pass <= 2; pass++) {
      for (const width of [1100, 670, 570, 1100, 1400]) {
        if (values.browser) await page.locator('#shell').evaluate((node, width) => {
          node.style.gridTemplateColumns = '200px ' + width + 'px'
        }, width)
        else await cdp.send('Emulation.setDeviceMetricsOverride', {
          width: width === 1400 ? baseline.width : Math.round(width + baseline.chrome),
          height: baseline.height, deviceScaleFactor: 1, mobile: false,
        })
        await page.waitForTimeout(50)
      }
      await page.waitForTimeout(850)
      anchors['resize' + pass] = await readAnchor()
    }
    await page.locator(toggle).click()
    await page.waitForTimeout(600)
    anchors.withNotes = await readAnchor()
    checks.longInspector = await rail.count() === 1 && !await bench.locator('.ccp-desk').isVisible()
      && Math.abs(anchors.withNotes.scroll - anchors.revealed.scroll) < 6
    await screenshot('long-notes')
    await size(1160, 700)
    await page.waitForTimeout(500)
    anchors.resized = await readAnchor()
    await bench.locator('.ccp-zoom select').selectOption('100')
    await page.waitForTimeout(600)
    anchors.zoomed = await readAnchor()
    await screenshot('table-zoom')
    await bench.locator('.ccp-zoom select').selectOption('auto')
    await size(1400,780)
    await page.locator(toggle).click()
    await page.waitForTimeout(600)
    anchors.returned = await readAnchor()
    measurements.longAnchor = anchors
    checks.longAnchor = Object.values(anchors).every(item => item.visible && item.hit && item.block && item.block === anchors.before.block
      && item.current === item.page && item.page === anchors.before.page)
    // A real wheel event during zoom must release the old target immediately.
    const scroller = await page.locator(scroll).boundingBox()
    await page.mouse.move(scroller.x + 80, scroller.y + 120)
    await bench.locator('.ccp-zoom select').selectOption('100')
    await page.mouse.wheel(0, -50000)
    await page.waitForTimeout(650)
    const afterWheel = await page.locator(scroll).evaluate(root => root.scrollTop)
    await bench.locator('.ccp-zoom select').selectOption('auto')
    await page.waitForTimeout(400)
    const currentPage = async () => Number(await bench.locator('[data-current-page]').getAttribute('data-current-page'))
    const earlier = await currentPage()
    await bench.locator('.ccp-zoom select').selectOption('100')
    await page.waitForTimeout(480)
    measurements.manualReading = { afterWheel, before: earlier, after: await currentPage() }
    checks.manualReading = afterWheel < 2 && earlier === 1 && measurements.manualReading.after === 1 && await decision() === 'R004'
    await bench.locator('.ccp-zoom select').selectOption('auto')
    await page.waitForTimeout(450)
    // Direct scrolling can happen without wheel, pointer or keyboard input.
    // Establish an offscreen starting point and interrupt the post-zoom pass.
    await page.locator(scroll).evaluate(root => root.scrollTo({ top: root.scrollHeight, behavior: 'instant' }))
    await page.waitForTimeout(500)
    const beforeDirect = await currentPage()
    await bench.locator('.ccp-zoom select').selectOption('100')
    const direct = await page.locator(scroll).evaluate(async root => {
      const start = performance.now()
      const scaled = () => Number(root.querySelector('[data-docx-resolved-zoom]')?.dataset.docxResolvedZoom) === 100
      while (!scaled() && performance.now() - start < 1600) await new Promise(done => requestAnimationFrame(done))
      await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))
      const from = root.scrollTop
      root.scrollTo({ top: 0, behavior: 'instant' })
      return { from, moved: root.scrollTop, scaled: scaled() }
    })
    await page.waitForTimeout(600)
    measurements.directScroll = { before: beforeDirect, ...direct, after: await currentPage() }
    checks.directScroll = beforeDirect > 2 && direct.from > 1200 && direct.moved < 2 && direct.scaled && measurements.directScroll.after === 1
    await bench.locator('.ccp-zoom select').selectOption('auto')
    await page.waitForTimeout(450)
    await page.getByRole('button', { name: '查找正文', exact: true }).click()
    const search = await exerciseSearch(page, 'SLA')
    checks.search = search.pages.length >= 2 && search.results.length >= 2
    measurements.searchPages = search.pages
    await page.getByRole('button', { name: '关闭查找' }).click()
    const lastPage = await exerciseLastPage(page, total)
    measurements.lastPage = lastPage
    checks.lastPage = Number(lastPage.topPage) === total - 1
  })
  for (const [key, pattern, response] of [
    ['wasmRetry', '**/contract-copilot.engine/docx_wasm_bg.wasm', { status: 404, body: 'Synthetic unavailable resource' }],
    ['documentRetry', '**/contract-copilot.download**', { status: 200, body: 'Synthetic invalid DOCX' }],
  ]) {
    await segment(key, async () => {
      let hits = 0
      const intercept = async route => {
        if (key === 'documentRetry' && !route.request().url().includes('sessionId=sample-a')) return route.continue()
        hits++
        return route.fulfill(response)
      }
      await page.route(pattern, intercept)
      const failure = bench.locator('[data-review-engine-failure]')
      try {
        await page.reload({ waitUntil: 'domcontentloaded' })
        await openRecord(page, 'sample-a', false)
        await failure.waitFor({ timeout: 30000 })
      } finally {
        await page.unroute(pattern, intercept)
      }
      await openNotes()
      await currentNote('1').click()
      await currentNote('1').getByText(/未关联/u).waitFor({ timeout: 3000 })
      const enabled = await rail.getByRole('button', { name: '返回审查项', exact: true }).isEnabled()
      await toReview()
      checks[key + 'Return'] = enabled && await decision() === 'R001' && await failure.isVisible()
        && await visible(bench.locator('.ccp-choice').first()) && !await rail.count()
      const fallback = await bench.getByText(/连续阅读|文字版|核对分页/u).count()
      await failure.getByRole('button', { name: '重试打开' }).click()
      await page.locator(paper).first().waitFor({ timeout: 30000 })
      await page.waitForTimeout(400)
      measurements[key] = { hits, fallback, title: await title(), total: await bench.locator('[data-review-page-count]').getAttribute('data-review-page-count') }
      checks[key] = hits > 0 && !fallback && await title() === '待复核修订稿' && !await failure.isVisible()
        && (await page.locator(scroll).innerText()).includes('软件采购与实施合同')
    })
  }

}

await run({ ...values, browserOnly: values.browser }, measure)
