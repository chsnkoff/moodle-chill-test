import React,{useEffect,useRef,useState} from 'react'
import {createRoot} from 'react-dom/client'
import {Snowflake,RefreshCw,Search,Download,ScanLine,Square,ChevronRight,CheckCheck} from 'lucide-react'
import type {Page} from './content.ts'
import type {Report} from './diagnostics.ts'
import './style.css'
import {Queue,control,modes} from './queue.tsx'
import type {Mode} from './runner.ts'

function save(report:Report,trace?:unknown){
  const blob=new Blob([JSON.stringify({...report,trace},null,2)],{type:'application/json'})
  const url=URL.createObjectURL(blob)
  const a=document.createElement('a')
  a.href=url
  a.download='chill-diagnostic-'+report.questions.map(q=>q.type+'-'+q.count).join('-')+'-'+Date.now()+'.json'
  a.click()
  setTimeout(()=>URL.revokeObjectURL(url),5000)
}

function Grades({page}:{page:Extract<Page,{kind:'grades'}>}){
  const key='selection:'+page.base+':'+page.course
  const [picked,setPicked]=useState<Set<string>|null>(null)
  const [query,search]=useState('')
  const [filter,setFilter]=useState('all')
  const [auto,setAuto]=useState(false)
  const [mode,setMode]=useState<Mode>('stop')
  const [starting,start]=useState(false)
  const [notice,setNotice]=useState('')
  const [error,setError]=useState(false)
  useEffect(()=>{
    let live=true
    Promise.all([chrome.storage.local.get(key),chrome.storage.local.get('auto'),chrome.storage.local.get('mode')]).then(([saved,settings,config])=>{
      if(!live)return
      const old=saved[key]
      const ids=Array.isArray(old)?old:page.items.filter(q=>!q.graded).map(q=>q.id)
      setPicked(new Set(page.items.filter(q=>ids.includes(q.id)).map(q=>q.id)))
      setAuto(settings.auto===true)
      if(config.mode==='skip'||config.mode==='random')setMode(config.mode)
    }).catch(()=>setError(true))
    return ()=>{live=false}
  },[key])
  function choose(ids:Set<string>){
    setPicked(ids)
    chrome.storage.local.set({[key]:[...ids]}).catch(()=>setError(true))
  }
  const visible=page.items.filter(q=>(filter==='all'||(filter==='graded')===q.graded)&&q.title.toLowerCase().includes(query.trim().toLowerCase()))
  if(!page.items.length)return <p>Тестов в таблице оценок не найдено.</p>
  return <>
    <h2>Если нет готового ответа</h2>
    <div className="tabs modes">{(Object.keys(modes) as Mode[]).map(k=><button key={k} disabled={!picked} aria-pressed={mode===k} onClick={()=>{
      setMode(k)
      chrome.storage.local.set({mode:k}).catch(()=>setError(true))
    }}>{modes[k]}</button>)}</div>
    <p>{mode==='random'?'Случайный выбор из вариантов. Если выбрать не из чего, очередь остановится.':mode==='skip'?'Чекбоксы, списки и вопросы без подсказки останутся без ответа.':'На чекбоксах, списках и вопросах без подсказки очередь ждёт твоего ответа.'}</p>
    <label><input type="checkbox" disabled={!picked} checked={auto} onChange={e=>{
      setAuto(e.target.checked)
      chrome.storage.local.set({auto:e.target.checked}).catch(()=>setError(true))
    }}/>Отправлять тесты с пропусками, даже пустые</label>
    <hr/>
    <h1>Тесты <small>{page.items.length}</small></h1>
    <p>Отмечены тесты без оценки. Доступность проверяется перед началом попытки.</p>
    <label className="search"><Search size={16}/><input type="search" placeholder="Поиск по названию" value={query} onChange={e=>search(e.target.value)}/></label>
    <div className="tabs">{[['all','Все'],['new','Без оценки'],['graded','С оценкой']].map(([k,v])=><button key={k} aria-pressed={filter===k} onClick={()=>setFilter(k)}>{v}</button>)}</div>
    <div className="row actions"><button disabled={!picked} onClick={()=>choose(new Set([...picked!,...visible.map(q=>q.id)]))}><CheckCheck size={16}/>Выбрать все ({visible.length})</button>
    <button disabled={!picked} onClick={()=>choose(new Set([...picked!].filter(id=>!visible.some(q=>q.id===id))))}>Сбросить все</button></div>
    <section className="list">{visible.map(q=><label key={q.id}>
      <input type="checkbox" disabled={!picked} checked={!!picked?.has(q.id)} onChange={e=>{
        const next=new Set(picked)
        if(e.target.checked)next.add(q.id)
        else next.delete(q.id)
        choose(next)
      }}/>
      <span>{q.title}<em>{q.graded?'Оценка · '+q.grade:'Без оценки'}</em></span>
    </label>)}{!visible.length&&<p>По этому фильтру тестов нет.</p>}</section>
    <footer>
      <button className="main" disabled={!picked?.size||starting} onClick={async()=>{
        start(true)
        const items=page.items.filter(q=>picked?.has(q.id)).map(({id,title})=>({id,title}))
        try{await control('start',{base:page.base,items,mode,auto})}catch(e){setNotice((e as Error).message)}finally{start(false)}
      }}>Начать решение · {picked?.size||0}</button>
      <p>{notice||(error?'Не удалось сохранить настройки.':'Запуск расходует попытки. Полностью заполненные тесты отправляются автоматически.')}</p>
    </footer>
  </>
}

function App(){
  const hoverBuild=chrome.runtime.getManifest?.().permissions?.includes('debugger')
  const [page,show]=useState<Page>({kind:'other'})
  const [error,warn]=useState('')
  const [busy,lock]=useState(false)
  const seq=useRef(0)
  const current=useRef<number|undefined>(undefined)
  async function send(command='scan'){
    const id=++seq.current
    if(command!=='scan')lock(true)
    try{
      const [tab]=await chrome.tabs.query({active:true,currentWindow:true})
      if(!tab?.id || (command!=='scan' && current.current!==tab.id))throw Error()
      const result=await chrome.tabs.sendMessage(tab.id,command)
      if(seq.current===id){
        current.current=tab.id
        show(result||{kind:'other'})
        warn('')
      }
    }catch{
      if(seq.current===id){
        show({kind:'other'})
        warn(command==='scan'?'':'Вкладка сменилась. Открой вопрос и повтори запись.')
      }
    }finally{if(command!=='scan')lock(false)}
  }
  const report=page.kind==='attempt'?page.report:undefined
  const guiding=page.kind==='attempt'&&page.preview?.trace.status==='guiding'
  useEffect(()=>{
    const refresh=()=>void send()
    const changed=(id:number,info:{status?:string})=>{if(info.status==='complete' && (!current.current || current.current===id))refresh()}
    refresh()
    chrome.tabs.onActivated.addListener(refresh)
    chrome.tabs.onUpdated.addListener(changed)
    return ()=>{chrome.tabs.onActivated.removeListener(refresh);chrome.tabs.onUpdated.removeListener(changed)}
  },[])
  useEffect(()=>{
    if((!report?.active&&!guiding) || busy)return
    const timer=setTimeout(()=>void send(),guiding?350:800)
    return ()=>clearTimeout(timer)
  },[page,busy])
  return <>
    <header><span className="brand"><Snowflake size={22}/>Chill Test</span><strong>0.5 · {hoverBuild?'Hover':'Тесты'}</strong><button disabled={busy} title="Обновить" aria-label="Обновить" onClick={()=>void send()}><RefreshCw size={17}/></button></header>
    <main><Queue>
    {error&&<p role="alert">{error}</p>}
    {page.kind==='grades' && <Grades page={page} key={page.base+':'+page.course+':'+page.items.map(q=>q.id).join(',')}/>}
    {page.kind==='other' && <>
      <h1>Открой Moodle</h1>
      <p>Панель работает на страницах оценок и попыток Moodle по HTTPS. Если вкладка уже была открыта при установке, обнови её.</p>
      <section><h2>Оценки <ChevronRight size={16}/></h2><p>Список тестов, выбор и настройки.</p></section>
      <section><h2>Вопрос теста <ChevronRight size={16}/></h2><p>Запись меню рекомендаций SyncShare.</p></section>
    </>}
    {page.kind==='attempt' && <>
      <h1>Рекомендации SyncShare</h1>
      <p>{guiding?'Наводи курсор по очереди на значки SyncShare. Нажимать на них не нужно.':'При проверке оставь курсор на панели. Расширение попробует открыть меню каждого поля без изменения ответов.'}</p>
      {page.items.map((q,i)=><section key={i}><h2>{q.label}<small>{q.count}</small></h2><p>{q.supported?'Полей ответа на странице · '+q.count:'Автозаполнение не поддерживается'}</p></section>)}
      {!page.items.length?<p>Нет доступных блоков вопросов. Обнови данные панели.</p>:<>
        {page.items.length===1&&page.items[0].supported?
          <button className="main" disabled={busy} onClick={()=>void send('preview')}><Search size={16}/>{busy?'Проверка…':'Проверить подсказки'}</button>:
          <p>Предпросмотр доступен для одного поддерживаемого вопроса на странице.</p>}
        {hoverBuild&&page.items.length===1&&['Несколько вариантов','Сопоставление'].includes(page.items[0].label)&&<>
          <button className="main dark" disabled={busy} onClick={()=>void send('hover')}>Навести через Chrome</button>
          <p>Chrome временно подключит отладчик к этой вкладке. Закрой DevTools, оставь курсор на панели и дождись предпросмотра. Страница может прокрутиться.</p>
        </>}
        {page.preview&&<section aria-live="polite">
          <h2>Предпросмотр <small>{page.preview.trace.menus} меню</small></h2>
          {page.preview.rows.map((row,i)=><div className="hint" key={i}>{row}</div>)}
          <p>{page.preview.message}</p>
          {page.preview.trace.status==='binding'&&<button className="main dark" disabled={busy} onClick={()=>void send('guide')}>Сопоставить вручную</button>}
          {page.preview.ready&&page.ticket&&<>
            <button className="main dark" disabled={busy} onClick={()=>void send('fill:'+page.ticket)}>Заполнить вопрос</button>
            <p>Moodle может сохранить введённые ответы автоматически. Перехода и отправки теста не будет.</p>
          </>}
        </section>}
        <h2 className="diag">Диагностика</h2>
        <p>Если подсказки не распознаны, включи запись, повтори проверку и вручную открой меню на пару секунд. Сохрани JSON до перехода на другую страницу.</p>
        <button className="main dark record" disabled={busy} onClick={()=>void send(report?.active?'stop':'record')}>
          {report?.active?<><Square size={15}/>Остановить · {report.seconds} с</>:<><ScanLine size={18}/>{report?'Записать заново':'Начать запись'}</>}
        </button>
        {report&&<section aria-live="polite">
          <h2>{report.active?'Идёт запись':'Запись завершена'}<i className={report.active?'live':''}/></h2>
          <div className="row">Shadow DOM <b>{report.roots.length}</b></div>
          <div className="row">Снимки элементов <b>{report.samples.length}</b></div>
          <p>Сохрани отчёт даже при нулевых счётчиках. Повторная запись заменит его.</p>
          <button className="main dark" onClick={()=>save(report,page.preview?.trace)}><Download size={17}/>Сохранить JSON</button>
        </section>}
      </>}
      <p>В отчёте остаются структура элементов, номера вариантов, проценты и служебные метки. Данные никуда не отправляются.</p>
    </>}
    </Queue></main>
  </>
}
createRoot(document.getElementById('root')!).render(<App/>)
