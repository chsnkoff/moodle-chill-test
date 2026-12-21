chrome.sidePanel.setPanelBehavior({openPanelOnActionClick:true})
function validBase(value){
  try{
    const url=new URL(value)
    return url.protocol==='https:' && url.pathname.endsWith('/mod/quiz/') &&
      value===url.origin+url.pathname
  }catch{return false}
}
const alarm='chill-navigation'
const get=async()=> (await chrome.storage.session.get('job')).job
// Serialize tab events and panel commands. No long-running page work in this lock.
let tail=Promise.resolve()
function serial(fn){
  const task=tail.then(fn)
  tail=task.catch(()=>{})
  return task
}
async function save(j){
  j.updated=Date.now()
  await chrome.storage.session.set({job:j})
  if(j.state==='running')await chrome.alarms.create(alarm,{when:j.updated+60000})
  else await chrome.alarms.clear(alarm)
  await chrome.action.setBadgeText({text:j.state==='paused'?'!':j.state==='running'?String(j.index+1):''})
}
async function pause(j,message){
  j.state='paused'
  j.message=message
  j.lease=null
  await save(j)
  return false
}
async function open(j){
  j.attempt=null
  j.started=false
  j.submitted=false
  j.lease=null
  j.lastPage=null
  j.page=''
  j.events=[]
  j.state='running'
  j.message='Проверяю доступность теста'
  if(j.tab==null)j.tab=(await chrome.tabs.create({url:'about:blank',active:true})).id
  await save(j)
  try{await chrome.tabs.update(j.tab,{url:j.base+'view.php?id='+j.items[j.index].id,active:true})}
  catch{await pause(j,'Не удалось открыть тест. Проверь рабочую вкладку.')}
}
async function next(j,status,detail){
  const record={...j.items[j.index],base:j.base,status,detail,events:j.events,at:Date.now()}
  j.results.push(record)
  j.index++
  j.lease=null
  const {history=[]}=await chrome.storage.local.get('history')
  await chrome.storage.local.set({history:[record,...history].slice(0,300)})
  if(j.index===j.items.length){
    j.state='done'
    j.message='Очередь завершена'
    await save(j)
  }else await open(j)
  return false
}
async function control(m,j){
  if(m.op==='start'){
    if(j&&['paused','running'].includes(j.state))return 'Очередь уже запущена.'
    if(!validBase(m.base))return 'Обнови страницу оценок Moodle.'
    if(!Array.isArray(m.items)||!m.items.length||m.items.some(i=>!/^\d+$/.test(i.id))||
       new Set(m.items.map(i=>i.id)).size!==m.items.length)return 'Проверь выбор тестов.'
    if(!['stop','skip','random'].includes(m.mode))return 'Выбери режим.'
    await open({id:crypto.randomUUID(),index:0,base:m.base,tab:null,items:m.items,mode:m.mode,auto:m.auto===true,results:[]})
    return
  }
  if(!j||m.id!==j.id)return 'Обнови панель.'
  if(m.op==='clear'&&['done','stopped'].includes(j.state))return chrome.storage.session.remove('job')
  if(!['running','paused'].includes(j.state))return
  if(m.op==='stop'){
    j.state='stopped'
    j.message='Остановлено. Открытая попытка осталась в Moodle.'
    j.lease=null
    return save(j)
  }
  if(m.op==='pause')return pause(j,'Пауза. Таймер Moodle продолжает идти.')
  if(m.op==='focus'&&j.tab!=null){await chrome.tabs.update(j.tab,{active:true});return}
  if(j.state!=='paused')return
  if(m.op==='mode'&&['stop','skip','random'].includes(m.mode)){
    j.mode=m.mode
    await chrome.storage.local.set({mode:m.mode})
    return save(j)
  }
  if(m.op==='skip')return next(j,'skipped','Пропущен вручную')
  if(m.op==='resume'){
    if(j.tab==null)return 'Вкладка закрыта. Пропусти тест или останови очередь.'
    j.state='running'
    j.message='Проверяю открытую страницу'
    j.lease=null
    j.lastPage=null
    await save(j)
    try{
      // The receiver acknowledges immediately, then requests a fresh lease.
      await chrome.tabs.sendMessage(j.tab,{channel:'chill-kick'})
    }catch{await pause(j,'Открой текущий тест в рабочей вкладке и нажми «Продолжить».')}
  }
}
async function route(m,s){
  const j=await get()
  if(m.channel==='chill-control'){
    if(s.url!==chrome.runtime.getURL('index.html'))return
    return {error:(await control(m,j))||''}
  }
  if(!j||j.state!=='running'||s.tab?.id!==j.tab||s.frameId!==0||!s.documentId)return false
  const url=new URL(s.url)
  if(!j.base||new URL('.',url).href!==j.base||!/\/(view|attempt|summary|review)\.php$/.test(url.pathname))return false
  const page=url.pathname.split('/').pop().split('.')[0]
  const cmid=url.searchParams.get(page==='view'?'id':'cmid')
  const attempt=url.searchParams.get('attempt')
  if(m.op==='enter'){
    if(cmid!==j.items[j.index].id)return pause(j,'Открыт другой тест. Проверь вкладку.')
    if(page==='view'){
      if(j.started||j.attempt)return pause(j,'Moodle вернул страницу теста. Проверь попытку вручную.')
    }else{
      if(!['attempt','summary','review'].includes(page)||!/^\d+$/.test(attempt)||!j.started||
         (j.attempt&&j.attempt!==attempt))return pause(j,'Не удалось подтвердить номер попытки.')
      j.attempt=attempt
      if(j.submitted&&page!=='review')return pause(j,'Отправка уже запрошена. Проверь результат в Moodle.')
    }
    const key=page+'/'+(url.searchParams.get('page')||'0')
    if(j.lastPage===key)return pause(j,'Страница не сменилась. Проверь ответы и продолжи вручную.')
    j.page=key
    j.doc=s.documentId
    j.lease=crypto.randomUUID()
    j.message=m.message
    await save(j)
    return {lease:j.lease,mode:j.mode,auto:j.auto}
  }
  if(!j.lease||m.lease!==j.lease||j.doc!==s.documentId||cmid!==j.items[j.index].id)return false
  if(m.op==='check')return true
  if(m.op==='pause')return pause(j,m.message)
  if(m.op==='unavailable'&&page==='view'&&!j.started)return next(j,'unavailable',m.message)
  if(m.op==='done'&&page==='review'&&attempt===j.attempt)return next(j,'done',m.message)
  if(m.op==='start'&&page==='view'&&!j.started)j.started=true
  else if(m.op==='submit'&&page==='summary'&&!j.submitted&&(m.blanks===0||j.auto))j.submitted=true
  else if(m.op==='next'&&page==='attempt'&&j.lastPage!==j.page)j.lastPage=j.page
  else if(m.op==='progress'){
    if(m.event&&!j.events.includes(m.event))j.events.push(m.event)
  }else return false
  j.message=m.message
  await save(j)
  return true
}
chrome.runtime.onMessage.addListener((m,s,reply)=>{
  if(s.id!==chrome.runtime.id||!['chill-control','chill-run'].includes(m?.channel))return
  serial(()=>route(m,s)).then(reply,()=>reply(m.channel==='chill-control'?{error:'Ошибка очереди. Проверь рабочую вкладку.'}:false))
  return true
})
chrome.tabs.onRemoved.addListener(id=>serial(async()=>{
  const j=await get()
  if(j?.tab===id&&['running','paused'].includes(j.state)){
    j.tab=null
    await pause(j,'Рабочая вкладка закрыта. Пропусти тест или останови очередь.')
  }
}))
chrome.alarms.onAlarm.addListener(a=>serial(async()=>{
  if(a.name!==alarm)return
  const j=await get()
  if(j?.state==='running'&&Date.now()-j.updated>=59000)await pause(j,'Нет перехода. Проверь вход в Moodle, диалог или соединение.')
}))
