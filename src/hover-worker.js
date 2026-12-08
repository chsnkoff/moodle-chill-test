// Included only in the unpacked experimental build.
importScripts('worker.js')
let session
function allowed(sender){
  if(sender.id!==chrome.runtime.id || sender.frameId!==0 || !sender.documentId ||
     !Number.isInteger(sender.tab?.id) || !sender.url)return false
  const url=new URL(sender.url)
  return url.origin==='https://online.mospolytech.ru' && url.pathname==='/mod/quiz/attempt.php'
}
async function close(s){
  if(!s || session!==s)return
  session=undefined
  clearTimeout(s.timer)
  if(s.attached)await chrome.debugger.detach(s.target).catch(()=>{})
}
function expires(s){
  clearTimeout(s.timer)
  s.timer=setTimeout(()=>void close(s),8000)
}
async function active(s){
  const [tab]=await chrome.tabs.query({lastFocusedWindow:true,active:true})
  return s===session && tab?.id===s.target.tabId
}
async function request(msg,sender){
  if(!allowed(sender))return 'denied'
  const tabId=sender.tab.id
  if(msg.op==='begin'){
    if(session)return 'busy'
    const s=session={target:{tabId},doc:sender.documentId,attached:false}
    expires(s)
    try{
      if(!await active(s)){await close(s);return 'inactive'}
      await chrome.debugger.attach(s.target,'1.3')
      if(session!==s){await chrome.debugger.detach(s.target).catch(()=>{});return 'cancelled'}
      s.attached=true
      return 'ok'
    }catch{await close(s);return 'attach'}
  }
  const s=session
  if(!s?.attached||s.doc!==sender.documentId||tabId!==s.target.tabId)return 'cancelled'
  if(msg.op==='end'){await close(s);return 'ok'}
  if(msg.op!=='move'||![msg.x,msg.y].every(n=>Number.isFinite(n)&&n>=0&&n<32768))return 'denied'
  try{
    if(!await active(s)){await close(s);return 'inactive'}
    expires(s)
    await chrome.debugger.sendCommand(s.target,'Input.dispatchMouseEvent',
      {type:'mouseMoved',x:msg.x,y:msg.y,buttons:0,pointerType:'mouse'})
    return 'ok'
  }catch{await close(s);return 'move'}
}
chrome.runtime.onMessage.addListener((msg,sender,reply)=>{
  if(msg?.channel!=='chill-hover')return
  request(msg,sender).then(reply,()=>reply('error'))
  return true
})
chrome.tabs.onUpdated.addListener((id,change)=>{
  if(id===session?.target.tabId&&change.status==='loading')void close(session)
})
chrome.tabs.onRemoved.addListener(id=>{if(id===session?.target.tabId)void close(session)})
chrome.tabs.onActivated.addListener(({tabId})=>{
  if(session&&session.target.tabId!==tabId)void close(session)
})
chrome.debugger.onDetach.addListener(({tabId})=>{
  if(session&&tabId===session.target.tabId){clearTimeout(session.timer);session=undefined}
})
