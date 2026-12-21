import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {JSDOM} from 'jsdom'

const read=file=>readFileSync('dist/'+file,'utf8')
async function until(check){
  for(let i=0;i<100;i++){
    if(check())return
    await new Promise(resolve=>setTimeout(resolve,20))
  }
  assert.fail('Timed out waiting for '+check)
}
test('built panel and content script communicate through a simulated Chrome API',async()=>{
  const html=read('index.html')
  const manifest=JSON.parse(read('manifest.json'))
  assert.deepEqual(manifest.permissions,['sidePanel','storage','alarms'])
  assert.equal(manifest.background.service_worker,'worker.js')
  const {window}=new JSDOM(html,{runScripts:'outside-only',pretendToBeVisual:true})
  const site=new JSDOM('<table><tr><th><a class="gradeitemheader" href="../../../mod/quiz/grade.php?id=2">Example</a></th><td class="column-grade">-</td></tr></table>',{url:'https://school.example/moodle/grade/report/user/index.php?id=1',runScripts:'outside-only'})
  let listener,activate
  const store={}
  const chrome=window.chrome=site.window.chrome={
    runtime:{id:'local',getManifest:()=>manifest,onMessage:{addListener:fn=>listener=fn}},
    tabs:{query:async()=>[{id:1}],sendMessage:async(id,msg)=>new Promise(resolve=>listener(msg,{id:'local'},resolve)),
      onActivated:{addListener:fn=>activate=fn},onUpdated:{addListener(){}}},
    storage:{local:{get:async()=>store,set:async x=>Object.assign(store,x)}}
  }
  try{
    site.window.eval(read(manifest.content_scripts[0].js[0]))
    window.eval(read(html.match(/src="\/(assets\/[^"]+.js)"/)[1]))
    const doc=window.document
    await until(()=>doc.querySelector('.list input')?.checked)
    assert.match(doc.body.textContent,/Example/)
    assert.ok(doc.querySelector('header strong').textContent.includes(manifest.version))
    assert.equal(doc.querySelector('.list input').checked,true)
    doc.querySelector('.list input').click()
    await until(()=>store['selection:https://school.example/moodle/mod/quiz/:1']?.length===0)
    assert.equal(store['selection:https://school.example/moodle/mod/quiz/:1'].length,0)
    doc.querySelector('.list input').click()
    await until(()=>store['selection:https://school.example/moodle/mod/quiz/:1']?.length===1)
    doc.querySelector('.modes button:last-child').click()
    await until(()=>store.mode==='random')
    let launch
    chrome.runtime.sendMessage=async m=>{launch=m;return {error:''}}
    doc.querySelector('footer button').click()
    await until(()=>launch?.op==='start')
    assert.equal(launch.mode,'random')
    assert.equal(launch.auto,false)
    assert.equal(launch.items[0].id,'2')
    site.reconfigure({url:'https://school.example/moodle/mod/quiz/attempt.php'})
    site.window.document.body.innerHTML='<div class="que shortanswer"><div class="ablock"><input type="text"></div></div>'
    activate()
    await until(()=>doc.querySelector('.record'))
    assert.match(doc.body.textContent,/Короткий ответ/)
    doc.querySelector('.record').click()
    await until(()=>doc.body.textContent.includes('Остановить'))
    assert.match(doc.body.textContent,/Остановить/)
    doc.querySelector('.record').click()
    await until(()=>doc.body.textContent.includes('Запись завершена'))
    assert.match(doc.body.textContent,/Запись завершена/)
    assert.equal(site.window.document.querySelector('input').value,'')
    const source=site.window.document
    const overlay=source.body.attachShadow({mode:'open'})
    overlay.innerHTML='<ul><li><span>Рекомендации</span><ul><li><span>example</span><div><span>99%</span></div></li></ul></li></ul>'
    source.querySelector('.ablock').attachShadow({mode:'open'}).innerHTML='<span><svg></svg></span>'
    site.window.crypto={randomUUID:()=> 'test-ticket'}
    doc.querySelector('.main').click()
    await until(()=>doc.body.textContent.includes('example · 99%'))
    assert.match(doc.body.textContent,/example · 99%/)
    assert.equal(source.querySelector('input').value,'')
    doc.querySelector('section .main.dark').click()
    await until(()=>doc.body.textContent.includes('Вопрос заполнен'))
    assert.equal(source.querySelector('input').value,'example')
    assert.match(doc.body.textContent,/Вопрос заполнен/)
  }finally{window.close();site.window.close()}
})
