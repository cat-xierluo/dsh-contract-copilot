/** Browser consumer of the built client, with an explicitly synthetic shell/data plane. */
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
const require = createRequire(import.meta.url)
const root = path.dirname(require.resolve('../package.json'))
const assets = new Map([
  ['/react.js', path.join(path.dirname(require.resolve('react/package.json')), 'umd/react.production.min.js')],
  ['/react-dom.js', path.join(path.dirname(require.resolve('react-dom/package.json')), 'umd/react-dom.production.min.js')],
  ['/client.js', path.join(root, 'lib/client.js')],
])
if (process.argv[2]) assets.set('/theme.css', path.resolve(process.argv[2]))
const html = `<!doctype html><meta charset="utf-8"><title>合同审查入口 · 隔离合成预览</title>
${process.argv[2] ? '<link rel="stylesheet" href="/theme.css">' : ''}
<style>html,body{margin:0;font:14px system-ui;background:var(--dsw-alias-bg-base,#f7f7f7);color:var(--dsw-alias-label-primary,#222)}header{padding:12px}button{font:inherit;padding:8px;margin:4px;color:inherit;background:transparent;border:1px solid var(--dsw-alias-border-l3,#aaa)}#shell{display:grid;grid-template-columns:200px 1200px;height:700px}nav{background:var(--dsw-alias-bg-layer-1,#eceef0);padding:12px;display:flex;flex-direction:column;align-items:stretch}#main{min-width:0;min-height:0;overflow:hidden}</style>
<header>合成导航外壳 + 实际插件 client 工件；没有生产 profile、模型或真实合同。
<button id="wide">宽主区 1200px</button><button id="narrow">窄主区 600px</button><button id="theme">切换亮暗</button><output id="diagnostics"></output></header>
<div id="shell"><nav aria-label="全局面板"><button aria-label="插件" data-key="plugins">插件</button><button aria-label="常驻任务" data-key="tasks">常驻任务</button></nav><main id="main"></main></div>
<script src="/react.js"></script><script src="/react-dom.js"></script>
<script>
const registrations=[];let loaded;let calls=0;let selected=null;const errors=[];
window.addEventListener('error',e=>{errors.push(e.message);showDiagnostics()});
function showDiagnostics(){document.querySelector('#diagnostics').textContent='读请求 '+calls+'；错误 '+errors.length+'；当前 '+(selected||'聊天')}
const connection={rpc:{call:async(channel,method)=>{calls++;showDiagnostics();if(channel!=='/api'||method!=='contract-copilot.state')throw Error('Unexpected synthetic request '+method);return {ok:true,value:{sessions:[]}}}}};
const reactJSX={Fragment:React.Fragment,jsx:(type,props,key)=>React.createElement(type,key===undefined?props:{...props,key}),jsxs:(type,props,key)=>React.createElement(type,key===undefined?props:{...props,key})};
window.__ModuleLoader__={load:({factory})=>{loaded=factory(name=>{if(name==='react')return React;if(name==='react/jsx-runtime')return reactJSX;throw Error('Unavailable browser module '+name)})}};
const mount=ReactDOM.createRoot(document.querySelector('#main'));
function selectPanel(key){selected=key;for(const b of document.querySelectorAll('nav button')){if(b.dataset.key===key)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current')}const entry=registrations.find(x=>x.options.name==='main'&&x.options.key===key);mount.render(entry?React.createElement(entry.component,entry.options.inject()):React.createElement('p',{},key==='tasks'?'常驻任务（合成占位）':key==='plugins'?'插件（合成占位）':'当前聊天（合成占位，Session 未切换）'));showDiagnostics()}
document.querySelectorAll('nav button').forEach(b=>b.onclick=()=>selectPanel(b.dataset.key));
document.querySelector('#wide').onclick=()=>document.querySelector('#shell').style.gridTemplateColumns='200px 1200px';
document.querySelector('#narrow').onclick=()=>document.querySelector('#shell').style.gridTemplateColumns='200px 600px';
document.querySelector('#theme').onclick=()=>document.body.toggleAttribute('data-ds-dark-theme');
</script><script src="/client.js"></script><script>
loaded.apply({effect:setup=>setup(),get:name=>name==='connection'?connection:undefined,layout:{selectPanel},slots:{inject:(_name,callback)=>callback(),register:(options,component)=>{registrations.push({options,component});return ()=>{}}}});
const panel=registrations.find(x=>x.options.name==='sidebar.panellist');
if(registrations.some(x=>x.options.name==='sidebar.footer.action')||!panel)throw Error('Wrong entry placement');
const launcher=document.createElement('button');launcher.setAttribute('aria-label',panel.options.label);launcher.dataset.key=panel.options.id;launcher.textContent=panel.options.label;launcher.onclick=()=>selectPanel(panel.options.id);document.querySelector('nav').append(launcher);selectPanel(null);
</script>`
const streams = new Set()
const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost')
  if (url.pathname === '/') { res.setHeader('Content-Type', 'text/html; charset=utf-8'); return res.end(html) }
  if (url.pathname === '/api/contract-copilot.events') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' })
    streams.add(res); req.on('close', () => streams.delete(res))
    return res.write('event: snapshot\ndata: {"sessions":[]}\n\n')
  }
  const file = assets.get(url.pathname)
  if (!file) { res.writeHead(404); return res.end() }
  try { res.setHeader('Content-Type', url.pathname === '/theme.css' ? 'text/css' : 'text/javascript'); res.end(await readFile(file)) }
  catch { res.writeHead(500); res.end('asset unavailable') }
})
server.listen(0, '127.0.0.1', () => console.log(JSON.stringify({ pid: process.pid, url: 'http://127.0.0.1:' + server.address().port, mode: 'synthetic-shell-real-client' })))
const stop = () => { for (const stream of streams) stream.end(); server.close(); server.closeAllConnections() }
process.on('SIGINT', stop); process.on('SIGTERM', stop)
