import {quizBase,questions,type Question} from './moodle.ts'
import {inspect} from './syncshare.ts'

export type Mode='stop'|'skip'|'random'
type Grant={lease:string,mode:Mode,auto:boolean}
type Ask=(op:string,message?:string,event?:string,blanks?:number)=>Promise<boolean>
type Control=HTMLInputElement|HTMLSelectElement
const delay=(ms:number)=>new Promise<void>(resolve=>setTimeout(resolve,ms))
const text=(el?:Element|null)=>el?.textContent?.replace(/\s+/g,' ').trim()||''
const choose=<T,>(items:T[])=>items[Math.floor(Math.random()*items.length)]
const filled=(c:Control)=>c.localName==='select'?(c as HTMLSelectElement).selectedIndex>0:
  c.type==='text'||c.type==='number'?!!c.value.trim():(c as HTMLInputElement).checked

export function randomize(q:Question){
  const fields=q.controls as Control[]
  if(!q.supported||!fields.length||fields.some(c=>c.matches(':disabled,[readonly]')))return false
  if(fields.every(c=>c.type==='radio')){
    if(!fields.some(filled))choose(fields).click()
    return fields.some(filled)
  }
  if(fields.every(c=>c.type==='checkbox')){
    if(fields.some(filled))return true
    const selected=fields.filter(()=>Math.random()<0.5)
    for(const c of selected.length?selected:[choose(fields)])c.click()
    return fields.some(filled)
  }
  if(fields.every(c=>c.localName==='select')){
    const todo=(fields as HTMLSelectElement[]).filter(c=>!filled(c)).map(c=>({
      c,options:[...c.options].filter(o=>o.index>0&&o.value!==''&&!o.matches(':disabled'))
    }))
    if(todo.some(x=>!x.options.length))return false
    for(const {c,options} of todo){
      c.selectedIndex=choose(options).index
      for(const type of ['input','change'])c.dispatchEvent(new c.ownerDocument.defaultView!.Event(type,{bubbles:true}))
    }
    return fields.every(filled)
  }
  return false
}
function button(form:HTMLFormElement|null,path:string){
  if(!form||form.method.toLowerCase()!=='post')return
  const url=new URL(form.action)
  const base=quizBase(new URL(form.ownerDocument.URL))
  if(!base||url.username||url.password||url.origin+url.pathname!==base+path+'.php')return
  const b=form.querySelector<HTMLElement>('[type=submit]:not(:disabled)')
  return b||undefined
}
const field=(form:HTMLFormElement|null,name:string)=>form?.querySelector<HTMLInputElement>('input[name="'+name+'"]')?.value

export function summary(doc:Document){
  const rows=[...doc.querySelectorAll('table.quizsummaryofattempt tr')].filter(r=>[...r.classList].some(c=>/^quizsummary\d+$/.test(c)))
  const missing=rows.filter(r=>!r.matches('.answersaved,.complete,.correct,.partiallycorrect,.incorrect'))
  return {count:rows.length,blanks:missing.map(r=>text(r.querySelector('td:first-child'))||'?'),
    unknown:missing.some(r=>!r.matches('.notyetanswered,.incomplete,.invalid,.unanswered'))}
}
export function review(doc:Document){
  const rows=[...doc.querySelectorAll('table.quizreviewsummary tr')]
  const value=(pattern:RegExp)=>text(rows.find(r=>pattern.test(text(r.querySelector('th'))))?.querySelector('td'))
  if(!/^(завершен[ыа]?|finished|completed)$/i.test(value(/^(состояние|state|status)$/i)))return ''
  return value(/^(оценка|grade)$/i)||value(/^(баллы|marks)$/i)||'Попытка завершена'
}
export function confirmation(doc:Document,finish:boolean){
  const pattern=finish?/^(отправить вс[её] и завершить (?:тест|попытку)|отправить вс[её] и завершить|submit all and finish)$/i:
    /^(начать попытку|начать тестирование|start attempt)$/i
  const buttons=[...doc.querySelectorAll<HTMLElement>('.modal.show button, [role=dialog] button, .moodle-dialogue button, .modal.show input[type=submit]')]
    .filter(b=>!b.matches(':disabled')&&b.getClientRects().length&&pattern.test(text(b)||(b as HTMLInputElement).value))
  return buttons.length===1?buttons[0]:null
}
async function navigate(doc:Document,b:HTMLElement,ask:Ask,finish:boolean){
  b.click()
  for(let i=0;i<32;i++){
    await delay(150)
    const confirm=confirmation(doc,finish)
    if(confirm){
      if(await ask('check')&&confirm.isConnected)confirm.click()
      return
    }
  }
  if(doc.querySelector('.modal.show,[role=dialog]:not([aria-hidden=true])'))await ask('pause','Проверь окно подтверждения Moodle и продолжи вручную.')
}
async function fallback(q:Question,label:string,mode:Mode,ask:Ask,reason:string){
  if(mode==='skip')return ask('progress',label+' · пропуск',label+' · пропущен. '+reason)
  if(mode==='random'&&await ask('check')&&randomize(q))return ask('progress',label+' · случайный выбор',label+' · случайный ответ')
  await ask('pause',label+' · '+reason+' Ответь вручную и нажми «Продолжить».')
  return false
}
async function answer(doc:Document,url:URL,grant:Grant,ask:Ask){
  const form=doc.querySelector<HTMLFormElement>('form#responseform')
  const go=form?.querySelector<HTMLElement>('[name=next][type=submit]:not(:disabled)')
  const list=questions(doc)
  let waitUntil=0
  if(!go||!button(form,'processattempt')||field(form,'attempt')!==url.searchParams.get('attempt')||
     !list.length||doc.querySelector('.que.invalid'))return ask('pause','Проверь форму и сообщения Moodle.')
  for(const [i,q] of list.entries()){
    const num=text(doc.querySelectorAll('.que')[i].querySelector('.qno'))||String(i+1)
    const label='Вопрос '+num+' · '+q.label
    if(!await ask('progress',label))return
    const fields=q.controls as Control[]
    const answered=()=>fields.length>0&&(fields.every(c=>c.type==='radio'||c.type==='checkbox')?fields.some(filled):fields.every(filled))
    if(answered())continue
    let reason=q.supported?'Часть полей уже заполнена.':'Не удалось определить поля ответа.'
    if(q.supported&&!fields.some(filled)){
      let data=await inspect(doc,q)
      // SyncShare loads for the whole page. Share the initial wait across questions.
      waitUntil ||= Date.now()+7200
      const deadline=q.type==='shortanswer'?Date.now()+7200:waitUntil
      while(Date.now()<deadline && (['missing','icon','count'].includes(data.preview.trace.status)||
        q.type==='shortanswer'&&['binding','ambiguous'].includes(data.preview.trace.status)||
        data.preview.trace.status==='ambiguous'&&!data.preview.trace.probes?.length)){
        await delay(300)
        if(!await ask('check'))return
        if(fields.some(filled))break
        data=await inspect(doc,q)
      }
      if(answered())continue
      if(data.apply){
        if(!await ask('check'))return
        if(!data.apply())return ask('pause',label+' · проверь введённый ответ.')
        continue
      }
      reason=data.preview.message
    }
    if(!await fallback(q,label,grant.mode,ask,reason))return
  }
  await delay(450)
  if(go.isConnected&&await ask('next','Сохраняю страницу ответов'))go.click()
}
export async function drive(doc:Document,url:URL,grant:Grant,ask:Ask){
  const page=url.pathname.split('/').pop()
  if(page==='view.php'){
    const form=doc.querySelector<HTMLFormElement>('form[action*="startattempt.php"]')
    const start=button(form,'startattempt')
    if(!start){
      if(doc.querySelector('.quizattempt,.quizinfo,.quizattemptsummary,.quizattemptcounts,.quizattempts,[data-region="quiz-attempt-summary"]'))
        return ask('unavailable','Нет доступной кнопки начала')
      return ask('pause','Не удалось найти начало теста. Проверь доступность.')
    }
    const label=text(start)||(start as HTMLInputElement).value
    if(/продолжить|continue/i.test(label))return ask('pause','Есть незавершённая попытка. Пропусти тест или закончи её вручную.')
    if(field(form,'cmid')!==url.searchParams.get('id')||!/^(пройти тест|начать попытку|начать тестирование|пройти тест заново|пройти тест снова|повторить попытку|attempt quiz(?: now)?|re-attempt quiz)$/i.test(label))
      return ask('pause','Проверь условия начала попытки в Moodle.')
    if(await ask('start','Начинаю попытку'))await navigate(doc,start,ask,false)
  }else if(page==='attempt.php')return answer(doc,url,grant,ask)
  else if(page==='summary.php'){
    const form=doc.querySelector<HTMLFormElement>('#frm-finishattempt')
    const send=button(form,'processattempt')
    const {count,blanks,unknown}=summary(doc)
    if(!send||!count||unknown||field(form,'attempt')!==url.searchParams.get('attempt')||field(form,'finishattempt')!=='1')
      return ask('pause','Не удалось проверить сводку. Проверь её вручную.')
    if(blanks.length&&!grant.auto)return ask('pause','Без ответа № '+blanks.join(', ')+'. Вернись к вопросам, заполни их и нажми «Продолжить».')
    if(await ask('submit','Завершаю попытку. Пропусков · '+blanks.length,undefined,blanks.length))await navigate(doc,send,ask,true)
  }else if(page==='review.php'){
    const grade=review(doc)
    return grade?ask('done',grade):ask('pause','Не удалось подтвердить результат. Проверь статус попытки.')
  }
}

export function startRunner(){
  if(location.protocol!=='https:'||!/\/mod\/quiz\/(view|attempt|summary|review)\.php$/.test(location.pathname))return
  const send=<T=boolean>(op:string,data:object={})=>chrome.runtime.sendMessage<T>({channel:'chill-run',op,...data})
  let generation=0
  async function run(){
    const token=++generation
    const grant=await send<Grant|false>('enter',{message:'Проверяю страницу Moodle'})
    if(!grant||!grant.lease||token!==generation)return
    const ask:Ask=async(op,message,event,blanks)=>token===generation&&
      await send(op,{lease:grant.lease,message,event,blanks})===true
    try{
      await delay(400)
      if(await ask('check'))await drive(document,new URL(location.href),grant,ask)
    }catch{await ask('pause','Ошибка страницы. Проверь текущий вопрос и продолжи вручную.')}
  }
  chrome.runtime.onMessage.addListener((msg,sender,reply)=>{
    if(sender.id===chrome.runtime.id&&(msg as {channel?:string})?.channel==='chill-kick'){
      reply(true)
      void run().catch(()=>{})
    }
  })
  window.addEventListener('pagehide',()=>{generation++})
  void run().catch(()=>{})
}
