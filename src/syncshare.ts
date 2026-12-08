import {shadow} from './diagnostics.ts'
import type {Question} from './moodle.ts'

const clean=(s:string|null|undefined)=>(s??'').replace(/\s+/g,' ').trim()
const norm=(s:string|null|undefined)=>clean(s).toLowerCase()
type Hint={text:string,score:number}
type Field=HTMLInputElement|HTMLSelectElement
type Change={field:Field,value:string,description:string,score:number}
export type Trace={menus:number,icons:number,links:number[],status:string,probes?:string[],manual?:number[]}
export type Preview={rows:string[],message:string,trace:Trace,ready:boolean}
const children=(e:Element,tag:string)=>[...e.children].filter(c=>c.localName===tag)

// The order of menus under body is unrelated to the order of Moodle controls.
export function menus(root:ShadowRoot){
  const found:Element[]=[]
  for(const ul of root.querySelectorAll('ul')){
    const parts=children(ul,'li')
    if(parts.some(li=>children(li,'span').some(s=>/^(рекомендации|recommendations)$/.test(norm(s.textContent)))))found.push(ul)
  }
  return found
}
export function winner(menu:Element):Hint|null{
  const header=children(menu,'li').find(li=>children(li,'span').some(s=>/^(рекомендации|recommendations)$/.test(norm(s.textContent))))
  const list=header&&children(header,'ul')[0]
  if(!list)return null
  const hints:Hint[]=[]
  for(const item of children(list,'li')){
    const text=children(item,'span')[0]?.textContent?.trim()
    const badge=children(item,'div')[0]?.querySelector('span')
    const match=clean(badge?.textContent).match(/^(\d{1,3}(?:[.,]\d+)?)\s*%$/)
    if(!text||!match||/^(нет данных|нет ответов|нет рекомендаций|no data)$/i.test(text))return null
    const score=Number(match[1].replace(',','.'))
    if(score>100)return null
    hints.push({text,score})
  }
  hints.sort((a,b)=>b.score-a.score)
  if(!hints.length||hints[0].score===hints[1]?.score)return null
  return hints[0]
}
function choiceLabel(field:Field){
  const row=field.parentElement
  const label=row?.querySelector('.flex-fill, [data-region="answer-label"], label, .ml-1') ?? field.labels?.[0]
  if(!label)return ''
  const copy=label.cloneNode(true) as Element
  copy.querySelectorAll('.answernumber,.sr-only,.accesshide').forEach(e=>e.remove())
  return clean(copy.textContent)
}
function boolean(s:string){
  if(/^(true|верно|правда|да)$/.test(norm(s)))return true
  if(/^(false|неверно|ложь|нет)$/.test(norm(s)))return false
  return null
}
export function resolve(q:Question,hints:Hint[]):Change[]|null{
  if(!q.supported||!hints.length)return null
  const fields=q.controls as Field[]
  const first=fields[0]
  if(!first || fields.some(c=>c.matches(':disabled,[readonly]')))return null
  if(first.type==='radio'){
    if(hints.length!==1)return null
    const hint=hints[0]
    const matches=fields.filter(c=>{
      const label=choiceLabel(c)
      return norm(label)===norm(hint.text) || (q.type==='truefalse' && boolean(label)!==null && boolean(label)===boolean(hint.text))
    })
    if(matches.length!==1)return null
    const field=matches[0]
    return [{field,value:'1',score:hint.score,description:'Вариант '+(fields.indexOf(field)+1)+' · '+choiceLabel(field)}]
  }
  if(hints.length!==fields.length)return null
  const changes:Change[]=[]
  for(const [i,field] of fields.entries()){
    const {text,score}=hints[i]
    if(field.type==='checkbox'){
      const b=boolean(text)
      if(b===null)return null
      changes.push({field,value:b?'1':'0',score,description:'Вариант '+(i+1)+' · '+(b?'Отметить':'Не отмечать')})
    }else if(field.localName==='select'){
      const options=[...(field as HTMLSelectElement).options].filter(o=>o.index>0&&!o.disabled&&norm(o.text)===norm(text))
      if(options.length!==1)return null
      changes.push({field,value:options[0].value,score,description:'Строка '+(i+1)+' · '+options[0].text})
    }else if(field.type==='text' && text.trim() && !/[\r\n]/.test(text)){
      const max=(field as HTMLInputElement).maxLength
      if(max>=0 && text.length>max)return null
      changes.push({field,value:text,score,description:text})
    }else return null
  }
  if(first.type==='checkbox'&&!changes.some(c=>c.value==='1'))return null
  return changes
}

function icons(q:Question){
  const isRadio=q.controls[0].matches('input[type=radio]')
  return (isRadio?q.controls.slice(0,1):q.controls).map(c=>{
    const host=isRadio?c.closest('.answer'):q.type==='match'?c.closest('tr')?.querySelector('td.text'):c.parentElement
    if(!host)return null
    const icons:Element[]=[]
    for(const node of [host,...host.querySelectorAll('p,span,div')]){
      const icon=shadow(node)?.querySelector('span > svg')
      if(icon)icons.push(icon)
    }
    return icons.length===1?icons[0]:null
  })
}
const wait=(ms:number)=>new Promise<void>(done=>setTimeout(done,ms))
function hover(icon:Element,enter:boolean,outer=false){
  const view=icon.ownerDocument.defaultView!
  const rect=icon.getBoundingClientRect()
  const init={clientX:rect.left+rect.width/2,clientY:rect.top+rect.height/2,view,pointerType:'mouse',isPrimary:true,pointerId:1}
  const target=outer?icon.parentElement!:icon
  const chain=outer?[target]:[icon.parentElement!,icon]
  for(const prefix of ['pointer','mouse']){
    const EventClass=prefix==='pointer'&&view.PointerEvent?view.PointerEvent:view.MouseEvent
    target.dispatchEvent(new EventClass(prefix+(enter?'over':'out'),{...init,bubbles:true,composed:true}))
    for(const el of enter?chain:[...chain].reverse())el.dispatchEvent(new EventClass(prefix+(enter?'enter':'leave'),init))
    if(enter)target.dispatchEvent(new EventClass(prefix+'move',{...init,bubbles:true,composed:true}))
  }
}
// The outer list can retain a layout box when the menu is closed.
function opened(all:Element[]){
  return all.filter(menu=>{
    const header=menu.querySelector(':scope > li > span:nth-child(2)') ??
      [...menu.querySelectorAll(':scope > li > span')].find(s=>/^(рекомендации|recommendations)$/.test(norm(s.textContent)))
    return !!header?.getClientRects().length
  })
}
async function probe(icon:Element,all:Element[],log:string[]){
  const visible=()=>opened(all)
  async function until(predicate:()=>boolean){
    for(let i=0;i<24;i++){
      if(predicate())return true
      await wait(50)
    }
    return false
  }
  for(const outer of [false,true]){
    if(!await until(()=>!visible().length)){log.push('already-open');return null}
    const source=outer?'span':'svg'
    try{
      hover(icon,true,outer)
      if(!await until(()=>visible().length===1)){log.push(source+':timeout');continue}
      const menu=visible()[0]
      await wait(120)
      if(visible().length!==1||visible()[0]!==menu){log.push(source+':unstable');return null}
      log.push(source+':ok')
      return menu
    }finally{hover(icon,false,outer)}
  }
  return null
}
function empty(q:Question){
  return (q.controls as Field[]).every(c=>{
    if(!c.isConnected||c.matches(':disabled,[readonly]'))return false
    if(c.localName==='select')return (c as HTMLSelectElement).selectedIndex===0
    return c.type==='text'?c.value==='':!(c as HTMLInputElement).checked
  })
}
type Move=(op:'begin'|'move'|'end',x?:number,y?:number)=>Promise<string>

async function nativeProbe(icon:Element,all:Element[],move:Move,log:string[]){
  const view=icon.ownerDocument.defaultView!
  const fail=(reason:string)=>{log.push('chrome:'+reason);return null}
  const away=await move('move',2,2)
  if(away!=='ok')return fail(away)
  for(let n=0;n<30 && opened(all).length;n++)await wait(50)
  if(opened(all).length)return fail('already-open')
  let r=icon.getBoundingClientRect()
  if(r.top<90||r.bottom>view.innerHeight-30||r.left<0||r.right>view.innerWidth){
    icon.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'})
    await wait(180)
    r=icon.getBoundingClientRect()
  }
  const x=r.left+r.width/2,y=r.top+r.height/2
  if(!icon.isConnected||!r.width||!r.height||x<0||y<0||x>=view.innerWidth||y>=view.innerHeight)return fail('outside')
  if(opened(all).length)return fail('interference')
  const span=icon.parentElement!
  const response=await move('move',x,y)
  if(response!=='ok')return fail(response)
  let last:Element|undefined
  let stable=0,hit=false
  for(let n=0;n<32;n++){
    await wait(50)
    const over=span.matches(':hover')||icon.matches(':hover')
    if(over)hit=true
    const shown=opened(all)
    if(!over||shown.length!==1){last=undefined;stable=0;continue}
    if(last!==shown[0]){last=shown[0];stable=0}
    if(++stable>=4){
      log.push('chrome:ok')
      return last
    }
  }
  return fail(hit?'timeout':'miss')
}

export async function inspect(doc:Document,q:Question,move?:Move){
  const root=shadow(doc.body)
  const all=root?menus(root):[]
  const targets=q.supported?icons(q):[]
  const trace:Trace={menus:all.length,icons:targets.filter(Boolean).length,links:[],status:'pending',probes:[]}
  function failed(status:string,message:string){
    trace.status=status
    return {preview:{trace,rows:[],message,ready:false} as Preview,apply:undefined}
  }
  if(!q.supported)return failed('unsupported','Тип вопроса не поддерживается.')
  if(!all.length)return failed('missing','Меню SyncShare не найдено. Дождись загрузки и повтори проверку.')
  if(!targets.every((icon):icon is Element=>!!icon))return failed('icon','Не найден однозначный значок для каждого поля.')
  if(all.length!==targets.length)return failed('count','Число меню не совпадает с числом полей. Дождись загрузки и повтори проверку.')
  const linked:Element[]=[]
  const native=all.length>1?move:undefined
  if(native){
    const status=await native('begin')
    trace.probes!.push('begin:'+status)
    if(status!=='ok')return failed('binding','Не удалось подключиться к активной вкладке. Закрой DevTools или используй ручное сопоставление.')
  }
  try{
    for(const icon of targets){
      const menu=all.length===1?all[0]:native?
        await nativeProbe(icon,all,native,trace.probes!):await probe(icon,all,trace.probes!)
      trace.links.push(menu?all.indexOf(menu)+1:0)
      if(!menu||linked.includes(menu))return failed('binding','Не удалось однозначно связать поле №'+trace.links.length+' с меню. Можно сопоставить значки вручную.')
      linked.push(menu)
    }
  }finally{
    if(native){
      await native('move',2,2).catch(()=>{})
      await native('end').catch(()=>{})
    }
  }
  return prepared(q,linked,trace)
}

function prepared(q:Question,linked:Element[],trace:Trace){
  const doc=q.controls[0].ownerDocument
  function read(){
    const hints=linked.map(winner)
    if(!hints.every((h):h is Hint=>!!h))return null
    return resolve(q,hints)
  }
  const changes=read()
  if(!changes){
    trace.status='ambiguous'
    return {preview:{trace,rows:[],message:'Нет однозначной рекомендации для всего вопроса.',ready:false} as Preview,apply:undefined}
  }
  const ready=empty(q)
  trace.status=ready?'ready':'occupied'
  const preview:Preview={trace,ready,rows:changes.map(c=>c.description+' · '+c.score+'%'),
    message:ready?'Проверь рекомендации перед заполнением.':'Вопрос уже заполнен или недоступен. Расширение не меняло ответы.'}
  function apply(){
    const fresh=read()
    if(!changes||!fresh||!empty(q)||!ready||linked.some(m=>!m.isConnected)||
      fresh.length!==changes.length||fresh.some((c,i)=>c.field!==changes[i].field||c.value!==changes[i].value||c.score!==changes[i].score))return false
    for(const {field,value} of fresh){
      if(field.type==='radio'||field.type==='checkbox'){
        if(value==='1')field.click()
      }else{
        field.value=value
        for(const type of ['input','change'])field.dispatchEvent(new doc.defaultView!.Event(type,{bubbles:true}))
      }
    }
    return fresh.every(({field,value})=>field.type==='radio'||field.type==='checkbox'?(field as HTMLInputElement).checked===(value==='1'):field.value===value)
  }
  return {preview,apply:ready?apply:undefined}
}

// Listen inside each icon's own root. Neither cursor height nor menu index
// identifies a row. A new menu must appear while that exact icon is held.
export function guide(doc:Document,q:Question,previous:Trace,finish:(r:ReturnType<typeof prepared>)=>void){
  const root=shadow(doc.body)
  const all=root?menus(root):[]
  const targets=icons(q)
  if(!root||targets.length<2||targets.length!==all.length||!targets.every((i):i is Element=>!!i))return
  const trace:Trace={...previous,status:'guiding',manual:targets.map(()=>0)}
  const mapping=trace.manual!
  const preview:Preview={trace,ready:false,rows:[],message:''}
  const remove:(()=>void)[]=[]
  let active=-1, candidate=-1, since=0, idle=false, done=false
  function progress(){
    const count=mapping.filter(Boolean).length
    preview.message='Распознано '+count+' из '+mapping.length+'. Наведи курсор на значок у поля №'+(mapping.indexOf(0)+1)+' до появления отметки. Уведи курсор и дождись закрытия меню.'
    preview.rows=mapping.map((id,i)=>(id?'✓ ':'○ ')+'Поле '+(i+1))
  }
  function stop(){
    done=true
    clearInterval(timer)
    clearTimeout(limit)
    remove.forEach(fn=>fn())
  }
  function fail(message:string){
    stop()
    trace.status='binding'
    preview.message=message
    finish({preview,apply:undefined})
  }
  function tick(){
    if(done)return
    if(all.some(m=>!m.isConnected)||targets.some(i=>!i?.isConnected)){
      fail('Меню изменилось. Повтори проверку.')
      return
    }
    const shown=opened(all)
    if(active<0){idle=shown.length===0;return}
    if(shown.length!==1){candidate=-1;return}
    const index=all.indexOf(shown[0])
    if(index!==candidate){candidate=index;since=Date.now();return}
    if(Date.now()-since<250)return
    const id=index+1
    if(mapping.some((v,i)=>v===id&&i!==active) || (mapping[active]&&mapping[active]!==id)){
      fail('Один значок связан с разными полями. Повтори проверку, дожидаясь закрытия каждого меню.')
      return
    }
    mapping[active]=id
    active=-1
    progress()
    if(mapping.every(Boolean)){
      stop()
      trace.links=[...mapping]
      finish(prepared(q,mapping.map(i=>all[i-1]),trace))
    }
  }
  targets.forEach((icon,i)=>{
    const span=icon.parentElement!
    const enter=()=>{
      if(!idle)return
      idle=false
      active=i
      candidate=-1
    }
    const leave=()=>{if(active===i)active=-1}
    span.addEventListener('pointerenter',enter,true)
    span.addEventListener('pointerleave',leave)
    remove.push(()=>{
      span.removeEventListener('pointerenter',enter,true)
      span.removeEventListener('pointerleave',leave)
    })
  })
  const timer=setInterval(tick,50)
  const limit=setTimeout(()=>fail('Время сопоставления истекло. Можно начать заново.'),90000)
  progress()
  tick()
  return {stop,preview}
}
