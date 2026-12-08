import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'

const read=file=>readFileSync(file,'utf8')
test('only Hover declares the debugger permission',()=>{
  assert.deepEqual(JSON.parse(read('dist/manifest.json')).permissions,['sidePanel','storage','alarms'])
  const hover=JSON.parse(read('dist-hover/manifest.json'))
  assert.ok(hover.permissions.includes('debugger'))
  assert.equal(hover.background.service_worker,'hover-worker.js')
})
function worker(){
  const hooks={},calls=[]
  const event=k=>({addListener:fn=>hooks[k]=fn})
  const chrome={
    runtime:{id:'local',onMessage:event('message')},
    tabs:{query:async()=>[{id:9}],onUpdated:event('update'),onRemoved:event('removed'),onActivated:event('active')},
    debugger:{onDetach:event('detach'),attach:async target=>calls.push(['attach',target.tabId]),
      detach:async target=>calls.push(['detach',target.tabId]),
      sendCommand:async(target,cmd,args)=>calls.push([cmd,args.type,args.x,args.y])}
  }
  runInNewContext(read('dist-hover/hover-worker.js'),{chrome,importScripts(){},URL,setTimeout,clearTimeout})
  function send(op,sender={},coords={}){
    return new Promise(resolve=>hooks.message({channel:'chill-hover',op,...coords},
      {id:'local',tab:{id:9},documentId:'a',frameId:0,url:'https://online.mospolytech.ru/mod/quiz/attempt.php',...sender},resolve))
  }
  return {hooks,send,calls,chrome}
}
test('hover worker accepts only active quiz tab, initiating document and numeric coordinates',async()=>{
  const {hooks,calls,send}=worker()
  assert.equal(await send('begin',{url:'https://example.org/mod/quiz/attempt.php'}),'denied')
  assert.equal(await send('begin',{tab:{id:8}}),'inactive')
  assert.equal(await send('begin',{frameId:2}),'denied')
  assert.equal(await send('begin'),'ok')
  assert.equal(await send('move',{documentId:'b'},{x:12,y:14}),'cancelled')
  assert.equal(await send('move',{},{x:12,y:-1}),'denied')
  assert.equal(await send('move',{},{x:12,y:14}),'ok')
  hooks.active({tabId:10})
  assert.equal(await send('move',{},{x:12,y:14}),'cancelled')
  assert.deepEqual(calls,[['attach',9],['Input.dispatchMouseEvent','mouseMoved',12,14],['detach',9]])
})
test('disconnect after navigation, move failure or explicit end',async()=>{
  for(const reason of ['navigation','error','end']){
    const {calls,hooks,send,chrome}=worker()
    assert.equal(await send('begin'),'ok')
    if(reason==='navigation')hooks.update(9,{status:'loading'})
    else if(reason==='error'){
      chrome.debugger.sendCommand=async()=>{throw Error()}
      assert.equal(await send('move',{},{x:2,y:2}),'move')
    }else assert.equal(await send('end'),'ok')
    assert.deepEqual(calls,[['attach',9],['detach',9]])
  }
})
