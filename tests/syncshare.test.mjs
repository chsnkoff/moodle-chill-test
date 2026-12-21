import test from 'node:test'
import assert from 'node:assert/strict'
import {JSDOM} from 'jsdom'
import {readFileSync,readdirSync} from 'node:fs'
import {join} from 'node:path'
import {questions} from '../src/moodle.ts'
import {guide,inspect,menus,winner} from '../src/syncshare.ts'

function setup(type,fields){
  const {window}=new JSDOM('<body><div class="que '+type+'"><div class="ablock"><div class="answer">'+fields+'</div></div></div></body>')
  const doc=window.document
  const root=doc.body.attachShadow({mode:'closed'})
  const roots=new Map([[doc.body,root]])
  globalThis.chrome={dom:{openOrClosedShadowRoot:n=>roots.get(n)}}
  const q=questions(doc)[0]
  function menu(values){
    const ul=doc.createElement('ul')
    root.appendChild(ul)
    ul.innerHTML='<li><span>Рекомендации</span><ul>'+values.map(([text,score])=>'<li><span>'+text+'</span><div><span>'+score+'%</span></div></li>').join('')+'</ul></li><li><span>Статистика</span><ul><li><span>ignored</span><div><span>100%</span></div></li></ul></li>'
    let visible=false
    ul.getClientRects=()=>[{}]
    ul.querySelector('span').getClientRects=()=>visible?[{}]:[]
    return host=>{
      const r=host.attachShadow({mode:'closed'})
      roots.set(host,r)
      r.innerHTML='<span><svg></svg></span>'
      r.querySelector('span').onmouseover=()=>{visible=true}
      r.querySelector('span').onmouseout=()=>{visible=false}
    }
  }
  return {doc,q,menu,root,roots,answer:doc.querySelector('.answer')}
}
const choices=labels=>labels.map(s=>'<div><input type="radio" name="choice"><div data-region="answer-label"><span class="answernumber">a.</span><div class="flex-fill">'+s+'</div></div></div>').join('')
test('highest recommendation only, no statistics, no writes before confirmation',async()=>{
  const {doc,q,menu,answer}=setup('multichoice',choices(['A','B']))
  menu([['A',12],['B',96]])(answer)
  const {preview,apply}=await inspect(doc,q)
  assert.equal(preview.ready,true)
  assert.equal(q.controls[1].checked,false)
  assert.equal(apply(),true)
  assert.equal(q.controls[1].checked,true)
  assert.equal(apply(),false)
})
test('truefalse labels and late manual choice',async()=>{
  const {doc,q,menu,answer}=setup('truefalse','<div><input type="radio"><label>Верно</label></div><div><input type="radio"><label>Неверно</label></div>')
  menu([['false',95]])(answer)
  const {preview,apply}=await inspect(doc,q)
  assert.match(preview.rows[0],/Неверно/)
  q.controls[0].checked=true
  assert.equal(apply(),false)
  assert.equal(q.controls[1].checked,false)
})
test('short answer dispatches input and change for the first tied recommendation',async()=>{
  const {doc,q,menu,answer}=setup('shortanswer','<input type="text">')
  menu([['cat',99],['dog',99]])(answer)
  const events=[]
  for(const name of ['input','change'])q.controls[0].addEventListener(name,()=>events.push(name))
  assert.equal((await inspect(doc,q)).apply(),true)
  assert.equal(q.controls[0].value,'cat')
  assert.deepEqual(events,['input','change'])
})
test('short answer keeps the first spelling when all top scores differ only in case',async()=>{
  for(const first of ['tree','Tree']){
    const {doc,q,menu,answer}=setup('shortanswer','<input type="text">')
    menu([['other',90],[first,99],['TREE',99],['tree',99]])(answer)
    const result=await inspect(doc,q)
    assert.equal(result.apply?.(),true)
    assert.equal(doc.querySelector('input').value,first)
  }
})
test('ties follow SyncShare order rather than Moodle option order',async()=>{
  for(const [type,html] of [
    ['multichoice',choices(['A','B','C'])],
    ['gapselect','<select><option>...</option><option>A</option><option>B</option><option>C</option></select>']
  ]){
    const {doc,q,menu,answer}=setup(type,html)
    menu([['A',75],['C',99],['B',99]])(answer)
    assert.equal((await inspect(doc,q)).apply(),true)
    if(type==='multichoice')assert.deepEqual(q.controls.map(c=>c.checked),[false,false,true])
    else assert.equal(q.controls[0].value,'C')
  }
})
test('reject invalid numbers, extra unit controls and unsupported Cloze widgets',async()=>{
  const {doc,q,menu,answer}=setup('numerical','<input type="number" min="0" max="10">')
  menu([['12',99]])(answer)
  assert.equal((await inspect(doc,q)).apply,undefined)
  assert.equal(q.controls[0].value,'')
  answer.append(doc.createElement('select'))
  assert.equal(questions(doc)[0].supported,false)
  assert.equal(setup('multianswer','<input type="text"><textarea></textarea>').q.supported,false)
})
test('one ambiguous dropdown prevents filling the other Cloze fields',async()=>{
  const {doc,q,menu}=setup('multianswer','<span><input type="text"></span><span><select><option>...</option><option>A</option><option>A</option></select></span>')
  menu([['cat',95]])(q.controls[0].parentElement)
  menu([['A',99]])(q.controls[1].parentElement)
  assert.equal((await inspect(doc,q)).apply,undefined)
  assert.equal(doc.querySelector('input').value,'')
  assert.equal(doc.querySelector('select').selectedIndex,0)
})
test('reversed checkbox menus are paired using the icons, false stays unchecked',async()=>{
  const {doc,q,menu}=setup('multichoice','<div><input type="checkbox"></div>'.repeat(2))
  menu([['true',69]])(q.controls[1].parentElement)
  menu([['false',67]])(q.controls[0].parentElement)
  const {preview,apply}=await inspect(doc,q)
  assert.deepEqual(preview.trace.links,[2,1])
  assert.equal(apply(),true)
  assert.deepEqual(q.controls.map(c=>c.checked),[false,true])
})
test('matching uses the specific row and its own option values',async()=>{
  const {doc,q,menu}=setup('match','<table>' + [1,2].map(n=>'<tr><td class="text"><p>row</p></td><td><select><option>...</option><option value="a'+n+'">A</option><option value="b'+n+'">B</option></select></td></tr>').join('')+'</table>')
  const rows=doc.querySelectorAll('p')
  menu([['A',99]])(rows[1])
  menu([['B',99]])(rows[0])
  const {apply}=await inspect(doc,q)
  assert.equal(apply(),true)
  assert.deepEqual(q.controls.map(c=>c.value),['b1','a2'])
})
test('unmapped or missing menu never fills a partial answer',async()=>{
  const {doc,q,menu}=setup('multichoice','<div><input type="checkbox"></div>'.repeat(2))
  assert.equal((await inspect(doc,q)).apply,undefined)
  menu([['true',69]])(q.controls[0].parentElement)
  assert.equal((await inspect(doc,q)).apply,undefined)
  assert.ok(q.controls.every(c=>!c.checked))
})
test('menus that require a mousemove and keep a hidden outer box',async()=>{
  const {doc,q,menu,roots}=setup('multichoice','<div><input type="checkbox"></div>'.repeat(2))
  for(const [i,c] of q.controls.entries()){
    menu([[i?'true':'false',67]])(c.parentElement)
    const span=roots.get(c.parentElement).querySelector('span')
    span.onmousemove=span.onmouseover
    span.onmouseover=null
  }
  const result=await inspect(doc,q)
  assert.deepEqual(result.preview.trace.probes,['svg:ok','svg:ok'])
  assert.equal(result.preview.ready,true)
})
test('manual hover maps reversed menus, ignores brief visits and leaves answers untouched',async()=>{
  const {doc,q,menu,roots}=setup('multichoice','<div><input type="checkbox"></div>'.repeat(2))
  menu([['true',69]])(q.controls[1].parentElement)
  menu([['false',67]])(q.controls[0].parentElement)
  let final
  const progress=guide(doc,q,{menus:2,icons:2,links:[0],status:'binding'},r=>final=r)
  const sleep=ms=>new Promise(done=>setTimeout(done,ms))
  async function visit(i,ms){
    const span=roots.get(q.controls[i].parentElement).querySelector('span')
    for(const ev of ['pointerenter','mouseover'])span.dispatchEvent(new doc.defaultView.Event(ev))
    await sleep(ms)
    for(const ev of ['pointerleave','mouseout'])span.dispatchEvent(new doc.defaultView.Event(ev))
    await sleep(100)
  }
  try{
    await visit(0,90)
    assert.deepEqual(progress.preview.trace.manual,[0,0])
    await visit(0,450)
    assert.deepEqual(progress.preview.trace.manual,[2,0])
    assert.equal(final,undefined)
    await visit(1,450)
    assert.deepEqual(final.preview.trace.links,[2,1])
    assert.ok(q.controls.every(c=>!c.checked))
    assert.equal(final.apply(),true)
    assert.deepEqual(q.controls.map(c=>c.checked),[false,true])
  }finally{progress.stop()}
})
if(process.env.CHILL_FIXTURES){
  test('replay recommendation paths from the original and follow-up recordings',()=>{
    const dir=process.env.CHILL_FIXTURES
    const cases={'match-4':[99,99,99,99],'multichoice-4':[96],'multichoice-6':[69,67,69,67,67,67],'shortanswer-1':[99],'truefalse-2':[95],'multichoice-5':[69,67,67,67,67]}
    const files=readdirSync(dir).filter(f=>/^chill-diagnostic-.*-179674(6460393|6295166|6359204|6379033|6437117|6831829|6880765|6960200|6937159|7187934|7273577|7292725|7330369)\.json$/.test(f))
    assert.equal(files.length,13)
    for(const file of files){
      const scores=cases[file.slice('chill-diagnostic-'.length,-19)]
      const report=JSON.parse(readFileSync(join(dir,file),'utf8'))
      const {root,doc}=setup('shortanswer','<input type="text">')
      let menu
      for(const line of report.samples[0].tree){
        const [path,,value]=line.split(' ')
        if(path==='ul:1/li:1/span:1/svg:1')menu=root.appendChild(doc.createElement('ul'))
        let el=menu
        for(const part of path.split('/').slice(1)){
          const [tag,index]=part.split(':')
          while(el.children.length<Number(index))el.appendChild(doc.createElement(tag))
          el=el.children[Number(index)-1]
        }
        if(value)el.textContent=value
      }
      assert.deepEqual(menus(root).map(m=>winner(m)?.score),scores)
      if(report.trace?.manual){
        const values=report.trace.manual.map(n=>winner(menus(root)[n-1]).text)
        if(report.questions[0].type==='match'){
          assert.deepEqual(values.map((s,i)=>s.split(',')[i].split('.')[1]),['1','4','3','2'])
        }else assert.deepEqual(values,['false','true','false','true','false','false'])
      }
    }
  })
}
