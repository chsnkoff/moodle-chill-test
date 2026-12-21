import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
import {join} from 'node:path'
import {JSDOM} from 'jsdom'
import {drive,randomize,summary,review} from '../src/runner.ts'
import {questions} from '../src/moodle.ts'
const base='https://online.mospolytech.ru/mod/quiz/'
function queue(){
  const hooks={},store={},local={},opened=[]
  const event=k=>({addListener:fn=>hooks[k]=fn})
  const area=data=>({get:async k=>({[k]:structuredClone(data[k])}),set:async x=>Object.assign(data,structuredClone(x)),remove:async k=>delete data[k]})
  const chrome={
    sidePanel:{setPanelBehavior(){}},storage:{session:area(store),local:area(local)},
    tabs:{create:async()=>({id:42}),update:async(id,args)=>opened.push(args.url),onRemoved:event('removed'),sendMessage:async()=>true},
    runtime:{id:'local',getURL:s=>'chrome-extension://local/'+s,onMessage:event('message')},
    action:{setBadgeText(){}},alarms:{onAlarm:event('alarm'),clear(){},create(){}}
  }
  runInNewContext(readFileSync('dist/worker.js','utf8'),{chrome,crypto,URL})
  function send(m,s){return new Promise(resolve=>hooks.message(m,{id:'local',...s},resolve))}
  function control(op,args={}){
    return send({channel:'chill-control',op,id:store.job?.id,...args},{url:chrome.runtime.getURL('index.html')})
  }
  async function visit(url,id=42){
    const sender={tab:{id},url,documentId:crypto.randomUUID(),frameId:0}
    const grant=await send({channel:'chill-run',op:'enter',message:'test'},sender)
    const ask=(op,message,event,blanks)=>send({channel:'chill-run',op,lease:grant.lease,message,event,blanks},sender)
    return {grant,ask}
  }
  return {control,visit,store,local,opened,hooks}
}
const start={base,mode:'stop',auto:false,items:[{id:'12',title:'A'},{id:'13',title:'B'}]}
test('queue stays on the selected Moodle installation',async()=>{
  const {control,visit,opened}=queue()
  const nested='https://example.edu:8443/campus/moodle/mod/quiz/'
  for(const bad of ['http://example.edu/mod/quiz/',nested+'?x',undefined]){
    assert.ok((await control('start',{...start,base:bad})).error)
  }
  await control('start',{...start,base:nested})
  assert.equal(opened[0],nested+'view.php?id=12')
  for(const other of [base,nested.replace('/campus',''),nested+'extra/']){
    assert.equal((await visit(other+'view.php?id=12')).grant,false)
  }
  assert.ok((await visit(opened[0])).grant.lease)
})
test('worker protects unrelated tabs, pauses, stale documents, duplicate submission and review',async()=>{
  const {control,visit,store,opened,local}=queue()
  await control('start',start)
  assert.equal(opened[0],base+'view.php?id=12')
  assert.equal((await visit(opened[0],55)).grant,false)
  const view=await visit(opened[0])
  assert.equal(await view.ask('start'),true)
  const answer=await visit(base+'attempt.php?attempt=11&cmid=12')
  assert.equal(await view.ask('check'),false)
  await control('pause')
  assert.equal(await answer.ask('next'),false)
  await control('mode',{mode:'random'})
  await control('resume')
  const s=await visit(base+'summary.php?attempt=11&cmid=12')
  assert.equal(s.grant.mode,'random')
  assert.equal(await s.ask('submit','',undefined,1),false)
  assert.equal(await s.ask('submit','',undefined,0),true)
  assert.equal(await s.ask('submit','',undefined,0),false)
  const r=await visit(base+'review.php?attempt=11&cmid=12')
  await r.ask('done','90 / 100')
  assert.equal(opened[1],base+'view.php?id=13')
  assert.equal(await r.ask('done','duplicate'),false)
  await (await visit(opened[1])).ask('unavailable','closed')
  assert.equal(store.job.state,'done')
  assert.equal(local.history.length,2)
  assert.equal(local.history[1].detail,'90 / 100')
})
test('unexpected attempt pauses the worker and stop revokes all commands',async()=>{
  const {control,visit,store}=queue()
  await control('start',start)
  await (await visit(base+'view.php?id=12')).ask('start')
  const prev=await visit(base+'attempt.php?attempt=10&cmid=12')
  assert.equal((await visit(base+'attempt.php?attempt=20&cmid=12')).grant,false)
  assert.equal(store.job.state,'paused')
  await control('stop')
  assert.equal(await prev.ask('next'),false)
  assert.equal(store.job.state,'stopped')
})
function attempt(html){
  const url=new URL(base+'attempt.php?attempt=2&cmid=1')
  const doc=new JSDOM('<form method="post" id="responseform" action="processattempt.php"><input name="attempt" value="2">'+html+'<input type="submit" name="next"></form>',{url:url.href}).window.document
  let clicked=0
  doc.addEventListener('submit',e=>{e.preventDefault();clicked++})
  const ops=[]
  const ask=async(op)=>{ops.push(op);return op!=='pause'}
  return {doc,url,ops,clicks:()=>clicked,run:mode=>drive(doc,url,{mode,auto:false},ask)}
}
const multi='<div class="que multichoice"><div class="ablock"><input type="checkbox"><input type="checkbox"></div></div>'
test('stop, skip and random work without probing checkbox menus',async()=>{
  for(const mode of ['stop','skip','random']){
    const a=attempt(multi)
    await a.run(mode)
    assert.equal(a.ops.at(-1),mode==='stop'?'pause':'next')
    assert.equal(a.clicks(),mode==='stop'?0:1)
    assert.equal(!!a.doc.querySelector(':checked'),mode==='random')
  }
})
test('random lists preserve manual choices and exclude placeholders and drag drop',()=>{
  const select='<select><option value="0">...</option><option disabled>disabled</option><option>ok</option><option>other</option></select>'
  const a=attempt('<div class="que match"><div class="ablock">'+select.repeat(3)+'</div></div><div class="que ddmatch"><div class="ablock">'+select+'</div></div>')
  const [q,drag]=questions(a.doc)
  q.controls[0].selectedIndex=3
  assert.ok(randomize(q))
  assert.equal(q.controls[0].selectedIndex,3)
  assert.ok(q.controls.every(c=>c.selectedIndex>=2))
  assert.equal(randomize(drag),false)
  assert.equal(drag.controls[0].selectedIndex,0)
})
test('blank summary requires opt-in and only the exact confirmation button is clicked',async()=>{
  const url=new URL(base+'summary.php?attempt=2&cmid=1')
  const doc=new JSDOM('<table class="quizsummaryofattempt"><tr class="quizsummary1 notyetanswered"><td>1</td></tr></table><form method="post" action="processattempt.php" id="frm-finishattempt"><input name="attempt" value="2"><input name="finishattempt" value="1"><button type="submit">Finish</button></form>',{url:url.href}).window.document
  const ops=[]
  let clicked=false
  doc.addEventListener('submit',e=>{
    e.preventDefault()
    const modal=doc.createElement('div')
    modal.className='modal show'
    modal.innerHTML='<button>Отмена</button><button>Отправить всё и завершить тест</button>'
    doc.body.append(modal)
    modal.lastChild.getClientRects=()=>[{}]
    modal.lastChild.onclick=()=>{clicked=true}
  })
  const ask=async op=>{ops.push(op);return true}
  await drive(doc,url,{auto:false},ask)
  assert.deepEqual(ops,['pause'])
  await drive(doc,url,{auto:true},ask)
  assert.equal(clicked,true)
  assert.deepEqual(ops,['pause','submit','check'])
})
if(process.env.CHILL_FIXTURES)test('offline Moodle HAR through the queue, ten pages, summary, review and next quiz',async()=>{
  const entries=JSON.parse(readFileSync(join(process.env.CHILL_FIXTURES,'online.mospolytech.ru-testPage_full.har'),'utf8')).log.entries.filter(e=>e._resourceType==='document'&&e.request.method==='GET')
  const first=new URL(entries[0].request.url).searchParams.get('id')
  const {control,visit,store,opened}=queue()
  await control('start',{...start,items:[{id:first,title:'HAR'},start.items[1]]})
  let count=0
  for(const e of entries){
    const url=new URL(e.request.url)
    const content=e.response.content
    const html=content.encoding==='base64'?Buffer.from(content.text,'base64').toString():content.text
    const {window}=new JSDOM(html,{url:url.href})
    const doc=window.document
    const {grant,ask}=await visit(url.href)
    assert.ok(grant,url.pathname)
    let clicked=false
    doc.addEventListener('submit',ev=>{ev.preventDefault();clicked=true})
    if(url.pathname.endsWith('/attempt.php')){
      count++
      const q=questions(doc)[0]
      const text=q.controls[0].parentElement.querySelector('.flex-fill').textContent
      const root=doc.body.attachShadow({mode:'open'})
      root.innerHTML='<ul><li><span>Рекомендации</span><ul><li><span></span><div><span>90%</span></div></li></ul></li></ul>'
      root.querySelector('ul ul span').textContent=text
      q.controls[0].closest('.answer').attachShadow({mode:'open'}).innerHTML='<span><svg></svg></span>'
    }
    if(url.pathname.endsWith('/summary.php'))assert.deepEqual(summary(doc),{count:10,blanks:[],unknown:false})
    if(url.pathname.endsWith('/review.php'))assert.match(review(doc),/100/)
    const work=drive(doc,url,grant,ask)
    if(url.pathname.endsWith('/view.php')||url.pathname.endsWith('/summary.php')){
      // A real navigation unloads the old document after the form submit.
      const modal=doc.createElement('div')
      modal.className='modal show'
      modal.innerHTML='<button>'+(count?'Отправить всё и завершить тест':'Начать попытку')+'</button>'
      modal.firstChild.getClientRects=()=>[{}]
      doc.body.append(modal)
    }
    await work
    assert.notEqual(store.job.state,'paused',store.job.message)
    if(!url.pathname.endsWith('/review.php'))assert.ok(clicked,url.pathname)
    if(url.pathname.endsWith('/attempt.php'))assert.ok(questions(doc)[0].controls[0].checked)
    window.close()
  }
  assert.equal(count,10)
  assert.equal(opened[1],base+'view.php?id=13')
  assert.equal(store.job.results[0].status,'done')
})
