import test from 'node:test'
import assert from 'node:assert/strict'
import {JSDOM} from 'jsdom'
import {grades,questions} from '../src/moodle.ts'
import {recorder,token} from '../src/diagnostics.ts'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'

test('grades filter, duplicate links, zero score and missing grade',()=>{
  const row=(url,grade)=>'<tr><th><a class="gradeitemheader" href="'+url+'"> Example </a></th><td class="column-grade">'+grade+'</td></tr>'
  const doc=new JSDOM('<table>'+row('/mod/quiz/grade.php?id=23&userid=34','-')+row('/mod/quiz/view.php?id=23','-')+row('/mod/quiz/view.php?id=25','0')+row('/mod/assign/view.php?id=2','-')+row('https://invalid.local/mod/quiz/view.php?id=44','-')+'</table>',{url:'https://example.edu/grade/report/user/index.php'}).window.document
  assert.deepEqual(grades(doc).map(x=>[x.id,x.graded]),[['23',false],['25',true]])
})
test('drag and drop is excluded even when it contains a select',()=>{
  const doc=new JSDOM('<div class="que ddmatch"><div class="ablock"><select></select></div></div>').window.document
  assert.equal(questions(doc)[0].supported,false)
})
test('only allowlisted labels, percentages and option positions survive',()=>{
  const doc=new JSDOM('<select><option>...</option><option>secret</option></select>').window.document
  assert.equal(token('secret',[doc.querySelector('select')]),'option:1.1')
  assert.equal(token('private@example.com',[]),'[text]')
  assert.equal(token('false',[]),'false')
  assert.equal(token('67%',[]),'67%')
})
test('a transient menu is retained in regular DOM and both shadow modes',async()=>{
  for(const mode of ['open','closed','regular']){
    const {window}=new JSDOM('<div id="host"></div>')
    const doc=window.document
    const host=doc.getElementById('host')
    const root=mode==='regular'?host:host.attachShadow({mode})
    globalThis.chrome={dom:{openOrClosedShadowRoot:el=>el===host && mode==='closed'?root:null}}
    globalThis.MutationObserver=window.MutationObserver
    globalThis.Element=window.Element
    const session=recorder(doc,[])
    try{
      root.innerHTML='<div><button>Рекомендации</button><span>false</span><b>67%</b><p>private@example.com</p></div>'
      await new Promise(resolve=>setImmediate(resolve))
      root.innerHTML=''
      await new Promise(resolve=>setImmediate(resolve))
      const report=JSON.stringify(session.report())
      assert.match(report,/false.*67%/)
      assert.doesNotMatch(report,/private@example/)
      assert.equal(session.report().roots.length,mode==='regular'?0:1)
    }finally{session.stop();window.close()}
  }
})

if(process.env.CHILL_FIXTURES){
  const read=name=>readFileSync(join(process.env.CHILL_FIXTURES,name),'utf8')
  test('local Moodle captures, no scripts, no external resources',()=>{
    for(const [file,label,count] of [['one-answ','Один вариант',4],['many-answ','Несколько вариантов',6],['dropdown-ans','Сопоставление',4],['field-answ','Короткий ответ',1],['dragndrop-ans-notSupported','Перетаскивание',10]]){
      const {window}=new JSDOM(read(file+'.html'))
      assert.deepEqual(questions(window.document).map(q=>[q.label,q.controls.length]),[[label,count]])
      window.close()
    }
    const docs=name=>JSON.parse(read('online.mospolytech.ru-'+name+'.har')).log.entries.filter(e=>e._resourceType==='document')
    const html=e=>e.response.content.encoding==='base64'?Buffer.from(e.response.content.text,'base64').toString():e.response.content.text
    const {window}=new JSDOM(html(docs('scoresPage')[0]),{url:docs('scoresPage')[0].request.url})
    assert.equal(grades(window.document).length,190)
    window.close()
    const attempts=docs('testPage_full').filter(e=>new URL(e.request.url).pathname==='/mod/quiz/attempt.php')
    assert.equal(attempts.length,10)
    for(const a of attempts){
      const {window}=new JSDOM(html(a))
      assert.equal(questions(window.document).length,1)
      window.close()
    }
  })
}
