#!/usr/bin/env node
/** Loopback route check for the in-browser Word engine (CC-DSH-015-E0). */
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { mkdtempSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'

const PLUGIN = fileURLToPath(new URL('../', import.meta.url)).replace(/\/$/, '')
const { wordEngineAssetResponse, wordEngineAssets, wordEngineRoutePath } = await import(`${PLUGIN}/lib/word-engine-assets.js`)
const routes = new Map(wordEngineAssets().map(asset => [wordEngineRoutePath(asset), asset]))
const { WORKBENCH_ENGINE_PATH } = await import(`${PLUGIN}/lib/workbench-protocol.js`)
const docx = await readFile(join(PLUGIN, 'tests/fixtures/contract-review-012/reviewed.docx'))
const requiredExports = ['parseDocxForViewer', 'createDocxViewer', 'setWasmSource', 'initWasm', 'resolveDocxCommentLinks']

const html = `<!doctype html><meta charset="utf-8"><title>engine route</title>
<script type="module">
const out = { steps: [], failedRequests: [], checks: {} };
window.__result = out;
const nativeFetch = window.fetch.bind(window);
window.fetch = async (...args) => {
  const response = await nativeFetch(...args);
  if (!response.ok) out.failedRequests.push({ url: String(args[0]).slice(0, 140), status: response.status });
  return response;
};
try {
  const mod = await import('${WORKBENCH_ENGINE_PATH}index.js');
  out.steps.push('module');
  out.checks.moduleImported = true;
  out.exportNames = Object.keys(mod).sort();
  out.checks.requiredExports = ${JSON.stringify(requiredExports)}.every(name => typeof mod[name] === 'function');
  mod.setWasmSource('${WORKBENCH_ENGINE_PATH}docx_wasm_bg.wasm');
  const wasm = await fetch('${WORKBENCH_ENGINE_PATH}docx_wasm_bg.wasm');
  out.checks.wasm200 = wasm.status === 200;
  out.steps.push('wasm');
  const bytes = await (await fetch('/docx')).arrayBuffer();
  out.checks.document200 = true;
  const parsed = await mod.parseDocxForViewer(bytes);
  out.steps.push('parsed');
  out.checks.parsed = Boolean(parsed?.model && parsed?.package && parsed?.timings);
  const host = document.createElement('div');
  host.style.height = '600px';
  document.body.append(host);
  const viewer = mod.createDocxViewer(host, { file: bytes, mode: 'read-only', showComments: true,
    showTrackedChanges: true, revisionDisplay: 'inline', useWorker: false, defaultZoom: 'fit-width',
    renderTrackedChangeCard: () => null,
    renderCommentCard: card => {
      const element = document.createElement('div');
      element.setAttribute('data-review-comment-card', String(card.comment.commentId));
      element.textContent = card.snippet;
      return element;
    } });
  await new Promise(resolve => setTimeout(resolve, 2500));
  const surfaces = [...host.querySelectorAll('[data-docx-page-surface]')];
  const firstSurface = surfaces[0];
  const card = host.querySelector('[data-review-comment-card]');
  const leaf = surfaces.flatMap(surface => [...surface.querySelectorAll('*')])
    .filter(node => node.children.length === 0 && node.firstChild?.nodeType === 3
      && node.textContent.includes('涉及生产环境上线的项目'))
    .sort((a, b) => a.textContent.length - b.textContent.length)[0];
  let selected = '';
  if (leaf?.firstChild?.nodeType === 3) {
    const range = document.createRange();
    const start = leaf.firstChild.nodeValue.indexOf('涉及生产环境上线的项目');
    range.setStart(leaf.firstChild, start);
    range.setEnd(leaf.firstChild, start + 10);
    const selection = getSelection(); selection.removeAllRanges(); selection.addRange(range);
    selected = selection.toString(); selection.removeAllRanges();
  }
  out.viewer = {
    pages: surfaces.length,
    tracked: host.querySelectorAll('[data-docx-tracked-change]').length,
    cards: host.querySelectorAll('[data-review-comment-card]').length,
    selected,
    sample: leaf?.textContent ?? null,
    totalPages: viewer.getController?.()?.totalPages ?? null,
  };
  out.checks.pagesMounted = surfaces.length > 0;
  out.checks.totalPagesKnown = Number.isInteger(out.viewer.totalPages) && out.viewer.totalPages >= surfaces.length;
  out.checks.trackedChanges = out.viewer.tracked > 0;
  out.checks.selectionFromPaper = selected.startsWith('涉及生产环境上线的项') && Boolean(leaf?.closest('[data-docx-page-surface]'));
  out.checks.commentCardOutsideBody = Boolean(card && firstSurface
    && !card.closest('[data-docx-page-body]')
    && card.getBoundingClientRect().left >= firstSurface.getBoundingClientRect().right - 2);
  out.checks.noFailedRequests = out.failedRequests.length === 0;
  viewer.destroy();
  out.ok = Object.values(out.checks).every(Boolean);
} catch (error) {
  out.ok = false;
  out.error = String(error && error.stack || error).slice(0, 600);
}
</script>`

const server = createServer(async (request, response) => {
  const url = new URL(request.url, 'http://127.0.0.1')
  if (url.pathname === '/') {
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    return response.end(html)
  }
  if (url.pathname === '/docx') {
    response.writeHead(200, { 'content-type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' })
    return response.end(docx)
  }
  const asset = routes.get(url.pathname)
  if (asset) {
    const upstream = await wordEngineAssetResponse(asset, new Request(url))
    response.writeHead(upstream.status, Object.fromEntries(upstream.headers))
    return response.end(Buffer.from(await upstream.arrayBuffer()))
  }
  response.writeHead(404)
  response.end('not found')
})
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
let debugPort = server.address().port + 1
let chrome
let target
for (let attempt = 0; attempt < 20; attempt += 1) {
  debugPort += 1 + attempt * 7
  const profile = mkdtempSync(join(tmpdir(), 'cc015-route-chrome-'))
  chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', [
    '--headless=new', `--remote-debugging-port=${debugPort}`, `--user-data-dir=${profile}`,
    '--no-first-run', '--disable-gpu', 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'ignore'] })
  for (let poll = 0; poll < 30; poll += 1) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json()
      target = list.find(item => item.type === 'page')
      if (target && !chrome.killed) break
    } catch {}
    await delay(150)
  }
  if (target) break
  chrome.kill('SIGKILL')
}
if (!target || chrome.killed) {
  server.close()
  console.error('unable to start headless Chrome with an isolated profile')
  process.exit(2)
}
process.on('exit', () => { try { chrome.kill('SIGKILL') } catch {} })

const socket = new WebSocket(target.webSocketDebuggerUrl)
const pending = new Map()
let serial = 0
socket.addEventListener('message', event => {
  const message = JSON.parse(event.data)
  const callback = pending.get(message.id)
  if (callback) { pending.delete(message.id); message.error ? callback.reject(new Error(message.error.message)) : callback.resolve(message.result) }
})
await new Promise((resolve, reject) => { socket.addEventListener('open', resolve); socket.addEventListener('error', reject) })
const send = (method, params = {}) => new Promise((resolve, reject) => {
  const id = ++serial
  pending.set(id, { resolve, reject })
  socket.send(JSON.stringify({ id, method, params }))
})
const run = async (fn, ...args) => {
  const result = await send('Runtime.evaluate', { expression: `(${fn.toString()})(...${JSON.stringify(args)})`, awaitPromise: true, returnByValue: true })
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text)
  return result.result.value
}
await send('Runtime.enable')
await send('Page.enable')
await send('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/` })
let result
for (let attempt = 0; attempt < 100; attempt += 1) {
  result = await run(() => window.__result).catch(() => undefined)
  if (result && (result.ok || result.error)) break
  await delay(200)
}
console.log(JSON.stringify(result ?? { ok: false, error: 'page result not observed' }, null, 2))
socket.close()
chrome.kill('SIGKILL')
server.close()
process.exit(result?.ok ? 0 : 1)
