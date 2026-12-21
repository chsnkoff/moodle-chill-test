import {useEffect,useState} from 'react'
import type {Mode} from './runner.ts'
import type {Quiz} from './moodle.ts'

export const modes={stop:'Остановиться',skip:'Пропустить',random:'Случайно'}
type Item=Pick<Quiz,'id'|'title'>
type Result=Item&{base?:string,status:string,detail:string,events:string[],at:number}
type Job={id:string,index:number,items:Item[],message:string,state:'running'|'paused'|'done'|'stopped',
  tab:number|null,mode:Mode,auto:boolean,results:Result[],events:string[]}
export async function control(op:string,data:object={}){
  const res=await chrome.runtime.sendMessage<{error?:string}>({channel:'chill-control',op,...data})
  if(!res||res.error)throw Error(res?.error||'Не удалось связаться с очередью.')
}

function Results({rows}:{rows:Result[]}){
  return <div className="results">{rows.map((r,i)=><div className="hint" key={i}>
    <b>{r.status==='done'?'Завершён':r.status==='skipped'?'Пропущен':'Недоступен'}</b> · {r.title}
    {r.base&&<em>{new URL('../../',r.base).href}</em>}
    <em>{new Date(r.at).toLocaleString('ru-RU')} · {r.detail}</em>
    {r.events?.map(e=><em key={e}>{e}</em>)}
  </div>)}</div>
}

export function Queue({children}:{children:React.ReactNode}){
  const [job,setJob]=useState<Job>()
  const [history,setHistory]=useState<Result[]>([])
  const [error,warn]=useState('')
  const [busy,lock]=useState(false)
  useEffect(()=>{
    function changed(changes:Record<string,{newValue?:unknown}>,area:string){
      if(area==='session'&&changes.job)setJob(changes.job.newValue as Job)
      if(area==='local'&&changes.history)setHistory(changes.history.newValue as Result[]||[])
    }
    chrome.storage.onChanged?.addListener(changed)
    chrome.storage.session?.get('job').then(x=>setJob(x.job as Job))
    chrome.storage.local.get('history').then(x=>setHistory(x.history as Result[]||[]))
    return ()=>chrome.storage.onChanged?.removeListener(changed)
  },[])
  async function act(op:string,mode?:Mode){
    lock(true)
    warn('')
    try{await control(op,{id:job?.id,mode})}catch(e){warn((e as Error).message)}finally{lock(false)}
  }
  if(!job)return <>{children}{history.length>0&&<details><summary>История · {history.length}</summary><Results rows={history}/></details>}</>
  const ended=job.state==='done'||job.state==='stopped'
  const done=job.results.filter(r=>r.status==='done').length
  return <>
    <h1>{{running:'Прохождение',paused:'Пауза',done:'Готово',stopped:'Остановлено'}[job.state]}</h1>
    {job.state==='paused'&&<>
      <h2>Если нет готового ответа</h2>
      <div className="tabs modes">{(Object.keys(modes) as Mode[]).map(k=><button key={k} disabled={busy} aria-pressed={job.mode===k} onClick={()=>act('mode',k)}>{modes[k]}</button>)}</div>
    </>}
    <div className="row">Завершено {done} · Пропущено {job.index-done}<b>{job.index} / {job.items.length}</b></div>
    <progress max={job.items.length} value={job.index}/>
    <section aria-live="polite">
      {!ended&&<h2>{job.items[job.index]?.title}</h2>}
      <p className={job.state==='paused'?'warning':''}>{job.message}</p>
      {!ended&&<><em>Сложные вопросы · {modes[job.mode]}</em><em>Отправка с пропусками · {job.auto?'Да':'Нет'}</em></>}
      {!ended&&job.events.map(e=><em key={e}>{e}</em>)}
    </section>
    {error&&<p role="alert">{error}</p>}
    {ended?<button className="main" disabled={busy} onClick={()=>act('clear')}>Закрыть отчёт</button>:<>
      {job.state==='paused'&&job.tab!==null&&<button className="main" disabled={busy} onClick={()=>act('resume')}>Продолжить</button>}
      {job.state==='running'&&<button className="main" disabled={busy} onClick={()=>act('pause')}>Пауза</button>}
      <div className="row">
        {job.tab!==null&&<button disabled={busy} onClick={()=>act('focus')}>К тесту</button>}
        {job.state==='paused'&&<button disabled={busy} onClick={()=>act('skip')}>Пропустить тест</button>}
        <button className="danger" disabled={busy} onClick={()=>act('stop')}>Остановить</button>
      </div>
      <p>Пауза и остановка не останавливают таймер Moodle. При пропуске теста попытка может остаться открытой.</p>
    </>}
    {job.results.length>0&&<><h2>Результаты</h2><Results rows={[...job.results].reverse()}/></>}
  </>
}
