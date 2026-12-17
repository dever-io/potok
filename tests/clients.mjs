// Executable stand-ins for the official CLIs. Never contact a provider in tests.
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
export async function mockClients(dir) {
  const script =
    '#!' +
    process.execPath +
    '\n' +
    String.raw`
const fs=require('node:fs')
const path=require('node:path')
const client=path.basename(process.argv[1])
const args=process.argv.slice(2)
function line(event){ console.log(JSON.stringify(event)) }
if(process.env.OPENAI_API_KEY||process.env.ANTHROPIC_API_KEY||process.env.XAI_API_KEY)process.exit(3)
if(client==='grok' && args[0]==='--version'){
  console.log(fs.existsSync(path.join(__dirname,'obsolete'))?'grok 0.2.93':'grok 1.0.13')
  process.exit(0)
}
if(client==='grok' && args.join(' ')==='update --stable'){
  fs.unlinkSync(path.join(__dirname,'obsolete'))
  process.exit(0)
}
if(args.includes('status')){
  const api=fs.existsSync(path.join(__dirname,'api'))
  if(client==='codex')console.error(api?'Logged in using an API key':'Logged in using ChatGPT')
  if(client==='claude')line({loggedIn:true,authMethod:api?'api':'claude.ai',apiProvider:'firstParty',subscriptionType:'max'})
  process.exit(0)
}
if(args.includes('login'))process.exit(0)
const text=fs.readFileSync(client==='grok'?args[args.indexOf('--prompt-file')+1]:0,'utf8')
const payload=JSON.parse(text.split('\n').at(-1))
if(!payload.title)process.exit(4)
if(client==='codex'&&(!args.includes('read-only')||!args.includes('--ignore-user-config')))process.exit(4)
if(client==='claude'&&(!args.includes('--restricted')||!args.includes('--strict-mcp-config')))process.exit(4)
if(client==='grok'&&(!args.includes('dontAsk')||!args.includes('--no-subagents')))process.exit(4)
fs.appendFileSync(path.join(__dirname,'starts'),payload.title+'\n')
const proposal=(name,titles)=>({name,tasks:titles.map((title,i)=>({
  title,description:'Проверяемый результат · '+title,role:i===0?'ChatGPT':'human',depends:i===0?[]:i===titles.length-1?[1,2]:[1]
}))})
const answer=payload.title==='План проекта'&&payload.mode?JSON.stringify({variants:[
 proposal('Быстрый старт',['Собрать макет','Создать страницу','Принять результат']),
 proposal('Полный план',['Обсудить идею','Подготовить тексты','Подобрать фото','Проверить в браузере','Открыть сайт'])
]}):'Готово · '+payload.title+' · '+payload.inputs.map(i=>i.result).join(' ')
if(client==='codex')line({type:'turn.started'})
if(client==='claude')line({type:'stream_event',event:{delta:{type:'text_delta',text:'Ответ'}}})
if(client==='grok')line({type:'text',data:answer})
line({type:'thought',data:'HIDDEN-TEST-CONTENT'})
if(client==='codex'&&payload.title==='Quota test'){
  line({type:'turn.failed',error:{message:'You have hit your usage limit.'}})
  process.exit(1)
}
if(payload.title==='Code example') {
  const data=String.fromCharCode(96).repeat(3)
  if(client==='claude')line({type:'result',subtype:'success',result:'app.py\n'+data+'python\nprint(42)\n'+data})
  process.exit(0)
}
if(payload.title==='fail'){
  line({type:'error',message:'429 HIDDEN-TEST-CONTENT'})
  process.exit(1)
}
setTimeout(()=>{
  if(client==='codex'){
    line({type:'item.completed',item:{type:'agent_message',text:answer}})
    line({type:'turn.completed'})
  }
  if(client==='claude')line({type:'result',subtype:'success',result:answer})
  if(client==='grok')line({type:'end',stopReason:'end_turn'})
},payload.title==='long'?30000:payload.title==='Браузерный тест'?1900:320)
`
  for (const name of ['codex', 'claude', 'grok']) await writeFile(join(dir, name), script, { mode: 0o700 })
  return {
    NODE_ENV: 'test',
    POTOK_TEST_CLIENTS: dir,
    HOME: dir,
    OPENAI_API_KEY: 'not-a-key',
    ANTHROPIC_API_KEY: 'not-a-key',
    XAI_API_KEY: 'not-a-key',
  }
}
