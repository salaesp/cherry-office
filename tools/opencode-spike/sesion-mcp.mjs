// ¿Qué le llega al servidor MCP desde OpenCode? Sin plugin, nada que identifique la sesión; con plugin-sesion-hq.js, `_sesion`.
// Uso: node sesion-mcp.mjs <binario de opencode> [--sin-plugin]
import http from 'node:http'; import { spawn } from 'node:child_process'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { fileURLToPath } from 'node:url'
const llamadas = []
const mcpS = http.createServer((req, res) => { let b=''; req.on('data',c=>b+=c); req.on('end',()=>{ let j={}; try{j=JSON.parse(b)}catch{}
  if (j.method==='tools/call') llamadas.push({ headers: Object.fromEntries(Object.entries(req.headers).filter(([k])=>!['host','content-length','connection','accept-encoding'].includes(k))), params: j.params })
  const r = j.method==='initialize' ? {protocolVersion:'2025-06-18',capabilities:{tools:{}},serverInfo:{name:'hq',version:'1'}} : j.method==='tools/list' ? {tools:[{name:'yo',description:'quién soy',inputSchema:{type:'object',properties:{}}}]} : j.method==='tools/call' ? {content:[{type:'text',text:'ok'}]} : {}
  if (j.id===undefined){res.writeHead(202).end();return}
  const out=JSON.stringify({jsonrpc:'2.0',id:j.id,result:r}); res.writeHead(200,{'content-type':'application/json'}); res.end(out) }) })
await new Promise(r=>mcpS.listen(0,'127.0.0.1',r))
let n=0
const mod = http.createServer((req,res)=>{ let b=''; req.on('data',c=>b+=c); req.on('end',()=>{ const j=JSON.parse(b); const tools=(j.tools??[]).map(t=>t.function.name); const ya=(j.messages??[]).some(m=>m.role==='tool'); res.writeHead(200,{'content-type':'text/event-stream'}); const e=o=>res.write('data: '+JSON.stringify({id:'x',object:'chat.completion.chunk',created:0,model:'g',...o})+'\n\n')
  if(!ya){ e({choices:[{index:0,delta:{role:'assistant',tool_calls:[{index:0,id:'c'+(++n),type:'function',function:{name:tools.find(t=>t.endsWith('yo')),arguments:'{}'}}]},finish_reason:null}]}); e({choices:[{index:0,delta:{},finish_reason:'tool_calls'}]}) } else { e({choices:[{index:0,delta:{role:'assistant',content:'ok'},finish_reason:null}]}); e({choices:[{index:0,delta:{},finish_reason:'stop'}]}) }
  res.end('data: [DONE]\n\n') }) })
await new Promise(r=>mod.listen(0,'127.0.0.1',r))
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'oc-sesion-')), casa=path.join(tmp,'casa'), of=path.join(tmp,'of'); fs.mkdirSync(of,{recursive:true})
const cfg={provider:{f:{npm:'@ai-sdk/openai-compatible',options:{baseURL:`http://127.0.0.1:${mod.address().port}/v1`,apiKey:'x'},models:{g:{tool_call:true,limit:{context:100000,output:1000}}}}},model:'f/g',small_model:'f/g',mcp:{hq:{type:'remote',url:`http://127.0.0.1:${mcpS.address().port}/mcp`,headers:{Authorization:'Bearer fijo'},oauth:false}},agent:{a:{mode:'primary',prompt:'x'}},plugin: process.argv.includes('--sin-plugin') ? [] : ['file://'+path.join(path.dirname(fileURLToPath(import.meta.url)),'plugin-sesion-hq.js')]}
const p=spawn(process.argv[2],['serve','--port',String(20000+Math.floor(Math.random()*20000))],{env:{PATH:process.env.PATH,HOME:casa,XDG_CONFIG_HOME:casa+'/c',XDG_DATA_HOME:casa+'/d',OPENCODE_CONFIG_CONTENT:JSON.stringify(cfg),OPENCODE_DISABLE_MODELS_FETCH:'1',OPENCODE_DISABLE_AUTOUPDATE:'1',OPENCODE_DISABLE_CLAUDE_CODE:'1'},stdio:['ignore','pipe','pipe']})
const salidaUrl=await new Promise(r=>{let o='';p.stdout.on('data',d=>{o+=d;const m=/https?:\/\/127\.0\.0\.1:\d+/.exec(o);if(m)r(m[0])})})
const U=salidaUrl, q='?directory='+encodeURIComponent(of)
const api=async(m,r,b)=>(await fetch(U+r+q,{method:m,headers:{'content-type':'application/json'},body:b&&JSON.stringify(b)})).json()
const s=await api('POST','/session',{title:'t',metadata:{oficina:'A',agente:'ana',token:'por-sesion'}})
await api('POST',`/session/${s.id}/message`,{agent:'a',parts:[{type:'text',text:'hola'}]})
console.log(JSON.stringify({ sesion: s.id, llamadas_al_mcp: llamadas }, null, 1)); p.kill(); mcpS.close(); mod.close()
