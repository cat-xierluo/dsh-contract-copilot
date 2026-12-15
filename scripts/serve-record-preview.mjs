/** Isolated synthetic shell/credentials, real compiled Host/Client and synthetic DOCX. */
import { createServer } from 'node:http'
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import path from 'node:path'
import { SessionStore } from '../lib/session.js'
import { workbenchRpcResponse, workbenchEventsResponse, workbenchDownloadResponse } from '../lib/host-api.js'
const require = createRequire(import.meta.url)
const root = path.dirname(require.resolve('../package.json'))
const data = path.resolve(process.argv[2] ?? '.runtime/record-preview')
const sessionsDir = process.env.CC_SESSIONS_DIR ? path.resolve(process.env.CC_SESSIONS_DIR) : path.join(data, 'sessions')
await mkdir(data, { recursive: true })
const config = { skillRoot: data, sessionsDir, pythonExecutable: '/usr/bin/python3', injectProgress: false, workbench: { enabled: true, analysisContractTextMaxChars: 40000 } }
const store = new SessionStore(config.sessionsDir)
if (!process.env.CC_SESSIONS_DIR && !existsSync(path.join(data, '.seeded'))) {
  execFileSync('/usr/bin/python3', ['-c', String.raw`
import zipfile,sys
from xml.sax.saxutils import escape
p=sys.argv[1]
paras=''.join('<w:p><w:r><w:t>'+escape('第%d条 合成合同：仅用于隔离界面测试。付款、验收与违约处理应在双方约定期限内完成。'%i)+'</w:t></w:r></w:p>' for i in range(1,90))
table='<w:tbl><w:tblPr><w:tblW w:w="9000" w:type="dxa"/></w:tblPr><w:tblGrid><w:gridCol w:w="4500"/><w:gridCol w:w="4500"/></w:tblGrid><w:tr>'+''.join('<w:tc><w:tcPr><w:tcW w:w="4500" w:type="dxa"/></w:tcPr><w:p><w:r><w:t>'+escape('合同表格中的长内容 '*12)+'</w:t></w:r></w:p></w:tc>' for _ in range(2))+'</w:tr></w:tbl>'
with zipfile.ZipFile(p,'w',zipfile.ZIP_DEFLATED) as z:
 z.writestr('[Content_Types].xml','<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')
 z.writestr('_rels/.rels','<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>')
 z.writestr('word/document.xml','<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>'+paras+table+'<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr></w:body></w:document>')
 z.writestr('word/_rels/document.xml.rels','<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"/>')
`, path.join(data, 'synthetic.docx')])
  await writeFile(path.join(data, 'corrupt.docx'), 'synthetic invalid ZIP')
  store.create(path.join(data, 'missing.docx'), '文件缺失示例')
  store.create(path.join(data, 'corrupt.docx'), '损坏文档示例')
  store.create(path.join(data, 'synthetic.docx'), '合成合同 · 可渲染')
  await writeFile(path.join(data, '.seeded'), 'synthetic only')
}
const original = await readFile(path.join(root, 'scripts/serve-workbench-preview.mjs'), 'utf8')
let html = original.slice(original.indexOf('const html = `') + 14, original.indexOf('`\nconst streams'))
html = html.replace(/\$\{process\.argv\[2\] \? '[^\n]+? : ''\}/g, '')
html = html.replace("const connection={rpc:{call:async(channel,method)=>{calls++;showDiagnostics();if(channel!=='/api'||method!=='contract-copilot.state')throw Error('Unexpected synthetic request '+method);return {ok:true,value:{sessions:[]}}}}};", "const connection={rpc:{call:async(channel,method,payload,options)=>{calls++;showDiagnostics();const response=await fetch(channel+'/'+method,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({type:'client-request',rpcId:crypto.randomUUID(),method,payload}),signal:options?.signal});return (await response.json()).result}}};")
html = html.replace('合成导航外壳 + 实际插件 client 工件', '合成导航外壳/传输 + 实际 Host/Client 工件 + 合成 DOCX')
const assets = new Map([
 ['/react.js', path.join(path.dirname(require.resolve('react/package.json')), 'umd/react.production.min.js')],
 ['/react-dom.js', path.join(path.dirname(require.resolve('react-dom/package.json')), 'umd/react-dom.production.min.js')],
 ['/client.js', path.join(root, 'lib/client.js')],
])
const streams = new Set()
const server = createServer(async (req, res) => {
 try {
  const url = new URL(req.url, 'http://127.0.0.1')
  if (url.pathname === '/') { res.setHeader('Content-Type','text/html; charset=utf-8'); return res.end(html) }
  if (url.pathname === '/favicon.ico') { res.writeHead(204); return res.end() }
  if (url.pathname.startsWith('/api/contract-copilot.engine/')) {
   const asset = path.resolve(root, 'lib/word-engine', decodeURIComponent(url.pathname.slice('/api/contract-copilot.engine/'.length)))
   if (!asset.startsWith(path.join(root, 'lib/word-engine') + path.sep)) { res.writeHead(403); return res.end() }
   try { res.setHeader('Content-Type', asset.endsWith('.wasm') ? 'application/wasm' : 'text/javascript'); res.end(await readFile(asset)) }
   catch { res.writeHead(404); res.end() }
   return
  }
  const abort = new AbortController()
  res.on('close', () => abort.abort())
  let response
  if (url.pathname.startsWith('/api/contract-copilot.')) {
   if (url.pathname.endsWith('.events')) response = workbenchEventsResponse(new Request(url, { signal: abort.signal }), store)
   else if (url.pathname.endsWith('.download')) response = workbenchDownloadResponse(new Request(url), store)
   else {
    const chunks = []; for await (const chunk of req) chunks.push(chunk)
    response = await workbenchRpcResponse(new Request(url, { method:req.method, headers:req.headers, body:Buffer.concat(chunks), signal:abort.signal }), url.pathname.split('.').pop(), config, store, { isBusy: () => false })
   }
   res.writeHead(response.status, Object.fromEntries(response.headers))
   if (url.pathname.endsWith('.events')) streams.add(res)
   try { for await (const chunk of response.body ?? []) { if (res.destroyed) break; res.write(chunk) } }
   finally { streams.delete(res); res.end() }
   return
  }
  const file=assets.get(url.pathname)
  if (!file) { res.writeHead(404); return res.end() }
  res.setHeader('Content-Type','text/javascript'); res.end(await readFile(file))
 } catch (error) { if (!res.destroyed) { res.writeHead(500); res.end(String(error)) } }
})
server.listen(Number(process.argv[3] ?? 0),'127.0.0.1',()=>console.log(JSON.stringify({ pid:process.pid,url:'http://127.0.0.1:'+server.address().port, data, mode:'synthetic-shell-transport-real-host-client' })))
const stop=()=>{for(const stream of streams)stream.end();server.close();server.closeAllConnections()}
process.on('SIGINT',stop);process.on('SIGTERM',stop)
