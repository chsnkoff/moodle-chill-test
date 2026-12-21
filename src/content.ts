import {grades,questions,quizBase,type Quiz} from './moodle.ts'
import {recorder,type Report} from './diagnostics.ts'
import {inspect,guide,type Preview} from './syncshare.ts'
import {startRunner} from './runner.ts'
startRunner()
export type Page =
  | {kind:'grades',base:string,course:string,items:Quiz[]}
  | {kind:'attempt',items:{label:string,count:number,supported:boolean}[],report?:Report,preview?:Preview,ticket?:string}
  | {kind:'other'}
let session:ReturnType<typeof recorder>|undefined
let result:Awaited<ReturnType<typeof inspect>>|undefined
let ticket:string|undefined
let checking=false
let guided:ReturnType<typeof guide>
function handle(command:string):Page {
  const base=quizBase(new URL(location.href))
  if(!base)return {kind:'other'}
  if(location.pathname.endsWith('/grade/report/user/index.php')){
    return {kind:'grades',base,course:new URL(location.href).searchParams.get('id')||'',items:grades(document)}
  }
  if(location.pathname.endsWith('/mod/quiz/attempt.php')){
    const list=questions(document)
    if(command==='record' && list.length){
      session?.stop()
      session=recorder(document,list)
    }
    if(command==='stop')session?.stop()
    return {kind:'attempt',items:list.map(q=>({label:q.label,count:q.controls.length,supported:q.supported})),report:session?.report(),preview:result?.preview,ticket}
  }
  return {kind:'other'}
}
chrome.runtime.onMessage.addListener((msg,sender,reply)=>{
  if(sender.id!==chrome.runtime.id || typeof msg!=='string')return
  if(['scan','record','stop'].includes(msg)){reply(handle(msg));return}
  if(!location.pathname.endsWith('/mod/quiz/attempt.php'))return
  const list=questions(document)
  if(msg==='guide'&&!checking&&list.length===1&&result?.preview.trace.status==='binding'){
    const started=guide(document,list[0],result.preview.trace,data=>{
      result=data
      guided=undefined
      if(data.apply)ticket=crypto.randomUUID()
    })
    if(started){
      guided=started
      result={preview:started.preview,apply:undefined}
    }else result.preview.message='Обнови проверку подсказок. Количество значков или меню изменилось.'
    reply(handle('scan'))
    return
  }
  const native=msg==='hover'&&chrome.runtime.getManifest().permissions?.includes('debugger')
  if((msg==='preview'||native)&&!checking&&list.length===1){
    guided?.stop()
    guided=undefined
    checking=true
    result=undefined
    ticket=undefined
    inspect(document,list[0],native?(op,x,y)=>chrome.runtime.sendMessage({channel:'chill-hover',op,x,y}):undefined).then(data=>{
      result=data
      if(data.apply)ticket=crypto.randomUUID()
    }).catch(()=>{
      result={apply:undefined,preview:{ready:false,rows:[],message:'Ошибка чтения меню. Повтори диагностику.',trace:{menus:0,icons:0,links:[],status:'error'}}}
    }).finally(()=>{checking=false;reply(handle('scan'))})
    return true
  }
  if(msg.startsWith('fill:') && ticket && msg==='fill:'+ticket && result?.apply){
    ticket=undefined
    let done=false
    try {done=list.length===1 && result.apply()}catch {done=false}
    result.apply=undefined
    result.preview.ready=false
    result.preview.message=done?'Вопрос заполнен. Тест не отправлен.':'Проверь поля вручную. Заполнение не подтверждено.'
  }
  reply(handle('scan'))
})
window.addEventListener('pagehide',()=>{session?.stop();guided?.stop();result=undefined;ticket=undefined})
